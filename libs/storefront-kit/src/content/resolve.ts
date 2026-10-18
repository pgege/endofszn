import type { ContentSchema, ContentValues, Field, Group, ImageValue, LinkValue } from './define.js';

export type ContentProblem = { path: string; problem: string };

type Raw = Record<string, unknown> | undefined | null;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function resolveField(field: Field, value: unknown, path: string, problems: ContentProblem[]): unknown {
  if (value === undefined) return field.default;
  switch (field.kind) {
    case 'text':
      if (typeof value !== 'string') break;
      if (field.max && value.length > field.max) problems.push({ path, problem: `longer than ${field.max} characters` });
      return value;
    case 'toggle':
      if (typeof value === 'boolean') return value;
      break;
    case 'link':
      if (isRecord(value) && typeof value.label === 'string' && typeof value.to === 'string') return { label: value.label, to: value.to } satisfies LinkValue;
      break;
    case 'image':
      if (isRecord(value) && (value.preview === null || typeof value.preview === 'string')) {
        return { ...field.default, ...value, alt: typeof value.alt === 'string' ? value.alt : field.default.alt } as ImageValue;
      }
      break;
    case 'list':
      if (Array.isArray(value)) {
        const items = field.max ? value.slice(0, field.max) : value;
        if (field.max && value.length > field.max) problems.push({ path, problem: `more than ${field.max} items` });
        return items.map((item, index) => resolveGroup(field.item, isRecord(item) ? item : {}, `${path}.${index}`, problems));
      }
      break;
  }
  problems.push({ path, problem: `expected ${field.kind}` });
  return field.default;
}

function resolveGroup(group: Group, raw: Raw, prefix: string, problems: ContentProblem[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(group).map(([name, field]) => [name, resolveField(field, raw?.[name], `${prefix}.${name}`, problems)]));
}

export function resolveContent<S extends ContentSchema>(schema: S, stored: unknown): { values: ContentValues<S>; problems: ContentProblem[] } {
  const problems: ContentProblem[] = [];
  const raw = isRecord(stored) ? stored : {};
  const values = Object.fromEntries(
    Object.entries(schema).map(([name, group]) => [name, resolveGroup(group, isRecord(raw[name]) ? raw[name] : undefined, name, problems)]),
  ) as ContentValues<S>;
  return { values, problems };
}

export function defaultContent<S extends ContentSchema>(schema: S): ContentValues<S> {
  return resolveContent(schema, {}).values;
}

export function fieldAt(values: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => (isRecord(value) || Array.isArray(value) ? (value as Record<string, unknown>)[key] : undefined), values);
}
