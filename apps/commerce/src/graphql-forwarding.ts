import { type GraphQLField, type GraphQLResolveInfo, Kind, print, type SelectionNode, type SelectionSetNode, type ValueNode } from 'graphql';

/**
 * Forwarding a mounted field to the service that owns it (designs to the workspace service, messaging to the
 * messaging service): the caller's own selection, sent on as one operation.
 */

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

/** The operation to send on for one mounted field: its arguments as variables, the caller's selection inlined. */
export function forwardedOperation(operation: 'query' | 'mutation', field: GraphQLField<unknown, unknown>, args: Record<string, unknown>, info: GraphQLResolveInfo) {
    const parameters = field.args.map(argument => `$${argument.name}: ${argument.type.toString()}`).join(', ');
    const passed = field.args.map(argument => `${argument.name}: $${argument.name}`).join(', ');
    const selectionSet = info.fieldNodes[0]?.selectionSet;
    const selection = selectionSet ? ` ${print(forwardedSelection(selectionSet, info))}` : '';
    return {
        query: `${operation}${parameters ? `(${parameters})` : ''} { ${field.name}${passed ? `(${passed})` : ''}${selection} }`,
        variables: Object.fromEntries(field.args.map(argument => [argument.name, args[argument.name] ?? null])),
    };
}

/** A value for a header, as base64url JSON. */
export const encodeHeader = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
