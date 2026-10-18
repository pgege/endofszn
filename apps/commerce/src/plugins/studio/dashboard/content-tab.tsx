import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, AssetPickerDialog, Badge, Button, Input, Label, Switch, Textarea, toast } from '@vendure/dashboard';
import { ImageIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../tenancy/dashboard/error-message';
import { contentDocument, publishContentDocument, updateContentDocument } from './operations';

type Field =
    | { kind: 'text'; default: string; max?: number; label?: string; multiline?: boolean }
    | { kind: 'image'; default: ImageValue; label?: string }
    | { kind: 'link'; default: { label: string; to: string }; label?: string }
    | { kind: 'toggle'; default: boolean; label?: string }
    | { kind: 'list'; item: Record<string, Field>; default: Array<Record<string, unknown>>; max?: number; label?: string };
type ImageValue = { id: string | null; preview: string | null; alt: string; width?: number | null; height?: number | null; focalPoint?: { x: number; y: number } | null };
export type ContentSchema = Record<string, Record<string, Field>>;
type Values = Record<string, Record<string, unknown>>;

const humanize = (name: string) => name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' ').replace(/^./, letter => letter.toUpperCase());
const SAVE_AFTER_MS = 700;

export function setContentValue(values: Values, path: string, value: unknown): Values {
    const [group, field] = path.split('.');
    return { ...values, [group]: { ...(values[group] ?? {}), [field]: value } };
}

interface ContentTabProps {
    designId: string;
    schema: ContentSchema | null;
    canEdit: boolean;
    focus: { field: string; at: number } | null;
    edit: { path: string; value: unknown; at: number } | null;
    pick: { field: string; at: number } | null;
    onPreview: (values: Values) => void;
}

