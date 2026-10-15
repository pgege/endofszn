import { Injectable } from '@nestjs/common';
import {
    buildClientSchema,
    getIntrospectionQuery,
    getNamedType,
    getVariableValues,
    GraphQLArgument,
    GraphQLField,
    GraphQLInputField,
    GraphQLNamedType,
    GraphQLSchema,
    isEnumType,
    isInputObjectType,
    isInterfaceType,
    isObjectType,
    isScalarType,
    isUnionType,
    Kind,
    OperationDefinitionNode,
    parse,
    validate,
} from 'graphql';
import { DENIED_MUTATIONS, depthOf, fragmentsOf, MAX_DEPTH, rootFields, takeProblems } from './limits';

export type AssistantApi = 'admin' | 'shop';

export type CheckedOperation =
    | { ok: true; operation: 'query' | 'mutation'; fields: string[] }
    | { ok: false; errors: string[] };

const API_PATHS: Record<AssistantApi, string> = { admin: 'admin-api', shop: 'shop-api' };
const MAX_ROOT_MATCHES = 12;
const MAX_TYPE_MATCHES = 6;
const SEARCH_BUDGET = 16_000;

export function ownApiUrl(api: AssistantApi): string {
    return `http://127.0.0.1:${process.env.COMMERCE_PORT ?? 3101}/${API_PATHS[api]}`;
}

const stem = (word: string) => (word.length > 3 ? word.replace(/ies$/, 'y').replace(/s$/, '') : word);
const wordsOf = (name: string) =>
    name
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
        .map(stem);

function score(tokens: string[], name: string, description?: string | null): number {
    const words = wordsOf(name);
    const lowerName = name.toLowerCase();
    const text = (description ?? '').toLowerCase();
    let total = 0;
    for (const token of tokens) {
        if (words.includes(token)) total += 4;
        else if (lowerName.includes(token)) total += 2;
        if (text.includes(token)) total += 1;
    }
    return total;
}

