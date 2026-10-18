import { studioSchemaSdl } from '@endofszn/studio-contract';
import { Injectable } from '@nestjs/common';
import { Args, Info, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, EventBus, Permission, RequestContext } from '@vendure/core';
import {
    buildASTSchema,
    type DefinitionNode,
    type DocumentNode,
    type FieldDefinitionNode,
    getNamedType,
    type GraphQLField,
    type GraphQLNamedType,
    type GraphQLResolveInfo,
    isInputObjectType,
    isObjectType,
    Kind,
    type ObjectTypeDefinitionNode,
    parse,
    print,
    type SelectionNode,
    type SelectionSetNode,
    type TypeDefinitionNode,
} from 'graphql';
import { StoreBrandService } from '../../brand/services/store-brand.service';
import { manageStorePermission } from '../../tenancy/tenant-permissions';
import { StudioAccessService } from '../services/studio-access.service';
import { errorOf, StudioClient } from '../services/studio-client';
import { type StudioDesignAction, StudioDesignEvent } from '../studio.events';

type Level = 'VIEW' | 'EDIT';

interface MountedField {
    name: string;
    operation: 'query' | 'mutation';
    level: Level;
    field: GraphQLField<unknown, unknown>;
}

const studioDocument = parse(studioSchemaSdl);
const studioSchema = buildASTSchema(studioDocument);
const SHARED_SCALARS = new Set(['JSON', 'DateTime', 'String', 'Int', 'Float', 'Boolean', 'ID']);

function levelOf(node: FieldDefinitionNode | undefined | null): Level | null {
    const access = node?.directives?.find(directive => directive.name.value === 'access');
    const level = access?.arguments?.find(argument => argument.name.value === 'level')?.value;
    return level?.kind === Kind.ENUM ? (level.value as Level) : null;
}

const MOUNTED: MountedField[] = (['query', 'mutation'] as const).flatMap(operation => {
    const type = operation === 'query' ? studioSchema.getQueryType() : studioSchema.getMutationType();
    return Object.values(type?.getFields() ?? {}).flatMap(field => {
        const level = levelOf(field.astNode);
        return level ? [{ name: field.name, operation, level, field }] : [];
    });
});

function reachable(): Set<string> {
    const names = new Set<string>();
    const visit = (type: GraphQLNamedType) => {
        if (SHARED_SCALARS.has(type.name) || names.has(type.name)) return;
        names.add(type.name);
        if (isObjectType(type)) for (const field of Object.values(type.getFields())) visit(getNamedType(field.type));
        if (isInputObjectType(type)) for (const field of Object.values(type.getFields())) visit(getNamedType(field.type));
    };
    for (const { field } of MOUNTED) {
        visit(getNamedType(field.type));
        for (const argument of field.args) visit(getNamedType(argument.type));
    }
    return names;
}

const withoutDirectives = (field: FieldDefinitionNode): FieldDefinitionNode => ({ ...field, directives: [] });

function mountedDocument(): DocumentNode {
    const names = reachable();
    const types = studioDocument.definitions.filter((definition): definition is TypeDefinitionNode => 'name' in definition && !!definition.name && names.has(definition.name.value) && definition.kind !== Kind.DIRECTIVE_DEFINITION);
    const root = (operation: 'Query' | 'Mutation'): DefinitionNode => {
        const node = studioDocument.definitions.find((definition): definition is ObjectTypeDefinitionNode => definition.kind === Kind.OBJECT_TYPE_DEFINITION && definition.name.value === operation)!;
        return { kind: Kind.OBJECT_TYPE_EXTENSION, name: node.name, fields: (node.fields ?? []).filter(field => levelOf(field)).map(withoutDirectives) };
    };
    const stripped = types.map(type => (type.kind === Kind.OBJECT_TYPE_DEFINITION ? { ...type, fields: type.fields?.map(withoutDirectives) } : type));
    return { kind: Kind.DOCUMENT, definitions: [...stripped, root('Query'), root('Mutation')] };
}

export const studioMountExtensions = mountedDocument();

function included(selection: SelectionNode, variables: Record<string, unknown>): boolean {
    for (const directive of selection.directives ?? []) {
        const condition = directive.arguments?.find(argument => argument.name.value === 'if')?.value;
        const value = condition?.kind === Kind.VARIABLE ? Boolean(variables[condition.name.value]) : condition?.kind === Kind.BOOLEAN ? condition.value : true;
        if ((directive.name.value === 'skip' && value) || (directive.name.value === 'include' && !value)) return false;
    }
    return true;
}

