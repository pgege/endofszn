import { Injectable } from '@nestjs/common';
import { Args, Info, Mutation, Query, Resolver } from '@nestjs/graphql';
import { ARTIFACTS_SDL } from '@pgege/kaboo-workspace/artifacts';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { Administrator, Allow, Ctx, EventBus, ForbiddenError, Permission, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';
import {
    buildASTSchema,
    type GraphQLField,
    type GraphQLResolveInfo,
    Kind,
    parse,
    print,
    type SelectionNode,
    type SelectionSetNode,
    type ValueNode,
    visit,
} from 'graphql';
import { StoreBrandService } from '../../brand/services/store-brand.service';
import { manageStorePermission } from '../../tenancy/tenant-permissions';
import { type DesignAction, DesignEvent } from '../designs.events';

const ASSISTANT_STRATEGY = 'endofszn-assistant';
const WORKSPACE_URL = () => (process.env.WORKSPACE_URL ?? 'http://localhost:3106').replace(/\/$/, '');

const schema = buildASTSchema(parse(`type Query { _: Boolean }\ntype Mutation { _: Boolean }\n${ARTIFACTS_SDL}`));

interface Mounted {
    name: string;
    operation: 'query' | 'mutation';
    /** Staff may read designs; changing, merging and publishing are for owners. */
    edit: boolean;
    field: GraphQLField<unknown, unknown>;
}

const READS = new Set(['checkArtifactVersion']);
const MOUNTED: Mounted[] = (['query', 'mutation'] as const).flatMap(operation =>
    Object.values((operation === 'query' ? schema.getQueryType() : schema.getMutationType())!.getFields())
        .filter(field => field.name !== '_')
        .map(field => ({ name: field.name, operation, edit: operation === 'mutation' && !READS.has(field.name), field })),
);

/**
 * The Admin API's design fields: kaboo-workspace's artifacts SDL, as the workspace service serves it, with its IDs as
 * String: Vendure decodes every ID argument as one of its own (numeric) entity ids, and design ids are UUIDs.
 */
export const designsSchema = visit(parse(ARTIFACTS_SDL), {
    NamedType: node => (node.name.value === 'ID' ? { ...node, name: { ...node.name, value: 'String' } } : undefined),
});

function included(selection: SelectionNode, variables: Record<string, unknown>): boolean {
    for (const directive of selection.directives ?? []) {
        const condition = directive.arguments?.find(argument => argument.name.value === 'if')?.value;
        const value = condition?.kind === Kind.VARIABLE ? Boolean(variables[condition.name.value]) : condition?.kind === Kind.BOOLEAN ? condition.value : true;
        if ((directive.name.value === 'skip' && value) || (directive.name.value === 'include' && !value)) return false;
    }
    return true;
}

/** A variable's value written in place, so nested arguments (`files(revision: $revision)`) need no variables of their own. */
function literal(value: unknown): ValueNode {
    if (value === null || value === undefined) return { kind: Kind.NULL };
    if (typeof value === 'boolean') return { kind: Kind.BOOLEAN, value };
    if (typeof value === 'number') return Number.isInteger(value) ? { kind: Kind.INT, value: String(value) } : { kind: Kind.FLOAT, value: String(value) };
    if (Array.isArray(value)) return { kind: Kind.LIST, values: value.map(literal) };
    if (typeof value === 'object')
        return { kind: Kind.OBJECT, fields: Object.entries(value).map(([name, item]) => ({ kind: Kind.OBJECT_FIELD, name: { kind: Kind.NAME, value: name }, value: literal(item) })) };
    return { kind: Kind.STRING, value: String(value) };
}

function inlined(value: ValueNode, variables: Record<string, unknown>): ValueNode {
    if (value.kind === Kind.VARIABLE) return literal(variables[value.name.value]);
    if (value.kind === Kind.LIST) return { ...value, values: value.values.map(item => inlined(item, variables)) };
    if (value.kind === Kind.OBJECT) return { ...value, fields: value.fields.map(field => ({ ...field, value: inlined(field.value, variables) })) };
    return value;
}

/** The caller's selection with fragments inlined, directives applied, variables written in place and aliases dropped (results are read back by field name). */
function forwardedSelection(selectionSet: SelectionSetNode, info: GraphQLResolveInfo): SelectionSetNode {
    const selections: SelectionNode[] = [];
    for (const selection of selectionSet.selections) {
        if (!included(selection, info.variableValues)) continue;
        if (selection.kind === Kind.FIELD) {
            selections.push({
                ...selection,
                alias: undefined,
                directives: [],
                arguments: selection.arguments?.map(argument => ({ ...argument, value: inlined(argument.value, info.variableValues) })),
                selectionSet: selection.selectionSet && forwardedSelection(selection.selectionSet, info),
            });
        } else if (selection.kind === Kind.INLINE_FRAGMENT) {
            selections.push({ ...selection, directives: [], selectionSet: forwardedSelection(selection.selectionSet, info) });
        } else {
            const fragment = info.fragments[selection.name.value];
            if (fragment) selections.push({ kind: Kind.INLINE_FRAGMENT, typeCondition: fragment.typeCondition, directives: [], selectionSet: forwardedSelection(fragment.selectionSet, info) });
        }
    }
    return { kind: Kind.SELECTION_SET, selections };
}

function forwardedOperation(mounted: Mounted, args: Record<string, unknown>, info: GraphQLResolveInfo) {
    const parameters = mounted.field.args.map(argument => `$${argument.name}: ${argument.type.toString()}`).join(', ');
    const passed = mounted.field.args.map(argument => `${argument.name}: $${argument.name}`).join(', ');
    const selectionSet = info.fieldNodes[0]?.selectionSet;
    const selection = selectionSet ? ` ${print(forwardedSelection(selectionSet, info))}` : '';
    return {
        query: `${mounted.operation}${parameters ? `(${parameters})` : ''} { ${mounted.name}${passed ? `(${passed})` : ''}${selection} }`,
        variables: Object.fromEntries(mounted.field.args.map(argument => [argument.name, args[argument.name] ?? null])),
    };
}

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** What each design mutation tells the activity log. */
const ACTIONS: Record<string, DesignAction> = {
    createArtifact: 'created',
    duplicateArtifact: 'duplicated',
    renameArtifact: 'renamed',
    openChangeRequest: 'change-request-opened',
    closeChangeRequest: 'change-request-closed',
    reopenChangeRequest: 'change-request-reopened',
    saveArtifactFiles: 'saved',
    mergeChangeRequest: 'merged',
    setLiveVersion: 'published',
};

/**
 * Forwards the Admin API's design fields to the workspace service, which keeps the designs: commerce decides who
 * may do what (owners change, merge and publish; staff look; only people, never the assistant, publish past failed
 * page checks), says so in headers the internal key vouches for, and records each change in the activity log.
 */
@Injectable()
export class DesignsForwarder {
    constructor(
        private connection: TransactionalConnection,
        private brands: StoreBrandService,
        private eventBus: EventBus,
    ) {}

    async forward(ctx: RequestContext, mounted: Mounted, args: Record<string, unknown>, info: GraphQLResolveInfo) {
        if (ctx.channel.code === DEFAULT_CHANNEL_CODE) throw new UserInputError('Select a store first');
        const owner = ctx.userHasPermissions([manageStorePermission.Permission as Permission]);
        if (mounted.edit ? !owner : !(owner || ctx.userHasPermissions([Permission.ReadCatalog]))) throw new ForbiddenError();
        const assistant = ctx.session?.authenticationStrategy === ASSISTANT_STRATEGY;
        const name = await this.personName(ctx);
        const person = { name: assistant ? `Assistant for ${name}` : name, canEdit: owner, canPublish: owner, canOverride: owner && !assistant };
        const { query, variables } = forwardedOperation(mounted, args, info);
        const headers: Record<string, string> = {
            'content-type': 'application/json',
            'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '',
            'x-designs-store': ctx.channel.code,
            'x-designs-person': encode(person),
        };
        if (mounted.name === 'createArtifact') headers['x-designs-brand'] = encode(await this.brands.forDesigns(ctx));
        const response = await fetch(`${WORKSPACE_URL()}/internal/designs/graphql`, { method: 'POST', headers, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(15 * 60_000) }).catch(() => null);
        if (!response?.ok) throw new UserInputError('Designs are unavailable right now. Try again in a moment.');
        const result = (await response.json()) as { data?: Record<string, unknown> | null; errors?: Array<{ message: string; extensions?: { code?: string } }> };
        const error = result.errors?.[0];
        if (error) throw error.extensions?.code === 'INTERNAL' ? new Error(error.message) : new UserInputError(error.message);
        const data = result.data?.[mounted.name] ?? null;
        const action = ACTIONS[mounted.name];
        if (action) await this.record(ctx, action, mounted.name, args, data).catch(() => undefined);
        return data;
    }

    /** A design's name, for the activity log when the mutation's result doesn't carry it. */
    private async nameOf(ctx: RequestContext, id: string): Promise<string | null> {
        if (!id) return null;
        const response = await fetch(`${WORKSPACE_URL()}/internal/designs/graphql`, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '',
                'x-designs-store': ctx.channel.code,
                'x-designs-person': encode({ name: 'Activity log', canEdit: false, canPublish: false, canOverride: false }),
            },
            body: JSON.stringify({ query: 'query($id: ID!) { artifact(id: $id) { name } }', variables: { id } }),
        }).catch(() => null);
        const body = response?.ok ? ((await response.json()) as { data?: { artifact?: { name?: string } | null } }) : null;
        return body?.data?.artifact?.name ?? null;
    }

    private async personName(ctx: RequestContext): Promise<string> {
        const administrator = ctx.activeUserId
            ? await this.connection.rawConnection.getRepository(Administrator).findOne({ where: { user: { id: ctx.activeUserId } }, select: { id: true, firstName: true, lastName: true, emailAddress: true } })
            : null;
        return administrator ? `${administrator.firstName} ${administrator.lastName}`.trim() || administrator.emailAddress : 'Someone';
    }

    private async record(ctx: RequestContext, action: DesignAction, field: string, args: Record<string, unknown>, data: unknown): Promise<void> {
        const result = (data ?? {}) as Record<string, unknown>;
        if (field === 'mergeChangeRequest' && !result.merged) return;
        const id = String(args.artifactId ?? result.id ?? (result.artifact as { id?: string } | undefined)?.id ?? '');
        const named = (result.name as string | undefined) ?? (result.artifact as { name?: string } | undefined)?.name ?? (await this.nameOf(ctx, id)) ?? 'a design';
        await this.eventBus.publish(
            new DesignEvent(ctx, ctx.channel, action, { id, name: named }, {
                version: (result.version as { number?: number } | undefined)?.number ?? (typeof result.version === 'number' ? result.version : (args.version as number | undefined)) ?? null,
                changeRequest: (args.number as number | undefined) ?? (result.number as number | undefined) ?? (args.changeRequest as number | undefined) ?? null,
                title: (result.title as string | undefined) ?? (args.title as string | undefined) ?? (args.message as string | undefined) ?? null,
                overrides: (result.overrides as string[] | undefined) ?? [],
            }),
        );
    }
}

const OWNERS = manageStorePermission.Permission;

@Resolver()
export class DesignsMountResolver {
    constructor(private forwarder: DesignsForwarder) {}
}

for (const mounted of MOUNTED) {
    const prototype = DesignsMountResolver.prototype as unknown as Record<string, unknown>;
    prototype[mounted.name] = function (this: DesignsMountResolver, ctx: RequestContext, args: Record<string, unknown>, info: GraphQLResolveInfo) {
        return (this as unknown as { forwarder: DesignsForwarder }).forwarder.forward(ctx, mounted, args, info);
    };
    Reflect.defineMetadata('design:paramtypes', [RequestContext, Object, Object], prototype, mounted.name);
    Ctx()(prototype, mounted.name, 0);
    Args()(prototype, mounted.name, 1);
    Info()(prototype, mounted.name, 2);
    const descriptor = Object.getOwnPropertyDescriptor(prototype, mounted.name)!;
    Allow(...(mounted.edit ? [OWNERS] : [Permission.ReadCatalog, OWNERS]))(prototype, mounted.name, descriptor);
    (mounted.operation === 'query' ? Query(mounted.name) : Mutation(mounted.name))(prototype, mounted.name, descriptor);
}
