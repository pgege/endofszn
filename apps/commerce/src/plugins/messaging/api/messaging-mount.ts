import { Injectable } from '@nestjs/common';
import { Args, Info, Mutation, Query, Resolver } from '@nestjs/graphql';
import { BASE, SCHEMA } from '@endofszn/messaging-contract';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { Administrator, Allow, Ctx, EventBus, ForbiddenError, Permission, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';
import { buildASTSchema, type GraphQLField, type GraphQLResolveInfo, parse } from 'graphql';
import { encodeHeader as encode, forwardedOperation } from '../../../graphql-forwarding';
import { manageMarketingPermission, manageStorePermission } from '../../tenancy/tenant-permissions';
import { type MessagingAction, MessagingEvent } from '../messaging.events';

const ASSISTANT_STRATEGY = 'endofszn-assistant';
const MESSAGING_URL = () => (process.env.MESSAGING_URL ?? 'http://localhost:3104').replace(/\/$/, '');

/** The Admin API's messaging fields: the messaging service's schema, mounted as its text, unchanged. */
export const messagingSchema = parse(SCHEMA);

const schema = buildASTSchema(parse(`${BASE}\n${SCHEMA}`.replace('type Query\n', 'type Query { _: Boolean }\n').replace('type Mutation\n', 'type Mutation { _: Boolean }\n')));

/** Fields about every store, for platform admins only; they work without a store selected. */
const PLATFORM_FIELDS = new Set(['platformMessagingSettings', 'updatePlatformMessagingSettings']);

/** What each store-changing mutation tells the activity log (personal inbox and preference changes aren't logged). */
const ACTIONS: Record<string, MessagingAction> = {
    createAlertRule: 'alert-created',
    updateAlertRule: 'alert-changed',
    deleteAlertRule: 'alert-deleted',
    updateEmailSender: 'sender-changed',
};

interface Mounted {
    name: string;
    operation: 'query' | 'mutation';
    platform: boolean;
    field: GraphQLField<unknown, unknown>;
}

const MOUNTED: Mounted[] = (['query', 'mutation'] as const).flatMap(operation =>
    Object.values((operation === 'query' ? schema.getQueryType() : schema.getMutationType())!.getFields())
        .filter(field => field.name !== '_')
        .map(field => ({ name: field.name, operation, platform: PLATFORM_FIELDS.has(field.name), field })),
);

/**
 * Forwards the Admin API's messaging fields to the messaging service, which keeps the notifications, alerts and
 * sending setup. Commerce decides who may call (store members with ManageMarketing; platform admins for platform
 * settings), tells messaging which store and person in headers the internal key vouches for, and records store
 * changes in the activity log. The same pattern as the designs mount (designs-mount.ts).
 */
@Injectable()
export class MessagingForwarder {
    constructor(
        private connection: TransactionalConnection,
        private eventBus: EventBus,
    ) {}

    async forward(ctx: RequestContext, mounted: Mounted, args: Record<string, unknown>, info: GraphQLResolveInfo) {
        const platformAdmin = ctx.userHasPermissions([Permission.SuperAdmin]);
        if (mounted.platform) {
            if (!platformAdmin) throw new ForbiddenError();
        } else {
            if (ctx.channel.code === DEFAULT_CHANNEL_CODE) throw new UserInputError('Select a store first');
            if (!ctx.userHasPermissions([manageMarketingPermission.Permission as Permission])) throw new ForbiddenError();
        }
        if (!ctx.activeUserId) throw new ForbiddenError();
        const assistant = ctx.session?.authenticationStrategy === ASSISTANT_STRATEGY;
        const name = await this.personName(ctx);
        const person = {
            userId: String(ctx.activeUserId),
            name: assistant ? `Assistant for ${name}` : name,
            role: ctx.userHasPermissions([manageStorePermission.Permission as Permission]) ? 'owner' : 'staff',
            platformAdmin,
        };
        const headers: Record<string, string> = {
            'content-type': 'application/json',
            'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '',
            'x-messaging-person': encode(person),
        };
        if (ctx.channel.code !== DEFAULT_CHANNEL_CODE) headers['x-messaging-store'] = ctx.channel.code;
        const run = ctx.req?.header('x-endofszn-run-id');
        if (assistant && run) headers['x-messaging-assistant-run'] = run;
        const { query, variables } = forwardedOperation(mounted.operation, mounted.field, args, info);
        const response = await fetch(`${MESSAGING_URL()}/internal/messaging/graphql`, { method: 'POST', headers, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(30_000) }).catch(() => null);
        if (!response?.ok) throw new UserInputError('Notifications and email are unavailable right now. Try again in a moment.');
        const result = (await response.json()) as { data?: Record<string, unknown> | null; errors?: Array<{ message: string; extensions?: { code?: string } }> };
        const error = result.errors?.[0];
        if (error) {
            if (error.extensions?.code === 'FORBIDDEN') throw new ForbiddenError();
            throw error.extensions?.code === 'INTERNAL' ? new Error(error.message) : new UserInputError(error.message);
        }
        const data = result.data?.[mounted.name] ?? null;
        const action = ACTIONS[mounted.name];
        if (action) await this.eventBus.publish(new MessagingEvent(ctx, ctx.channel, action, describe(mounted.name, args, data))).catch(() => undefined);
        return data;
    }

    private async personName(ctx: RequestContext): Promise<string> {
        const administrator = ctx.activeUserId
            ? await this.connection.rawConnection.getRepository(Administrator).findOne({ where: { user: { id: ctx.activeUserId } }, select: { id: true, firstName: true, lastName: true, emailAddress: true } })
            : null;
        return administrator ? `${administrator.firstName} ${administrator.lastName}`.trim() || administrator.emailAddress : 'Someone';
    }
}

/** What the activity log says about a change: the alert's or sender's name and settings. */
function describe(field: string, args: Record<string, unknown>, data: unknown): { id: string | null; name: string; details: Record<string, unknown> } {
    const result = (data ?? {}) as Record<string, unknown>;
    const input = (args.input ?? {}) as Record<string, unknown>;
    if (field === 'updateEmailSender') return { id: null, name: String(result.fromName ?? input.fromName ?? 'the sender'), details: { fromName: result.fromName, replyTo: result.replyTo } };
    return { id: String(result.id ?? args.id ?? ''), name: String(result.name ?? input.name ?? 'an alert'), details: { eventType: result.eventType ?? input.eventType, channels: result.channels ?? input.channels, enabled: result.enabled ?? input.enabled } };
}

@Resolver()
export class MessagingMountResolver {
    constructor(private forwarder: MessagingForwarder) {}
}

for (const mounted of MOUNTED) {
    const prototype = MessagingMountResolver.prototype as unknown as Record<string, unknown>;
    prototype[mounted.name] = function (this: MessagingMountResolver, ctx: RequestContext, args: Record<string, unknown>, info: GraphQLResolveInfo) {
        return (this as unknown as { forwarder: MessagingForwarder }).forwarder.forward(ctx, mounted, args, info);
    };
    Reflect.defineMetadata('design:paramtypes', [RequestContext, Object, Object], prototype, mounted.name);
    Ctx()(prototype, mounted.name, 0);
    Args()(prototype, mounted.name, 1);
    Info()(prototype, mounted.name, 2);
    const descriptor = Object.getOwnPropertyDescriptor(prototype, mounted.name)!;
    Allow(...(mounted.platform ? [Permission.SuperAdmin] : [manageMarketingPermission.Permission as Permission]))(prototype, mounted.name, descriptor);
    (mounted.operation === 'query' ? Query(mounted.name) : Mutation(mounted.name))(prototype, mounted.name, descriptor);
}