export function ContentTab({ designId, schema, canEdit, focus, edit, pick, onPreview }: ContentTabProps) {
    const queryClient = useQueryClient();
    const key = ['endofszn', 'studioDesignContent', designId];
    const { data } = useQuery({ queryKey: key, queryFn: () => api.query(contentDocument, { design: designId }) });
    const content = data?.studioDesignContent;
    const [values, setValues] = useState<Values>({});
    const revision = useRef(0);
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const latest = useRef<Values>({});
    const [saving, setSaving] = useState(false);
    const [picking, setPicking] = useState<string | null>(null);

    useEffect(() => {
        if (!content || timer.current) return;
        revision.current = content.draftRevision;
        latest.current = (content.draft as Values) ?? {};
        setValues(latest.current);
        if (content.draftRevision > 0) onPreview(latest.current);
    }, [content]);

    const save = useCallback(async () => {
        timer.current = undefined;
        setSaving(true);
        try {
            const result = await api.mutate(updateContentDocument, { design: designId, values: latest.current, base: revision.current });
            revision.current = result.updateStudioDesignContent.draftRevision;
            queryClient.setQueryData(key, { studioDesignContent: { ...content!, ...result.updateStudioDesignContent } });
        } catch (error) {
            toast.error(`The content wasn't saved: ${errorMessage(error, 'Something went wrong. Try again.')}`);
            await queryClient.invalidateQueries({ queryKey: key });
        } finally {
            setSaving(false);
        }
    }, [designId, content, queryClient]);

    const change = useCallback(
        (path: string, value: unknown, immediately = false) => {
            if (!canEdit) return;
            latest.current = setContentValue(latest.current, path, value);
            setValues(latest.current);
            onPreview(latest.current);
            clearTimeout(timer.current);
            if (immediately) void save();
            else timer.current = setTimeout(() => void save(), SAVE_AFTER_MS);
        },
        [canEdit, onPreview, save],
    );

    useEffect(() => {
        if (edit) change(edit.path, edit.value, true);
    }, [edit]);

    useEffect(() => {
        if (pick && schema) {
            const [group, field] = pick.field.split('.');
            if (schema[group]?.[field]?.kind === 'image') setPicking(pick.field);
        }
    }, [pick]);

    useEffect(() => {
        if (!focus) return;
        const element = document.getElementById(`content-${focus.field}`);
        element?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        element?.focus();
    }, [focus]);

    const publish = useMutation({
        mutationFn: () => api.mutate(publishContentDocument, { design: designId }),
        onSuccess: result => {
            toast.success(`Published revision ${result.publishStudioDesignContent.publishedRevision}: the live site shows it once the design is live`);
            void queryClient.invalidateQueries({ queryKey: key });
        },
        onError: error => toast.error(errorMessage(error, 'Something went wrong. Try again.')),
    });

    if (!schema) return <p className="p-4 text-sm text-muted-foreground">The content fields appear once the preview has loaded. They come from app/content.ts in the design.</p>;
    const unpublished = (content?.draftRevision ?? 0) !== (content?.publishedRevision ?? 0);
    const valueOf = (group: string, name: string, field: Field) => (values[group]?.[name] !== undefined ? values[group][name] : field.default);

    return (
        <div className="flex h-full flex-col">
            <div className="flex items-center justify-between gap-2 border-b px-4 py-2">
                <p className="text-sm text-muted-foreground">
                    {saving ? 'Saving…' : content?.draftRevision ? `Draft revision ${content.draftRevision}` : 'Starting content from the design'}
                    {unpublished && content?.draftRevision ? ' · not published yet' : ''}
                </p>
                {canEdit && (
                    <Button size="sm" disabled={!unpublished || !content?.draftRevision || publish.isPending} onClick={() => publish.mutate()}>
                        Publish content
                    </Button>
                )}
            </div>
            <div className="flex-1 space-y-6 overflow-auto p-4">
                {Object.entries(schema).map(([group, fields]) => (
                    <section key={group} className="space-y-3">
                        <h3 className="text-sm font-semibold">{humanize(group)}</h3>
                        {Object.entries(fields).map(([name, field]) => (
                            <FieldEditor
                                key={name}
                                id={`content-${group}.${name}`}
                                label={field.label ?? humanize(name)}
                                field={field}
                                value={valueOf(group, name, field)}
                                disabled={!canEdit}
                                onChange={value => change(`${group}.${name}`, value)}
                                onPickImage={() => setPicking(`${group}.${name}`)}
                            />
                        ))}
                    </section>
                ))}
            </div>
            <AssetPickerDialog
                open={!!picking}
                onClose={() => setPicking(null)}
                title="Choose a picture"
                onSelect={assets => {
                    const asset = assets[0] as unknown as { id: string; preview: string; width?: number; height?: number; focalPoint?: { x: number; y: number } | null; name?: string } | undefined;
                    if (picking && asset) {
                        const [group, name] = picking.split('.');
                        const current = (valueOf(group, name, schema[group]?.[name] ?? { kind: 'image', default: { id: null, preview: null, alt: '' } }) as ImageValue) ?? {};
                        change(picking, { ...current, id: String(asset.id), preview: asset.preview, width: asset.width ?? null, height: asset.height ?? null, focalPoint: asset.focalPoint ?? null }, true);
                    }
                    setPicking(null);
                }}
            />
        </div>
    );
}

interface FieldEditorProps {
    id: string;
    label: string;
    field: Field;
    value: unknown;
    disabled: boolean;
    onChange: (value: unknown) => void;
    onPickImage: () => void;
}

