import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import {
    Administrator,
    Channel,
    Customer,
    EventBus,
    ID,
    idsAreEqual,
    Order,
    OrderLine,
    Payment,
    Permission,
    RequestContextService,
    TransactionalConnection,
    User,
} from '@vendure/core';
import {
    DocumentNode,
    FieldNode,
    getNamedType,
    GraphQLInputType,
    isInputObjectType,
    isListType,
    isNonNullType,
    Kind,
    OperationDefinitionNode,
    parse,
    print,
    valueFromAST,
} from 'graphql';
import { createHash, randomBytes } from 'node:crypto';
import { In, IsNull, MoreThan } from 'typeorm';
import { storeNameOf } from '../../stores/services/store-profile.service';
import { StudioClient } from '../../studio/services/studio-client';
import { ApprovalScope, isReadOnlyCommand, kindOf, THREAD_APPROVAL_HOURS } from '../approval-policy';
import { AssistantApprovalEvent } from '../assistant.events';
import { AssistantApproval } from '../entities/assistant-approval.entity';
import { fragmentsOf } from '../mcp/limits';
import { AssistantApi, AssistantSchemaService } from '../mcp/assistant-schema.service';

export interface ApprovalCall {
    api: AssistantApi;
    userId: ID;
    conversation: string;
    store: Channel;
    document: DocumentNode;
    variables: Record<string, unknown>;
}

export interface ApprovalSubject {
    needsApproval: boolean;
    key: string;
    label: string;
    scopes: ApprovalScope[];
    message: string;
    mutation: string;
}

export interface ApprovalRequest {
    request: string;
    subject: { key: string; label: string };
    scopes: ApprovalScope[];
    message: string;
}

export type ApprovalCheck = { allowed: true; approvalId?: ID } | { allowed: false; request: ApprovalRequest } | { allowed: false; refused: string };

export interface ApprovalDecisionInput {
    request: string;
    owner: string;
    conversation: string;
    decision: 'approved' | 'denied' | 'skipped' | 'expired';
    scope?: ApprovalScope;
    reason?: string;
    input?: { document?: unknown; variables?: unknown; store?: unknown };
}

interface IdArgument {
    name: string;
    value: string;
}

function humanize(name: string): string {
    const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
}

function stableJson(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.keys(value)
            .sort()
            .map(key => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`)
            .join(',')}}`;
    }
    return JSON.stringify(value ?? null);
}

function rootFieldNodes(document: DocumentNode): FieldNode[] {
    const operation = document.definitions.find(
        (definition): definition is OperationDefinitionNode => definition.kind === Kind.OPERATION_DEFINITION,
    );
    const fragments = fragmentsOf(document);
    const nodes: FieldNode[] = [];
    const collect = (selections: OperationDefinitionNode['selectionSet']['selections']) => {
        for (const selection of selections) {
            if (selection.kind === Kind.FIELD) nodes.push(selection);
            else if (selection.kind === Kind.INLINE_FRAGMENT) collect(selection.selectionSet.selections);
            else {
                const fragment = fragments.get(selection.name.value);
                if (fragment) collect(fragment.selectionSet.selections);
            }
        }
    };
    if (operation) collect(operation.selectionSet.selections);
    return nodes;
}

/**
 * Whether a decision repeats the one already taken. Answering again after the host refused another
 * decision of the same resume sends every decision again, so a repeat is accepted and changes nothing.
 */
function sameDecision(approval: AssistantApproval, input: ApprovalDecisionInput): boolean {
    if (input.decision === 'approved') return approval.status === 'approved' && approval.scope === (input.scope ?? 'once');
    return approval.status === input.decision;
}

function stringArgument(field: FieldNode, name: string, variables: Record<string, unknown>): string | null {
    const value = field.arguments?.find(argument => argument.name.value === name)?.value;
    if (value?.kind === Kind.STRING) return value.value;
    if (value?.kind === Kind.VARIABLE) {
        const variable = variables?.[value.name.value];
        return typeof variable === 'string' ? variable : null;
    }
    return null;
}

function collectIds(value: unknown, type: GraphQLInputType, name: string, out: IdArgument[]): void {
    if (value == null) return;
    if (isNonNullType(type)) return collectIds(value, type.ofType, name, out);
    if (isListType(type)) {
        for (const item of Array.isArray(value) ? value : [value]) collectIds(item, type.ofType, name, out);
        return;
    }
    const named = getNamedType(type);
    if (named.name === 'ID') {
        out.push({ name, value: String(value) });
    } else if (isInputObjectType(named) && typeof value === 'object') {
        for (const [key, field] of Object.entries(named.getFields())) {
            collectIds((value as Record<string, unknown>)[key], field.type, key, out);
        }
    }
}