function brief(description?: string | null): string {
    const text = (description ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    const sentence = text.match(/^.*?[.!?](\s|$)/)?.[0]?.trim() ?? text;
    return `  # ${sentence.length > 160 ? `${sentence.slice(0, 157)}...` : sentence}`;
}

function argsOf(args: readonly GraphQLArgument[]): string {
    return args.length ? `(${args.map(arg => `${arg.name}: ${String(arg.type)}`).join(', ')})` : '';
}

function fieldLine(field: GraphQLField<unknown, unknown> | GraphQLInputField): string {
    const args = 'args' in field ? argsOf(field.args) : '';
    return `  ${field.name}${args}: ${String(field.type)}${brief(field.description)}`;
}

function compactSdl(type: GraphQLNamedType, only?: Set<string>): string {
    const header = type.description ? `# ${type.description.replace(/\s+/g, ' ').trim().slice(0, 240)}\n` : '';
    if (isObjectType(type) || isInterfaceType(type)) {
        const keyword = isObjectType(type) ? 'type' : 'interface';
        const fields = Object.values(type.getFields()).filter(field => !only || only.has(field.name));
        return `${header}${keyword} ${type.name} {\n${fields.map(fieldLine).join('\n')}\n}`;
    }
    if (isInputObjectType(type)) {
        return `${header}input ${type.name} {\n${Object.values(type.getFields()).map(fieldLine).join('\n')}\n}`;
    }
    if (isEnumType(type)) {
        return `${header}enum ${type.name} { ${type.getValues().map(value => value.name).join(' ')} }`;
    }
    if (isUnionType(type)) {
        return `${header}union ${type.name} = ${type.getTypes().map(member => member.name).join(' | ')}`;
    }
    return `${header}scalar ${type.name}`;
}

function fullSdl(type: GraphQLNamedType): string {
    const describe = (description?: string | null, indent = '') =>
        description ? `${indent}"""${description.replace(/\s+/g, ' ').trim().slice(0, 600)}"""\n` : '';
    const field = (item: GraphQLField<unknown, unknown> | GraphQLInputField) =>
        `${describe(item.description, '  ')}  ${item.name}${'args' in item ? argsOf(item.args) : ''}: ${String(item.type)}`;
    if (isObjectType(type) || isInterfaceType(type)) {
        const keyword = isObjectType(type) ? 'type' : 'interface';
        const implementsList = type.getInterfaces().length ? ` implements ${type.getInterfaces().map(i => i.name).join(' & ')}` : '';
        return `${describe(type.description)}${keyword} ${type.name}${implementsList} {\n${Object.values(type.getFields()).map(field).join('\n')}\n}`;
    }
    if (isInputObjectType(type)) {
        return `${describe(type.description)}input ${type.name} {\n${Object.values(type.getFields()).map(field).join('\n')}\n}`;
    }
    if (isEnumType(type)) {
        const values = type.getValues().map(value => `${describe(value.description, '  ')}  ${value.name}`);
        return `${describe(type.description)}enum ${type.name} {\n${values.join('\n')}\n}`;
    }
    return compactSdl(type);
}

@Injectable()
export class AssistantSchemaService {
    private readonly schemas = new Map<AssistantApi, Promise<GraphQLSchema>>();

    schema(api: AssistantApi): Promise<GraphQLSchema> {
        let schema = this.schemas.get(api);
        if (!schema) {
            schema = this.load(api);
            this.schemas.set(api, schema);
            schema.catch(() => this.schemas.delete(api));
        }
        return schema;
    }

    async search(api: AssistantApi, terms: string): Promise<string> {
        const tokens = [...new Set(wordsOf(terms))].filter(token => token.length > 1);
        if (!tokens.length) {
            return 'Give one or more words to search for, such as "product price" or "order refund".';
        }
        const schema = await this.schema(api);
        const roots = (['Query', 'Mutation'] as const).flatMap(rootName => {
            const root = rootName === 'Query' ? schema.getQueryType() : schema.getMutationType();
            return root
                ? Object.values(root.getFields()).map(field => ({
                      root: rootName,
                      field,
                      score: score(tokens, field.name, field.description) + field.args.reduce((sum, arg) => sum + (tokens.includes(stem(arg.name)) ? 1 : 0), 0),
                  }))
                : [];
        });
        const matchedRoots = roots
            .filter(match => match.score > 0 && !(match.root === 'Mutation' && DENIED_MUTATIONS.has(match.field.name)))
            .sort((a, b) => b.score - a.score)
            .slice(0, MAX_ROOT_MATCHES);
        const typeScores = Object.values(schema.getTypeMap())
            .filter(type => !type.name.startsWith('__') && !isScalarType(type) && !['Query', 'Mutation', 'Subscription'].includes(type.name))
            .map(type => {
                const fieldNames = isObjectType(type) || isInterfaceType(type) || isInputObjectType(type) ? Object.keys(type.getFields()) : [];
                return {
                    type,
                    score:
                        score(tokens, type.name, type.description) * 2 +
                        Math.min(4, fieldNames.reduce((sum, name) => sum + (wordsOf(name).some(word => tokens.includes(word)) ? 1 : 0), 0)),
                };
            })
            .filter(match => match.score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, MAX_TYPE_MATCHES)
            .map(match => match.type);

        const related: GraphQLNamedType[] = [];
        for (const { field } of matchedRoots.slice(0, 6)) {
            for (const arg of field.args) {
                const named = getNamedType(arg.type);
                if (isInputObjectType(named)) related.push(named);
            }
            related.push(getNamedType(field.type));
        }
        const types = [...new Map([...related, ...typeScores].filter(type => !isScalarType(type)).map(type => [type.name, type])).values()];

        const sections: string[] = [];
        for (const rootName of ['Query', 'Mutation'] as const) {
            const fields = matchedRoots.filter(match => match.root === rootName).map(match => match.field);
            if (fields.length) {
                sections.push(`type ${rootName} {\n${fields.map(fieldLine).join('\n')}\n}`);
            }
        }
        let used = sections.join('\n\n').length;
        const skipped: string[] = [];
        for (const type of types) {
            const sdl = compactSdl(type);
            if (used + sdl.length > SEARCH_BUDGET) {
                skipped.push(type.name);
                continue;
            }
            sections.push(sdl);
            used += sdl.length;
        }
        if (!sections.length) {
            return `Nothing in the schema matches "${terms}". Try other words, such as the name of what you want to read or change.`;
        }
        if (skipped.length) {
            sections.push(`# Also related: ${skipped.join(', ')}. Use describe_types to read them.`);
        }
        return sections.join('\n\n');
    }

    async describe(api: AssistantApi, names: string[]): Promise<string> {
        const schema = await this.schema(api);
        return names
            .map(name => {
                const type = schema.getType(name.trim());
                return type ? fullSdl(type) : `# Unknown type ${name}. Use search_schema to find the right name.`;
            })
            .join('\n\n');
    }

    async check(api: AssistantApi, document: string, variables?: Record<string, unknown>): Promise<CheckedOperation> {
        let ast;
        try {
            ast = parse(document);
        } catch (error) {
            return { ok: false, errors: [(error as Error).message] };
        }
        const operations = ast.definitions.filter(
            (definition): definition is OperationDefinitionNode => definition.kind === Kind.OPERATION_DEFINITION,
        );
        if (operations.length !== 1) {
            return { ok: false, errors: ['Send exactly one query or mutation per document'] };
        }
        const operation = operations[0];
        if (operation.operation === 'subscription') {
            return { ok: false, errors: ['Subscriptions are not available'] };
        }
        const schema = await this.schema(api);
        const errors = validate(schema, ast).map(error => error.message);
        if (errors.length) {
            return { ok: false, errors };
        }
        const fragments = fragmentsOf(ast);
        const depth = depthOf(operation.selectionSet, fragments);
        if (depth > MAX_DEPTH) {
            errors.push(`The selection is ${depth} levels deep; the limit is ${MAX_DEPTH}`);
        }
        errors.push(...takeProblems(ast, variables));
        const fields = rootFields(operation, fragments);
        if (operation.operation === 'mutation') {
            errors.push(...fields.filter(field => DENIED_MUTATIONS.has(field)).map(field => `${field} is not available to the assistant`));
        }
        const coerced = getVariableValues(schema, operation.variableDefinitions ?? [], variables ?? {});
        if (coerced.errors) {
            errors.push(...coerced.errors.map(error => error.message));
        }
        return errors.length ? { ok: false, errors } : { ok: true, operation: operation.operation, fields };
    }

    private async load(api: AssistantApi): Promise<GraphQLSchema> {
        const res = await fetch(ownApiUrl(api), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ query: getIntrospectionQuery({ descriptions: true }) }),
        });
        const body = (await res.json()) as { data?: Parameters<typeof buildClientSchema>[0] };
        if (!body.data) {
            throw new Error(`Could not read the ${api} API schema (${res.status})`);
        }
        return buildClientSchema(body.data);
    }
}
