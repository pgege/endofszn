import { DiffEditor, Editor, type OnMount } from '@monaco-editor/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Button, Input, toast } from '@vendure/dashboard';
import {
    ChevronDownIcon,
    ChevronRightIcon,
    ChevronsDownUpIcon,
    ChevronsUpDownIcon,
    DownloadIcon,
    FileCodeIcon,
    FileIcon,
    FolderArchiveIcon,
    LockIcon,
    MessageSquarePlusIcon,
    SearchIcon,
    XIcon,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from '../../tenancy/dashboard/error-message';
import { monaco } from './monaco-setup';
import { archiveDocument, fileDocument, filesDocument, formatDocument, type SaveResult, saveFilesDocument } from './operations';

interface OpenFile {
    path: string;
    hash: string | null;
    original: string;
    text: string;
    binary: boolean;
    changedElsewhere?: boolean;
}

interface Conflict {
    path: string;
    theirs: { hash: string; text: string };
    mine: string;
}

export interface CodeTabProps {
    designId: string;
    canEdit: boolean;
    builderBusy: boolean;
    reveal: { path: string; line: number; at: number } | null;
    onReference: (reference: { path: string; from: number; to: number }) => void;
    onSaved: (result: SaveResult) => void;
    onFocus: () => void;
}

const LANGUAGES: Record<string, string> = { ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', json: 'json', css: 'css', md: 'markdown', html: 'html', svg: 'xml', yaml: 'yaml', yml: 'yaml' };
const languageOf = (path: string) => LANGUAGES[path.split('.').pop() ?? ''] ?? 'plaintext';
const baseName = (path: string) => path.split('/').pop() ?? path;

function download(name: string, blob: Blob) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function markdownToHtml(text: string): string {
    const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const inline = (value: string) =>
        escape(value)
            .replace(/`([^`]+)`/g, '<code>$1</code>')
            .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
            .replace(/\*([^*]+)\*/g, '<em>$1</em>');
    const html: string[] = [];
    let list = false;
    for (const line of text.split('\n')) {
        const heading = line.match(/^(#{1,4})\s+(.*)$/);
        const item = line.match(/^\s*[-*]\s+(.*)$/);
        if (!item && list) {
            html.push('</ul>');
            list = false;
        }
        if (heading) html.push(`<h${heading[1].length + 1}>${inline(heading[2])}</h${heading[1].length + 1}>`);
        else if (item) {
            if (!list) html.push('<ul>');
            list = true;
            html.push(`<li>${inline(item[1])}</li>`);
        } else if (line.trim()) html.push(`<p>${inline(line)}</p>`);
    }
    if (list) html.push('</ul>');
    return html.join('');
}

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
            const at = parts.slice(0, index + 1).join('/');
            if (!node.children.has(part)) node.children.set(part, { name: part, path: at, children: new Map(), file: index === parts.length - 1 });
            node = node.children.get(part)!;
        });
    }
    return root;
}

function sortedChildren(node: TreeNode): TreeNode[] {
    return [...node.children.values()].sort((a, b) => (a.file === b.file ? a.name.localeCompare(b.name) : a.file ? 1 : -1));
}

export default function CodeTab({ designId, canEdit, builderBusy, reveal, onReference, onSaved, onFocus }: CodeTabProps) {
    const queryClient = useQueryClient();
    const filesKey = ['endofszn', 'studioDesignFiles', designId];
    const { data } = useQuery({ queryKey: filesKey, queryFn: () => api.query(filesDocument, { design: designId }) });
    const listing = data?.studioDesignFiles;
    const hashes = useMemo(() => new Map(listing?.files.map(file => [file.path, file.hash]) ?? []), [listing]);
    const protectedFiles = useMemo(() => new Set(listing?.protected ?? []), [listing]);
    const [open, setOpen] = useState<OpenFile[]>([]);
    const [active, setActive] = useState<string | null>(null);
    const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['app', 'app/blocks', 'app/routes']));
    const [query, setQuery] = useState('');
    const [results, setResults] = useState<Array<{ path: string; line: number; preview: string }>>([]);
    const [markers, setMarkers] = useState<Map<string, SaveResult['diagnostics']>>(new Map());
    const [conflict, setConflict] = useState<Conflict | null>(null);
    const [saving, setSaving] = useState(false);
    const [preview, setPreview] = useState(false);
    const texts = useRef(new Map<string, { text: string | null; base64: string | null }>());
    const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const dragging = useRef<string | null>(null);
    const current = open.find(file => file.path === active) ?? null;
    const dirty = open.filter(file => file.text !== file.original);

    const contentsOf = useCallback(
        async (path: string, hash: string | null) => {
            const cached = hash ? texts.current.get(hash) : undefined;
            if (cached) return cached;
            const file = (await api.query(fileDocument, { design: designId, path })).studioDesignFile;
            const value = { text: file?.text ?? null, base64: file?.base64 ?? null };
            if (file?.hash) texts.current.set(file.hash, value);
            return value;
        },
        [designId],
    );

    const openFile = useCallback(
        async (path: string, line?: number) => {
            if (!open.some(file => file.path === path)) {
                const hash = hashes.get(path) ?? null;
                const contents = await contentsOf(path, hash);
                setOpen(files => (files.some(file => file.path === path) ? files : [...files, { path, hash, original: contents.text ?? '', text: contents.text ?? '', binary: contents.text === null }]));
            }
            setActive(path);
            if (line) setTimeout(() => editorRef.current?.revealLineInCenter(line) ?? undefined, 50);
            if (line) setTimeout(() => editorRef.current?.setPosition({ lineNumber: line, column: 1 }), 60);
        },
        [open, hashes, contentsOf],
    );

    useEffect(() => {
        if (!reveal || !hashes.has(reveal.path)) return;
        void openFile(reveal.path, reveal.line);
    }, [reveal, hashes]);

    useEffect(() => {
        const onLive = (event: Event) => {
            const detail = (event as CustomEvent<{ type: string; data: { design?: string; changed?: string[]; deleted?: string[]; actor?: { kind?: string } } }>).detail;
            if (detail.type !== 'studio.draft' || detail.data.design !== designId) return;
            void queryClient.invalidateQueries({ queryKey: filesKey });
        };
        window.addEventListener('endofszn:live', onLive);
        return () => window.removeEventListener('endofszn:live', onLive);
    }, [designId, queryClient]);

    useEffect(() => {
        if (!listing) return;
        setOpen(files =>
            files.map(file => {
                const latest = hashes.get(file.path) ?? null;
                if (latest === file.hash) return file;
                if (file.text !== file.original) return { ...file, changedElsewhere: true };
                const cached = latest ? texts.current.get(latest) : undefined;
                if (cached) return { ...file, hash: latest, original: cached.text ?? '', text: cached.text ?? '', changedElsewhere: false };
                if (latest)
                    void contentsOf(file.path, latest).then(contents =>
                        setOpen(next => next.map(item => (item.path === file.path && item.text === item.original ? { ...item, hash: latest, original: contents.text ?? '', text: contents.text ?? '' } : item))),
                    );
                return file;
            }),
        );
    }, [listing]);

    useEffect(() => {
        const handle = setTimeout(async () => {
            const term = query.trim().toLowerCase();
            if (term.length < 2 || !listing) {
                setResults([]);
                return;
            }
            const found: Array<{ path: string; line: number; preview: string }> = [];
            const candidates = listing.files.filter(file => !/\.(png|jpe?g|gif|webp|ico|woff2?)$/.test(file.path));
            for (let start = 0; start < candidates.length; start += 8) {
                const batch = candidates.slice(start, start + 8);
                const loaded = await Promise.all(batch.map(async file => ({ file, contents: await contentsOf(file.path, file.hash) })));
                for (const { file, contents } of loaded) {
                    if (file.path.toLowerCase().includes(term)) found.push({ path: file.path, line: 1, preview: 'File name' });
                    const opened = open.find(item => item.path === file.path);
                    (opened?.text ?? contents.text ?? '').split('\n').forEach((line, index) => {
                        if (line.toLowerCase().includes(term) && found.length < 200) found.push({ path: file.path, line: index + 1, preview: line.trim().slice(0, 120) });
                    });
                }
            }
            setResults(found);
        }, 250);
        return () => clearTimeout(handle);
    }, [query, listing]);

    useEffect(() => {
        const model = current ? monaco.editor.getModels().find(item => item.uri.path.replace(/^\//, '') === current.path) : null;
        if (!model) return;
        const list = markers.get(current!.path) ?? [];
        monaco.editor.setModelMarkers(
            model,
            'studio',
            list.map(item => ({
                severity: item.kind === 'lint' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Error,
                message: `${item.message}${item.rule ? ` (${item.rule})` : ''}`,
                startLineNumber: item.line ?? 1,
                startColumn: item.column ?? 1,
                endLineNumber: item.line ?? 1,
                endColumn: (item.column ?? 1) + 1,
            })),
        );
    }, [markers, current?.path, current?.hash]);

    const save = useCallback(
        async (files: OpenFile[], options: { overHash?: string } = {}) => {
            if (!files.length || saving) return;
            setSaving(true);
            try {
                const result = (
                    await api.mutate(saveFilesDocument, {
                        design: designId,
                        files: files.map(file => ({ path: file.path, contents: file.text, baseHash: options.overHash ?? file.hash })),
                    })
                ).saveStudioDesignFiles;
                const byFile = new Map<string, SaveResult['diagnostics']>();
                for (const item of result.diagnostics) byFile.set(item.file, [...(byFile.get(item.file) ?? []), item]);
                setMarkers(byFile);
                await queryClient.invalidateQueries({ queryKey: filesKey });
                const fresh = (await queryClient.fetchQuery({ queryKey: filesKey, queryFn: () => api.query(filesDocument, { design: designId }) })).studioDesignFiles;
                const latest = new Map(fresh.files.map(file => [file.path, file.hash]));
                setOpen(list =>
                    list.map(item => (result.changed.includes(item.path) ? { ...item, original: item.text, hash: latest.get(item.path) ?? item.hash, changedElsewhere: false } : item)),
                );
                for (const refused of result.refused) toast.error(`${refused.path}: ${refused.reason}`);
                if (result.conflicts.length) {
                    const path = result.conflicts[0];
                    const theirsHash = latest.get(path) ?? '';
                    const theirs = await contentsOf(path, theirsHash);
                    setConflict({ path, theirs: { hash: theirsHash, text: theirs.text ?? '' }, mine: files.find(file => file.path === path)?.text ?? '' });
                }
                if (result.version) toast.success(`Saved as version ${result.version.number}${result.diagnostics.length ? `, with ${result.diagnostics.length} problem${result.diagnostics.length === 1 ? '' : 's'} to look at` : ''}`);
                onSaved(result);
            } catch (error) {
                toast.error(`Not saved: ${errorMessage(error, 'Something went wrong. Try again.')}`);
            } finally {
                setSaving(false);
            }
        },
        [designId, saving, queryClient, contentsOf, onSaved],
    );

    const format = useCallback(async () => {
        if (!current || current.binary) return;
        try {
            const text = (await api.mutate(formatDocument, { design: designId, path: current.path, text: current.text })).formatStudioDesignFile;
            setOpen(list => list.map(item => (item.path === current.path ? { ...item, text } : item)));
        } catch (error) {
            toast.error(errorMessage(error, 'Something went wrong. Try again.'));
        }
    }, [current, designId]);

    const referenceSelection = useCallback(() => {
        const selection = editorRef.current?.getSelection();
        if (!current || !selection) return;
        onReference({ path: current.path, from: selection.startLineNumber, to: selection.endLineNumber });
    }, [current, onReference]);

    const saveRef = useRef<() => void>(() => undefined);
    saveRef.current = () => {
        if (canEdit && !builderBusy) void save(dirty);
    };
    const referenceRef = useRef(referenceSelection);
    referenceRef.current = referenceSelection;

    const onMount: OnMount = editor => {
        editorRef.current = editor;
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveRef.current());
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyL, () => referenceRef.current());
        editor.onDidFocusEditorText(() => onFocus());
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

    const tree = useMemo(() => treeOf(listing?.files.map(file => file.path) ?? []), [listing]);
    const allFolders = useMemo(() => {
        const out: string[] = [];
        const walk = (node: TreeNode) => {
            for (const child of node.children.values()) {
                if (!child.file) {
                    out.push(child.path);
                    walk(child);
                }
            }
        };
        walk(tree);
        return out;
    }, [tree]);

    const renderNode = (node: TreeNode, depth: number) =>
        sortedChildren(node).map(child =>
            child.file ? (
                <button
                    key={child.path}
                    type="button"
                    onClick={() => void openFile(child.path)}
                    className={`flex w-full items-center gap-1.5 truncate rounded px-1 py-0.5 text-left text-xs hover:bg-muted ${active === child.path ? 'bg-muted font-medium' : ''}`}
                    style={{ paddingLeft: depth * 12 + 18 }}
                >
                    {/\.(tsx?|jsx?|css|json)$/.test(child.name) ? <FileCodeIcon className="size-3.5 shrink-0" /> : <FileIcon className="size-3.5 shrink-0" />}
                    <span className="truncate">{child.name}</span>
                    {protectedFiles.has(child.path) && <LockIcon className="ml-auto size-3 shrink-0 text-muted-foreground" aria-label="Protected" />}
                </button>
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

    const readOnly = !canEdit || !current || protectedFiles.has(current.path) || current.binary;

    return (
        <div
            className="flex h-full min-h-0"
            onKeyDown={event => {
                if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'f') {
                    event.preventDefault();
                    searchRef.current?.focus();
                }
            }}
        >
            <aside className="flex w-60 shrink-0 flex-col border-r">
                <div className="flex items-center gap-1 border-b p-2">
                    <SearchIcon className="size-3.5 text-muted-foreground" />
                    <Input ref={searchRef} value={query} onChange={event => setQuery(event.target.value)} placeholder="Search the design (⇧⌘F)" className="h-7 text-xs" />
                    <Button variant="ghost" size="icon-sm" aria-label="Expand all" onClick={() => setExpanded(new Set(allFolders))}>
                        <ChevronsUpDownIcon />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label="Collapse all" onClick={() => setExpanded(new Set())}>
                        <ChevronsDownUpIcon />
                    </Button>
                </div>
                <div className="flex-1 overflow-auto p-1">
                    {query.trim().length >= 2 ? (
                        <ul className="space-y-0.5">
                            {results.length === 0 && <li className="px-2 py-1 text-xs text-muted-foreground">Nothing found</li>}
                            {results.map(result => (
                                <li key={`${result.path}:${result.line}`}>
                                    <button type="button" onClick={() => void openFile(result.path, result.line)} className="w-full rounded px-2 py-1 text-left text-xs hover:bg-muted">
                                        <span className="font-medium">
                                            {baseName(result.path)}:{result.line}
                                        </span>
                                        <span className="block truncate text-muted-foreground">{result.preview}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        renderNode(tree, 0)
                    )}
                </div>
                <div className="flex gap-1 border-t p-2">
                    <Button
                        variant="outline"
                        size="sm"
                        className="flex-1"
                        onClick={async () => {
                            try {
                                const archive = (await api.query(archiveDocument, { design: designId })).studioDesignCodeArchive;
                                download(archive.filename, new Blob([Uint8Array.from(atob(archive.base64), char => char.charCodeAt(0))], { type: 'application/zip' }));
                            } catch (error) {
                                toast.error(errorMessage(error, 'Something went wrong. Try again.'));
                            }
                        }}
                    >
                        <FolderArchiveIcon /> Download code
                    </Button>
                </div>
            </aside>
            <section className="flex min-w-0 flex-1 flex-col">
                <div className="flex items-center gap-1 overflow-x-auto border-b px-1" role="tablist" aria-label="Open files">
                    {open.map(file => (
                        <div
                            key={file.path}
                            role="tab"
                            aria-selected={file.path === active}
                            draggable
                            onDragStart={() => (dragging.current = file.path)}
                            onDragOver={event => event.preventDefault()}
                            onDrop={() => {
                                const from = dragging.current;
                                dragging.current = null;
                                if (!from || from === file.path) return;
                                setOpen(list => {
                                    const moving = list.find(item => item.path === from)!;
                                    const rest = list.filter(item => item.path !== from);
                                    const at = rest.findIndex(item => item.path === file.path);
                                    return [...rest.slice(0, at), moving, ...rest.slice(at)];
                                });
                            }}
                            className={`flex shrink-0 items-center gap-1 rounded-t px-2 py-1.5 text-xs ${file.path === active ? 'bg-muted font-medium' : 'text-muted-foreground'}`}
                        >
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
                        <div className="flex items-center gap-1 border-b px-2 py-1">
                            <span className="truncate text-xs text-muted-foreground">{current.path}</span>
                            {current.changedElsewhere && <span className="text-xs font-medium text-amber-600">Changed by the assistant since you started editing; saving opens a merge</span>}
                            <div className="ml-auto flex items-center gap-1">
                                {current.path.endsWith('.md') && (
                                    <Button variant="ghost" size="sm" onClick={() => setPreview(value => !value)}>
                                        {preview ? 'Edit' : 'Preview'}
                                    </Button>
                                )}
                                <Button variant="ghost" size="icon-sm" aria-label="Reference these lines in the chat (⇧⌘L)" title="Reference in chat (⇧⌘L)" onClick={referenceSelection}>
                                    <MessageSquarePlusIcon />
                                </Button>
                                <Button variant="ghost" size="icon-sm" aria-label="Download this file" onClick={() => download(baseName(current.path), new Blob([current.text], { type: 'text/plain' }))}>
                                    <DownloadIcon />
                                </Button>
                                {canEdit && (
                                    <>
                                        <Button variant="ghost" size="sm" disabled={readOnly} onClick={() => void format()}>
                                            Format
                                        </Button>
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            disabled={!dirty.length}
                                            onClick={() => setOpen(list => list.map(item => ({ ...item, text: item.original, changedElsewhere: false })))}
                                        >
                                            Discard
                                        </Button>
                                        <Button size="sm" disabled={!dirty.length || saving || builderBusy} title={builderBusy ? 'The assistant is working on this design' : undefined} onClick={() => void save(dirty)}>
                                            {saving ? 'Saving…' : builderBusy ? 'Builder working…' : `Save${dirty.length > 1 ? ` ${dirty.length} files` : ''}`}
                                        </Button>
                                    </>
                                )}
                            </div>
                        </div>
                        <div className="min-h-0 flex-1">
                            {conflict ? (
                                <div className="flex h-full flex-col">
                                    <div className="flex items-center gap-2 border-b bg-amber-50 px-3 py-2 text-xs dark:bg-amber-950">
                                        <span className="font-medium">{conflict.path} changed while you edited it. Theirs is on the left, yours on the right.</span>
                                        <div className="ml-auto flex gap-1">
                                            <Button
                                                size="sm"
                                                variant="outline"
                                                onClick={() => {
                                                    setOpen(list => list.map(item => (item.path === conflict.path ? { ...item, hash: conflict.theirs.hash, original: conflict.theirs.text, text: conflict.theirs.text, changedElsewhere: false } : item)));
                                                    setConflict(null);
                                                }}
                                            >
                                                Use theirs
                                            </Button>
                                            <Button
                                                size="sm"
                                                onClick={() => {
                                                    const mine = open.find(item => item.path === conflict.path);
                                                    const merged = (editorRef.current as unknown as { getModifiedEditor?: () => { getValue: () => string } })?.getModifiedEditor?.().getValue() ?? conflict.mine;
                                                    if (mine) void save([{ ...mine, text: merged }], { overHash: conflict.theirs.hash });
                                                    setConflict(null);
                                                }}
                                            >
                                                Save mine
                                            </Button>
                                        </div>
                                    </div>
                                    <DiffEditor
                                        original={conflict.theirs.text}
                                        modified={conflict.mine}
                                        language={languageOf(conflict.path)}
                                        onMount={editor => (editorRef.current = editor as never)}
                                        options={{ renderSideBySide: true, minimap: { enabled: false }, fontSize: 13 }}
                                    />
                                </div>
                            ) : preview && current.path.endsWith('.md') ? (
                                <article className="prose prose-sm h-full max-w-none overflow-auto p-4 dark:prose-invert" dangerouslySetInnerHTML={{ __html: markdownToHtml(current.text) }} />
                            ) : current.binary ? (
                                <p className="p-4 text-sm text-muted-foreground">This file isn't text, so it can't be edited here.</p>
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
                    <p className="p-6 text-sm text-muted-foreground">Open a file from the list. Saving makes a version, the preview updates, and type and lint errors show in the editor.</p>
                )}
            </section>
        </div>
    );
}