@Injectable()
export class AssistantApprovalService {
    constructor(
        private connection: TransactionalConnection,
        private schemas: AssistantSchemaService,
        private requestContextService: RequestContextService,
        private eventBus: EventBus,
        private studio: StudioClient,
    ) {}

    async subjectOf(call: ApprovalCall): Promise<ApprovalSubject> {
        const fields = rootFieldNodes(call.document);
        const mutation = fields.map(field => field.name.value).join(', ');
        const storeName = call.store.code === DEFAULT_CHANNEL_CODE ? 'All stores' : storeNameOf(call.store);
        const message = `${fields.map(field => humanize(field.name.value)).join(', ')} in ${storeName}`;
        const prefix = `store:${call.store.code}`;
        const reading = fields.every(
            field => field.name.value === 'runStudioCommand' && isReadOnlyCommand(stringArgument(field, 'command', call.variables)),
        );
        if (fields.length && reading) {
            return { needsApproval: false, key: `${prefix}/design-read`, label: `reading a design in ${storeName}`, scopes: [], message, mutation };
        }
        const kinds = fields.map(field => kindOf(call.api, field.name.value));
        if (kinds.length && kinds.every(kind => kind?.scopes === 'never')) {
            return { needsApproval: false, key: `${prefix}/${kinds[0]!.kind}`, label: `${kinds[0]!.label} in ${storeName}`, scopes: [], message, mutation };
        }
        const kind = kinds[0];
        const sameKind = !!kind && kinds.every(other => other?.kind === kind.kind);
        if (kind && sameKind && kind.scopes !== 'never') {
            if (kind.per === 'store') {
                return { needsApproval: true, key: `${prefix}/${kind.kind}`, label: `${kind.label} in ${storeName}`, scopes: kind.scopes, message, mutation };
            }
            if (kind.per === 'design') {
                const designs = [...new Set(fields.map(field => stringArgument(field, 'design', call.variables)))];
                if (designs.length === 1 && designs[0]) {
                    const design = await this.studio.rootDesign(call.store.code, designs[0]);
                    return { needsApproval: true, key: `${prefix}/${kind.kind}/${design}`, label: `${kind.label} in ${storeName}`, scopes: kind.scopes, message, mutation };
                }
                return { needsApproval: true, key: `${prefix}/call/${mutation}`, label: message, scopes: ['once'], message, mutation };
            }
            const orders = await this.ordersOf(call, fields);
            const codes = orders.map(order => `#${order.code}`).join(', ');
            if (orders.length === 1) {
                return {
                    needsApproval: true,
                    key: `${prefix}/${kind.kind}/${String(orders[0].id)}`,
                    label: `${kind.label} ${codes} in ${storeName}`,
                    scopes: kind.scopes,
                    message,
                    mutation,
                };
            }
            return {
                needsApproval: true,
                key: `${prefix}/${kind.kind}/${orders.map(order => String(order.id)).sort().join(',') || 'unknown'}`,
                label: orders.length ? `changes to orders ${codes} in ${storeName}` : message,
                scopes: ['once'],
                message,
                mutation,
            };
        }
        return { needsApproval: true, key: `${prefix}/call/${mutation}`, label: message, scopes: ['once'], message, mutation };
    }

    callHash(call: Pick<ApprovalCall, 'store' | 'document' | 'variables'>): string {
        return createHash('sha256')
            .update([String(call.store.id), print(call.document), stableJson(call.variables ?? {})].join('\n'))
            .digest('hex');
    }