function forwardedSelection(selectionSet: SelectionSetNode, info: GraphQLResolveInfo): SelectionSetNode {
    const selections: SelectionNode[] = [];
    for (const selection of selectionSet.selections) {
        if (!included(selection, info.variableValues)) continue;
        if (selection.kind === Kind.FIELD) {
            selections.push({ ...selection, alias: undefined, directives: [], selectionSet: selection.selectionSet && forwardedSelection(selection.selectionSet, info) });
        } else if (selection.kind === Kind.INLINE_FRAGMENT) {
            selections.push({ ...selection, directives: [], selectionSet: forwardedSelection(selection.selectionSet, info) });
        } else {
            const fragment = info.fragments[selection.name.value];
            if (fragment) selections.push({ kind: Kind.INLINE_FRAGMENT, typeCondition: fragment.typeCondition, directives: [], selectionSet: forwardedSelection(fragment.selectionSet, info) });
        }
    }
    return { kind: Kind.SELECTION_SET, selections };
}

function forwardedOperation(mounted: MountedField, args: Record<string, unknown>, info: GraphQLResolveInfo) {
    const parameters = mounted.field.args.map(argument => `$${argument.name}: ${argument.type.toString()}`).join(', ');
    const passed = mounted.field.args.map(argument => `${argument.name}: $${argument.name}`).join(', ');
    const selectionSet = info.fieldNodes[0]?.selectionSet;
    const selection = selectionSet ? ` ${print(forwardedSelection(selectionSet, info))}` : '';
    return {
        query: `${mounted.operation}${parameters ? `(${parameters})` : ''} { ${mounted.name}${passed ? `(${passed})` : ''}${selection} }`,
        variables: Object.fromEntries(mounted.field.args.map(argument => [argument.name, args[argument.name] ?? null])),
    };
}

@Injectable()
export class StudioForwarder {
    private readonly hooks: Record<string, (ctx: RequestContext, args: Record<string, unknown>) => Promise<Record<string, unknown>>> = {
        createStudioDesign: async (ctx, args) => ({ ...args, brand: args.brand ?? (await this.brands.forStudio(ctx)) }),
    };

    constructor(
        private client: StudioClient,
        private access: StudioAccessService,
        private brands: StoreBrandService,
        private eventBus: EventBus,
    ) {}

    async forward(ctx: RequestContext, mounted: MountedField, args: Record<string, unknown>, info: GraphQLResolveInfo) {
        const store = mounted.level === 'EDIT' ? this.access.assertEdit(ctx) : this.access.assertView(ctx);
        const hook = this.hooks[mounted.name];
        const { query, variables } = forwardedOperation(mounted, hook ? await hook(ctx, args) : args, info);
        const result = await this.client.execute(store.code, await this.access.actor(ctx), query, variables);
        const error = result.errors?.[0];
        if (error) throw errorOf(error);
        for (const entry of result.extensions?.activity ?? []) {
            const { action, design, ...details } = entry;
            await this.eventBus.publish(new StudioDesignEvent(ctx, ctx.channel, action as StudioDesignAction, design, details));
        }
        return result.data?.[mounted.name] ?? null;
    }
}

const OWNERS = manageStorePermission.Permission;

@Resolver()
export class StudioMountResolver {
    constructor(private forwarder: StudioForwarder) {}
}

for (const mounted of MOUNTED) {
    const prototype = StudioMountResolver.prototype as unknown as Record<string, unknown>;
    prototype[mounted.name] = function (this: StudioMountResolver, ctx: RequestContext, args: Record<string, unknown>, info: GraphQLResolveInfo) {
        return (this as unknown as { forwarder: StudioForwarder }).forwarder.forward(ctx, mounted, args, info);
    };
    Reflect.defineMetadata('design:paramtypes', [RequestContext, Object, Object], prototype, mounted.name);
    Ctx()(prototype, mounted.name, 0);
    Args()(prototype, mounted.name, 1);
    Info()(prototype, mounted.name, 2);
    const descriptor = Object.getOwnPropertyDescriptor(prototype, mounted.name)!;
    Allow(...(mounted.level === 'EDIT' ? [OWNERS] : [Permission.ReadCatalog, OWNERS]))(prototype, mounted.name, descriptor);
    (mounted.operation === 'query' ? Query(mounted.name) : Mutation(mounted.name))(prototype, mounted.name, descriptor);
}