function FieldEditor({ id, label, field, value, disabled, onChange, onPickImage }: FieldEditorProps) {
    if (field.kind === 'toggle') {
        return (
            <div className="flex items-center justify-between gap-3">
                <Label htmlFor={id}>{label}</Label>
                <Switch id={id} checked={value === true} disabled={disabled} onCheckedChange={checked => onChange(checked)} />
            </div>
        );
    }
    if (field.kind === 'text') {
        const text = typeof value === 'string' ? value : '';
        return (
            <div className="space-y-1">
                <div className="flex items-baseline justify-between">
                    <Label htmlFor={id}>{label}</Label>
                    {field.max && <span className="text-xs text-muted-foreground">{text.length} / {field.max}</span>}
                </div>
                {field.multiline ? (
                    <Textarea id={id} value={text} maxLength={field.max} disabled={disabled} rows={3} onChange={event => onChange(event.target.value)} />
                ) : (
                    <Input id={id} value={text} maxLength={field.max} disabled={disabled} onChange={event => onChange(event.target.value)} />
                )}
            </div>
        );
    }
    if (field.kind === 'link') {
        const link = (value as { label?: string; to?: string }) ?? {};
        return (
            <fieldset className="space-y-1">
                <legend className="text-sm font-medium">{label}</legend>
                <div className="grid grid-cols-2 gap-2">
                    <Input id={id} aria-label={`${label}: words`} value={link.label ?? ''} disabled={disabled} onChange={event => onChange({ label: event.target.value, to: link.to ?? '/' })} />
                    <Input aria-label={`${label}: page`} value={link.to ?? ''} placeholder="/collections/all" disabled={disabled} onChange={event => onChange({ label: link.label ?? '', to: event.target.value })} />
                </div>
            </fieldset>
        );
    }
    if (field.kind === 'image') {
        const image = (value as ImageValue) ?? field.default;
        return (
            <div className="space-y-1">
                <Label htmlFor={id}>{label}</Label>
                <div className="flex items-start gap-3">
                    <button
                        id={id}
                        type="button"
                        disabled={disabled}
                        onClick={onPickImage}
                        className="flex h-16 w-24 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted"
                        aria-label={image.preview ? `Change the picture for ${label}` : `Choose a picture for ${label}`}
                    >
                        {image.preview ? <img src={`${image.preview}?preset=thumb`} alt="" className="h-full w-full object-cover" /> : <ImageIcon className="size-5 text-muted-foreground" />}
                    </button>
                    <div className="flex-1 space-y-1">
                        <Input aria-label={`${label}: description for screen readers`} placeholder="Describe the picture" value={image.alt ?? ''} disabled={disabled} onChange={event => onChange({ ...image, alt: event.target.value })} />
                        {image.preview && !disabled && (
                            <Button variant="ghost" size="sm" onClick={() => onChange({ ...field.default })}>
                                Remove picture
                            </Button>
                        )}
                    </div>
                </div>
            </div>
        );
    }
    const items = Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [];
    return (
        <fieldset className="space-y-2">
            <legend className="flex items-center gap-2 text-sm font-medium">
                {label}
                <Badge variant="outline">{items.length}{field.max ? ` / ${field.max}` : ''}</Badge>
            </legend>
            {items.map((item, index) => (
                <div key={index} className="space-y-2 rounded-md border p-3">
                    {Object.entries(field.item).map(([name, child]) => (
                        <FieldEditor
                            key={name}
                            id={`${id}.${index}.${name}`}
                            label={child.label ?? humanize(name)}
                            field={child}
                            value={item[name] !== undefined ? item[name] : child.default}
                            disabled={disabled}
                            onChange={next => onChange(items.map((entry, at) => (at === index ? { ...entry, [name]: next } : entry)))}
                            onPickImage={onPickImage}
                        />
                    ))}
                    {!disabled && (
                        <Button variant="ghost" size="sm" onClick={() => onChange(items.filter((_, at) => at !== index))}>
                            <Trash2Icon /> Remove
                        </Button>
                    )}
                </div>
            ))}
            {!disabled && (!field.max || items.length < field.max) && (
                <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onChange([...items, Object.fromEntries(Object.entries(field.item).map(([name, child]) => [name, child.default]))])}
                >
                    <PlusIcon /> Add
                </Button>
            )}
        </fieldset>
    );
}