    async check(call: ApprovalCall): Promise<ApprovalCheck> {
        for (const field of rootFieldNodes(call.document)) {
            const kind = kindOf(call.api, field.name.value);
            if (kind?.permission && !(await this.userHas(call.userId, call.store, kind.permission))) {
                return { allowed: false, refused: `The person's role in this store doesn't allow ${kind.label}, so ${field.name.value} wasn't run.` };
            }
        }
        const subject = await this.subjectOf(call);
        if (!subject.needsApproval) {
            return { allowed: true };
        }
        const hash = this.callHash(call);
        const approvals = this.connection.rawConnection.getRepository(AssistantApproval);
        const consumed = await approvals
            .createQueryBuilder()
            .update()
            .set({ usedAt: new Date() })
            .where('"userId" = :userId', { userId: call.userId })
            .andWhere('"conversation" = :conversation', { conversation: call.conversation })
            .andWhere(`"status" = 'approved'`)
            .andWhere(`"scope" = 'once'`)
            .andWhere('"approvedCallHash" = :hash', { hash })
            .andWhere('"usedAt" IS NULL')
            .returning(['id'])
            .execute();
        if (consumed.affected) {
            return { allowed: true, approvalId: (consumed.raw as Array<{ id: ID }>)[0]?.id };
        }
        const live = await approvals.findOne({
            where: {
                userId: call.userId,
                conversation: call.conversation,
                channelId: call.store.id,
                subjectKey: subject.key,
                status: 'approved',
                scope: 'thread',
                expiresAt: MoreThan(new Date()),
                revokedAt: IsNull(),
            },
        });
        if (live) {
            return { allowed: true, approvalId: live.id };
        }
        const request = randomBytes(16).toString('base64url');
        await approvals.save(
            new AssistantApproval({
                request,
                status: 'pending',
                userId: call.userId,
                conversation: call.conversation,
                channelId: call.store.id,
                api: call.api,
                subjectKey: subject.key,
                subjectLabel: subject.label,
                scopes: subject.scopes,
                mutation: subject.mutation,
                callHash: hash,
                document: print(call.document),
                variables: (call.variables as Record<string, any>) ?? null,
            }),
        );
        return { allowed: false, request: { request, subject: { key: subject.key, label: subject.label }, scopes: subject.scopes, message: subject.message } };
    }

    private async userHas(userId: ID, store: Channel, permission: string): Promise<boolean> {
        const user = await this.connection.rawConnection.getRepository(User).findOne({ where: { id: userId }, relations: { roles: { channels: true } } });
        return !!user?.roles.some(
            role =>
                role.permissions.includes(Permission.SuperAdmin) ||
                (role.channels.some(channel => idsAreEqual(channel.id, store.id)) && (role.permissions as string[]).includes(permission)),
        );
    }

    async decide(input: ApprovalDecisionInput): Promise<AssistantApproval> {
        const approvals = this.connection.rawConnection.getRepository(AssistantApproval);
        const approval = await approvals.findOne({ where: { request: input.request }, relations: { channel: true } });
        if (!approval) {
            throw new NotFoundException('Unknown approval request');
        }
        if (approval.conversation !== input.conversation) {
            throw new ForbiddenException('The request belongs to another conversation');
        }
        const userId = await this.userOfOwner(input.owner, approval.api);
        if (userId == null || !idsAreEqual(userId, approval.userId)) {
            throw new ForbiddenException('The request belongs to someone else');
        }
        if (approval.status !== 'pending') {
            if (sameDecision(approval, input)) return approval;
            throw new ConflictException('This request was already decided');
        }
        const update: Partial<AssistantApproval> = { decidedAt: new Date() };
        if (input.decision === 'approved') {
            const scope = input.scope ?? 'once';
            if (!approval.scopes.includes(scope)) {
                throw new BadRequestException(`This change can't be allowed for ${scope === 'thread' ? 'the chat' : scope}`);
            }
            update.status = 'approved';
            update.scope = scope;
            update.approvedCallHash = await this.approvedHash(approval, input.input);
            update.expiresAt = scope === 'thread' ? new Date(Date.now() + THREAD_APPROVAL_HOURS * 3_600_000) : null;
        } else {
            update.status = input.decision;
            update.reason = input.reason?.trim().slice(0, 1000) || null;
        }
        const result = await approvals
            .createQueryBuilder()
            .update()
            .set(update)
            .where('id = :id', { id: approval.id })
            .andWhere(`"status" = 'pending'`)
            .execute();
        if (!result.affected) {
            const current = await approvals.findOne({ where: { id: approval.id } });
            if (current && sameDecision(current, input)) return current;
            throw new ConflictException('This request was already decided');
        }
        const decided = Object.assign(approval, update);
        const ctx = await this.requestContextService.create({ apiType: approval.api, channelOrToken: approval.channel });
        await this.eventBus.publish(new AssistantApprovalEvent(ctx, decided, 'decided'));
        return decided;
    }

    async liveApprovals(userId: ID, conversation: string): Promise<AssistantApproval[]> {
        return this.connection.rawConnection.getRepository(AssistantApproval).find({
            where: { userId, conversation, status: 'approved', scope: 'thread', expiresAt: MoreThan(new Date()), revokedAt: IsNull() },
            relations: { channel: true },
            order: { decidedAt: 'ASC' },
        });
    }

