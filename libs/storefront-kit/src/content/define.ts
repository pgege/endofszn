export type ImageValue = {
  id: string | null;
  preview: string | null;
  alt: string;
  width?: number | null;
  height?: number | null;
  focalPoint?: { x: number; y: number } | null;
};
export type LinkValue = { label: string; to: string };

export type TextField = { kind: 'text'; default: string; max?: number; label?: string; multiline?: boolean };
export type ImageField = { kind: 'image'; default: ImageValue; label?: string };
export type LinkField = { kind: 'link'; default: LinkValue; label?: string };
export type ToggleField = { kind: 'toggle'; default: boolean; label?: string };
export type ListField<Item extends Group = Group> = { kind: 'list'; item: Item; default: Array<GroupValues<Item>>; max?: number; label?: string };
export type Field = TextField | ImageField | LinkField | ToggleField | ListField<any>;
export type Group = { [name: string]: Field };
export type ContentSchema = { [group: string]: Group };

export type FieldValue<F> = F extends TextField
  ? string
  : F extends ImageField
    ? ImageValue
    : F extends LinkField
      ? LinkValue
      : F extends ToggleField
        ? boolean
        : F extends ListField<infer Item>
          ? Array<GroupValues<Item>>
          : never;
export type GroupValues<G> = { [K in keyof G]: FieldValue<G[K]> };
export type ContentValues<S> = { [K in keyof S]: GroupValues<S[K]> };

export type FieldPath<S, Kind extends Field['kind'] = Field['kind']> = {
  [G in keyof S & string]: { [F in keyof S[G] & string]: S[G][F] extends { kind: Kind } ? `${G}.${F}` : never }[keyof S[G] & string];
}[keyof S & string];

export function text(options: { default?: string; max?: number; label?: string } = {}): TextField {
  return { kind: 'text', default: options.default ?? '', max: options.max, label: options.label };
}

export function longText(options: { default?: string; max?: number; label?: string } = {}): TextField {
  return { ...text(options), multiline: true };
}

export function image(options: { alt?: string; label?: string; default?: Partial<ImageValue> } = {}): ImageField {
  return { kind: 'image', label: options.label, default: { id: null, preview: null, alt: options.alt ?? '', ...options.default } };
}

export function link(options: { label?: string; to?: string; title?: string } = {}): LinkField {
  return { kind: 'link', label: options.title, default: { label: options.label ?? '', to: options.to ?? '/' } };
}

export function toggle(options: { default?: boolean; label?: string } = {}): ToggleField {
  return { kind: 'toggle', default: options.default ?? true, label: options.label };
}

export function list<Item extends Group>(item: Item, options: { default?: Array<GroupValues<Item>>; max?: number; label?: string } = {}): ListField<Item> {
  return { kind: 'list', item, default: options.default ?? [], max: options.max, label: options.label };
}

export function defineContent<S extends ContentSchema>(schema: S): S {
  return schema;
}
