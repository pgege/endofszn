import { Editor, type OnMount } from '@monaco-editor/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Button, Input, toast } from '@vendure/dashboard';
import { ChevronDownIcon, ChevronRightIcon, FileCodeIcon, FileIcon, SearchIcon, XIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from '../../tenancy/dashboard/error-message';
import { type Revision, revisionRef } from './common';
import { monaco } from './monaco-setup';
import { designKey, designsKey, fileDocument, filesDocument, saveFilesDocument } from './operations';

interface OpenFile {
    path: string;
    original: string;
    text: string;
    binary: boolean;
}

export interface CodeViewProps {
    designId: string;
    revision: Revision;
    /** Whether saving is allowed here: the latest version or an open change request. */
    editable: boolean;
    /** Why it isn't, shown above the editor. */
    readOnlyReason?: string;
    /** A file to open, e.g. from a change request's list of changed files. */
    reveal: { path: string; at: number } | null;
    /** After a save: the change request it went to (a new one when saving from a version). */
    onSaved: (changeRequest: number, opened: boolean) => void;
}

const LANGUAGES: Record<string, string> = { ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', json: 'json', css: 'css', md: 'markdown', html: 'html', svg: 'xml', yaml: 'yaml', yml: 'yaml' };
const languageOf = (path: string) => LANGUAGES[path.split('.').pop() ?? ''] ?? 'plaintext';
const baseName = (path: string) => path.split('/').pop() ?? path;

interface TreeNode {
    name: string;
    path: string;
    children: Map<string, TreeNode>;
    file: boolean;
}

function treeOf(paths: string[]): TreeNode {
    const root: TreeNode = { name: '', path: '', children: new Map(), file: false };
    for (const path of paths) {
        let node = root;
        const parts = path.split('/');
        parts.forEach((part, index) => {
            if (!node.children.has(part)) node.children.set(part, { name: part, path: parts.slice(0, index + 1).join('/'), children: new Map(), file: index === parts.length - 1 });
            node = node.children.get(part)!;
        });
    }
    return root;
}

const sortedChildren = (node: TreeNode) => [...node.children.values()].sort((a, b) => (a.file === b.file ? a.name.localeCompare(b.name) : a.file ? 1 : -1));

/** The design's files at a revision, edited with Monaco; saving commits to a change request. */
export default function CodeView({ designId, revision, editable, readOnlyReason, reveal, onSaved }: CodeViewProps) {
    const queryClient = useQueryClient();
    const ref = revisionRef(revision);
    const { data, isPending } = useQuery({ queryKey: [...designKey(designId), 'files', ref], queryFn: () => api.query(filesDocument, { id: designId, revision: ref }) });
    const files = data?.artifact?.files ?? [];
    const [open, setOpen] = useState<OpenFile[]>([]);
    const [active, setActive] = useState<string | null>(null);
    const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['app', 'app/routes']));
    const [filter, setFilter] = useState('');
    const [message, setMessage] = useState('');
    const [saving, setSaving] = useState(false);
    const current = open.find(file => file.path === active) ?? null;
    const dirty = open.filter(file => file.text !== file.original);

    const load = useCallback(
        async (path: string) => {
            const result = await queryClient.fetchQuery({
                queryKey: [...designKey(designId), 'file', ref, path],
                queryFn: () => api.query(fileDocument, { id: designId, revision: ref, path }),
            });
            return result.artifact?.file ?? null;
        },
        [designId, ref, queryClient],
    );

    const openFile = useCallback(
        async (path: string) => {
            if (!open.some(file => file.path === path)) {
                try {
                    const text = await load(path);
                    setOpen(list => (list.some(file => file.path === path) ? list : [...list, { path, original: text ?? '', text: text ?? '', binary: text === null }]));
                } catch (error) {
                    toast.error(errorMessage(error, `${baseName(path)} couldn't be opened`));
                    return;
                }
            }
            setActive(path);
            const folders = path.split('/').slice(0, -1).map((_, index, parts) => parts.slice(0, index + 1).join('/'));
            setExpanded(set => new Set([...set, ...folders]));
        },
        [open, load],
    );

    useEffect(() => {
        if (reveal) void openFile(reveal.path);
    }, [reveal]);

    // A new revision: refresh the open files nobody has edited; keep edits in progress.
    useEffect(() => {
        let cancelled = false;
        void Promise.all(
            open.map(async file => {
                if (file.text !== file.original) return file;
                const text = await load(file.path).catch(() => null);
                return { ...file, original: text ?? '', text: text ?? '', binary: text === null };
            }),
        ).then(next => !cancelled && setOpen(list => list.map(file => next.find(item => item.path === file.path && file.text === file.original) ?? file)));
        return () => {
            cancelled = true;
        };
    }, [ref]);

    const save = useCallback(async () => {
        if (!dirty.length || saving || !editable) return;
        setSaving(true);
        try {
            const changeRequest = revision.kind === 'cr' ? revision.number : null;
            const text = message.trim() || (dirty.length === 1 ? `Edit ${baseName(dirty[0].path)}` : `Edit ${dirty.length} files`);
            const result = (await api.mutate(saveFilesDocument, { artifactId: designId, changeRequest, message: text, files: dirty.map(file => ({ path: file.path, content: file.text })) })).saveArtifactFiles;
            setOpen(list => list.map(file => (dirty.some(item => item.path === file.path) ? { ...file, original: file.text } : file)));
            setMessage('');
            void queryClient.invalidateQueries({ queryKey: designsKey });
            toast.success(changeRequest ? `Saved to change request ${result.number}` : `Saved. Your edits are in change request ${result.number}, so nothing changed on the live site.`);
            onSaved(result.number, !changeRequest);
        } catch (error) {
            toast.error(`Not saved: ${errorMessage(error, 'Something went wrong. Try again.')}`);
        } finally {
            setSaving(false);
        }
    }, [dirty, saving, editable, revision, message, designId, queryClient, onSaved]);

    const saveRef = useRef(save);
    saveRef.current = save;
    const onMount: OnMount = editor => {
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => void saveRef.current());
    };

    const close = (path: string) => {
        const file = open.find(item => item.path === path);
        if (file && file.text !== file.original && !window.confirm(`Close ${baseName(path)} without saving your changes?`)) return;
        const next = open.filter(item => item.path !== path);
        setOpen(next);
        if (active === path) setActive(next.at(-1)?.path ?? null);
    };

    useEffect(() => {
        const beforeUnload = (event: BeforeUnloadEvent) => {
            if (dirty.length) event.preventDefault();
        };
        window.addEventListener('beforeunload', beforeUnload);
        return () => window.removeEventListener('beforeunload', beforeUnload);
    }, [dirty.length]);

    const tree = useMemo(() => treeOf(files.map(file => file.path)), [files]);
    const matches = filter.trim() ? files.filter(file => file.path.toLowerCase().includes(filter.trim().toLowerCase())) : null;

    const fileButton = (path: string, label: string, indent: number) => (
        <button
            key={path}
            type="button"
            onClick={() => void openFile(path)}
            className={`flex w-full items-center gap-1.5 truncate rounded px-1 py-0.5 text-left text-xs hover:bg-muted ${active === path ? 'bg-muted font-medium' : ''}`}
            style={{ paddingLeft: indent }}
            title={path}
        >
            {/\.(tsx?|jsx?|css|json)$/.test(path) ? <FileCodeIcon className="size-3.5 shrink-0" /> : <FileIcon className="size-3.5 shrink-0" />}
            <span className="truncate">{label}</span>
        </button>
    );

    const renderNode = (node: TreeNode, depth: number): React.ReactNode =>
        sortedChildren(node).map(child =>
            child.file ? (
                fileButton(child.path, child.name, depth * 12 + 18)
            ) : (
                <div key={child.path}>
                    <button
                        type="button"
                        onClick={() => setExpanded(set => (set.has(child.path) ? new Set([...set].filter(item => item !== child.path)) : new Set([...set, child.path])))}
                        className="flex w-full items-center gap-1 rounded px-1 py-0.5 text-left text-xs font-medium hover:bg-muted"
                        style={{ paddingLeft: depth * 12 + 4 }}
                        aria-expanded={expanded.has(child.path)}
                    >
                        {expanded.has(child.path) ? <ChevronDownIcon className="size-3.5" /> : <ChevronRightIcon className="size-3.5" />}
                        {child.name}
                    </button>
                    {expanded.has(child.path) && renderNode(child, depth + 1)}
                </div>
            ),
        );

    const readOnly = !editable || !current || current.binary;

    return (
        <div className="flex h-full min-h-0">
            <aside className="flex w-60 shrink-0 flex-col border-r">
                <div className="flex items-center gap-1 border-b p-2">
                    <SearchIcon className="size-3.5 text-muted-foreground" />
                    <Input value={filter} onChange={event => setFilter(event.target.value)} placeholder="Find a file" className="h-7 text-xs" aria-label="Find a file" />
                </div>
                <div className="flex-1 overflow-auto p-1">
                    {isPending ? (
                        <p className="px-2 py-1 text-xs text-muted-foreground">Loading files…</p>
                    ) : matches ? (
                        matches.length ? matches.map(file => fileButton(file.path, file.path, 8)) : <p className="px-2 py-1 text-xs text-muted-foreground">No file matches</p>
                    ) : (
                        renderNode(tree, 0)
                    )}
                </div>
            </aside>
            <section className="flex min-w-0 flex-1 flex-col">
                {!editable && readOnlyReason && <p className="border-b bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground">{readOnlyReason}</p>}
                <div className="flex items-center gap-1 overflow-x-auto border-b px-1" role="tablist" aria-label="Open files">
                    {open.map(file => (
                        <div key={file.path} role="tab" aria-selected={file.path === active} className={`flex shrink-0 items-center gap-1 rounded-t px-2 py-1.5 text-xs ${file.path === active ? 'bg-muted font-medium' : 'text-muted-foreground'}`}>
                            <button type="button" onClick={() => setActive(file.path)} title={file.path}>
                                {baseName(file.path)}
                                {file.text !== file.original ? ' •' : ''}
                            </button>
                            <button type="button" aria-label={`Close ${baseName(file.path)}`} onClick={() => close(file.path)}>
                                <XIcon className="size-3" />
                            </button>
                        </div>
                    ))}
                </div>
                {current ? (
                    <>
                        <div className="flex flex-wrap items-center gap-2 border-b px-2 py-1">
                            <span className="truncate text-xs text-muted-foreground">{current.path}</span>
                            {editable && (
                                <div className="ml-auto flex items-center gap-1">
                                    <Input value={message} onChange={event => setMessage(event.target.value)} placeholder="What did you change? (optional)" className="h-7 w-64 text-xs" aria-label="What did you change?" />
                                    <Button variant="ghost" size="sm" disabled={!dirty.length} onClick={() => setOpen(list => list.map(item => ({ ...item, text: item.original })))}>
                                        Discard
                                    </Button>
                                    <Button size="sm" disabled={!dirty.length || saving} onClick={() => void save()}>
                                        {saving ? 'Saving…' : `Save${dirty.length > 1 ? ` ${dirty.length} files` : ''}`}
                                    </Button>
                                </div>
                            )}
                        </div>
                        <div className="min-h-0 flex-1">
                            {current.binary ? (
                                <p className="p-4 text-sm text-muted-foreground">This file isn't text, so it can't be shown here.</p>
                            ) : (
                                <Editor
                                    path={current.path}
                                    language={languageOf(current.path)}
                                    value={current.text}
                                    onMount={onMount}
                                    onChange={value => setOpen(list => list.map(item => (item.path === current.path ? { ...item, text: value ?? '' } : item)))}
                                    options={{ readOnly, minimap: { enabled: false }, fontSize: 13, automaticLayout: true, scrollBeyondLastLine: false, tabSize: 2 }}
                                />
                            )}
                        </div>
                    </>
                ) : (
                    <p className="p-6 text-sm text-muted-foreground">
                        Open a file from the list.{' '}
                        {editable ? (revision.kind === 'cr' ? 'Saving adds your edits to this change request.' : 'Saving puts your edits in a change request of your own, so nothing changes on the live site until it is merged and published.') : ''}
                    </p>
                )}
            </section>
        </div>
    );
}