    async revoke(userId: ID, id: ID): Promise<boolean> {
        const approvals = this.connection.rawConnection.getRepository(AssistantApproval);
        const approval = await approvals.findOne({ where: { id, userId, revokedAt: IsNull() }, relations: { channel: true } });
        if (!approval) {
            return false;
        }
        approval.revokedAt = new Date();
        await approvals.update(approval.id, { revokedAt: approval.revokedAt });
        const ctx = await this.requestContextService.create({ apiType: approval.api, channelOrToken: approval.channel });
        await this.eventBus.publish(new AssistantApprovalEvent(ctx, approval, 'revoked'));
        return true;
    }

    private async approvedHash(approval: AssistantApproval, input: ApprovalDecisionInput['input']): Promise<string> {
        if (!input || typeof input.document !== 'string') {
            return approval.callHash;
        }
        let document: DocumentNode;
        try {
            document = parse(input.document);
        } catch {
            throw new BadRequestException('The edited change is not a valid GraphQL operation');
        }
        const variables = input.variables && typeof input.variables === 'object' ? (input.variables as Record<string, unknown>) : {};
        const store =
            approval.api === 'admin' && typeof input.store === 'string' && input.store
                ? await this.connection.rawConnection.getRepository(Channel).findOne({ where: { code: input.store } })
                : approval.channel;
        if (!store) {
            throw new BadRequestException('The edited change names an unknown store');
        }
        const call = { api: approval.api, userId: approval.userId, conversation: approval.conversation, store, document, variables };
        const subject = await this.subjectOf(call);
        if (!idsAreEqual(store.id, approval.channelId) || subject.key !== approval.subjectKey) {
            throw new BadRequestException('The edited change covers something else, so it needs its own approval');
        }
        return this.callHash(call);
    }

    private async userOfOwner(owner: string, api: AssistantApi): Promise<ID | undefined> {
        const separator = owner.indexOf(':');
        const scope = owner.slice(0, separator);
        const id = owner.slice(separator + 1);
        if (separator < 1 || !id) {
            return undefined;
        }
        if (api === 'admin') {
            if (scope !== 'admin') return undefined;
            const administrator = await this.connection.rawConnection
                .getRepository(Administrator)
                .findOne({ where: { id }, relations: { user: true } });
            return administrator?.user?.id;
        }
        const customer = await this.connection.rawConnection.getRepository(Customer).findOne({ where: { id }, relations: { user: true } });
        return customer?.user?.identifier.startsWith(`${scope}:`) ? customer.user.id : undefined;
    }

    private async ordersOf(call: ApprovalCall, fields: FieldNode[]): Promise<Array<{ id: ID; code: string }>> {
        const schema = await this.schemas.schema(call.api);
        const mutationType = schema.getMutationType();
        const orderIds = new Set<string>();
        const paymentIds: string[] = [];
        const lineIds: string[] = [];
        for (const field of fields) {
            const definition = mutationType?.getFields()[field.name.value];
            const ids: IdArgument[] = [];
            for (const argument of field.arguments ?? []) {
                const argumentType = definition?.args.find(arg => arg.name === argument.name.value)?.type;
                if (argumentType) {
                    collectIds(valueFromAST(argument.value, argumentType, call.variables), argumentType, argument.name.value, ids);
                }
            }
            for (const { name, value } of ids) {
                if (name === 'orderId') orderIds.add(value);
                else if (name === 'paymentId') paymentIds.push(value);
                else if (name === 'orderLineId') lineIds.push(value);
                else if (name === 'id' && /Payment/.test(field.name.value)) paymentIds.push(value);
                else if (name === 'id' && /Order/.test(field.name.value)) orderIds.add(value);
            }
        }
        const owners = async (entity: typeof Payment | typeof OrderLine, ids: string[]) =>
            ids.length
                ? (
                      await this.connection.rawConnection
                          .getRepository(entity)
                          .createQueryBuilder('item')
                          .innerJoin('item.order', 'order')
                          .select('order.id', 'orderId')
                          .where('item.id IN (:...ids)', { ids })
                          .getRawMany<{ orderId: ID }>()
                  ).map(row => String(row.orderId))
                : [];
        for (const id of [...(await owners(Payment, paymentIds)), ...(await owners(OrderLine, lineIds))]) {
            orderIds.add(id);
        }
        if (!orderIds.size) {
            return [];
        }
        return this.connection.rawConnection
            .getRepository(Order)
            .find({ where: { id: In([...orderIds]) }, select: { id: true, code: true }, order: { id: 'ASC' } });
    }
}
