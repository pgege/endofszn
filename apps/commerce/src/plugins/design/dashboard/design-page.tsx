import type { DesignDocument } from '@endofszn/storefront-design';
import { graphql, ResultOf } from '@/gql';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    api,
    Badge,
    Button,
    Input,
    Label,
    Page,
    PageActionBar,
    PageActionBarRight,
    PageBlock,
    PageLayout,
    PageTitle,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    Switch,
    toast,
    useChannel,
    useNavigate,
} from '@vendure/dashboard';
import { ExternalLinkIcon, MonitorIcon, SmartphoneIcon, SparklesIcon } from 'lucide-react';
import { RefObject, useEffect, useRef, useState } from 'react';
import { useAssistant } from '../../assistant/dashboard/assistant-provider';
import { errorMessage } from '../../tenancy/dashboard/error-message';
import { describeSelection, selectionOf, selectionPath } from './selection';

const designDocument = graphql(`
    query EndofsznStoreDesign {
        storeDesign {
            document
            draft {
                id
                number
            }
            published {
                id
                number
            }
            publishedAt
            scheduled {
                id
                number
            }
            scheduledAt
        }
        storeDesignRevisions(take: 30) {
            id
            number
            note
            changes
            author
            source
            createdAt
        }
        storeProfile {
            storefrontUrl
        }
        storeDesignReviews(take: 1) {
            id
            createdAt
            summary
            source
            findings {
                issue
                where
                severity
                suggestion
            }
        }
        storeDesignExperiment {
            id
            status
            startedAt
            stoppedAt
            outcome
            visitorsNeeded
            verdict
            lift
            control {
                revision {
                    number
                }
                visitors
                orders
                conversionRate
            }
            variant {
                revision {
                    number
                }
                visitors
                orders
                conversionRate
            }
        }
        designExperimentReadiness {
            canStart
            reason
        }
        products(options: { take: 1 }) {
            items {
                slug
            }
        }
    }
`);

const previewDocument = graphql(`
    mutation EndofsznDesignPreview($revisionId: ID) {
        createDesignPreviewLink(revisionId: $revisionId) {
            url
            token
        }
    }
`);

const changesDocument = graphql(`
    query EndofsznDesignChanges($from: ID!, $to: ID!) {
        compareStoreDesignRevisions(fromRevisionId: $from, toRevisionId: $to)
    }
`);

const revisionDocument = graphql(`
    query EndofsznDesignRevision($id: ID!) {
        storeDesignRevision(id: $id) {
            id
            number
            document
        }
    }
`);

const saveDocument = graphql(`
    mutation EndofsznSaveDesign($input: UpdateStoreDesignDraftInput!) {
        updateStoreDesignDraft(input: $input) {
            draft {
                id
                number
            }
        }
    }
`);

const publishDocument = graphql(`
    mutation EndofsznPublishDesign($revisionId: ID) {
        publishStoreDesign(revisionId: $revisionId) {
            published {
                number
            }
        }
    }
`);

const scheduleDocument = graphql(`
    mutation EndofsznScheduleDesign($at: DateTime, $revisionId: ID) {
        scheduleStoreDesign(at: $at, revisionId: $revisionId) {
            scheduledAt
        }
    }
`);

const checkDocument = graphql(`
    mutation EndofsznCheckStorefront {
        runStoreDesignReview {
            id
            summary
        }
    }
`);

const startTestDocument = graphql(`
    mutation EndofsznStartDesignTest($revisionId: ID!) {
        startStoreDesignExperiment(revisionId: $revisionId) {
            id
        }
    }
`);

const stopTestDocument = graphql(`
    mutation EndofsznStopDesignTest($publishVariant: Boolean!) {
        stopStoreDesignExperiment(publishVariant: $publishVariant) {
            published {
                number
            }
        }
    }
`);

type DesignTest = NonNullable<ResultOf<typeof designDocument>['storeDesignExperiment']>;

const share = (value: number | null) => (value == null ? '–' : `${(value * 100).toFixed(1)}%`);

function verdictOf(test: DesignTest): string {
    const tested = test.variant.revision.number;
    const lift = Math.round(Math.abs(test.lift ?? 0) * 100);
    switch (test.verdict) {
        case 'variant-better':
            return `Revision ${tested} is ahead: ${lift}% more orders per visitor, with 95% confidence.`;
        case 'control-better':
            return `The live design is ahead: revision ${tested} has ${lift}% fewer orders per visitor, with 95% confidence.`;
        case 'no-clear-difference':
            return `No clear difference after ${test.control.visitors + test.variant.visitors} visitors, so either version is fine.`;
        default:
            return `Collecting: each version needs about ${test.visitorsNeeded} visitors before the result means anything (${test.control.visitors} and ${test.variant.visitors} so far).`;
    }
}

const SEVERITY_BADGES = { blocker: 'destructive', major: 'warning', minor: 'outline' } as const;
const SEVERITY_LABELS: Record<string, string> = { blocker: 'Blocking', major: 'Important', minor: 'Minor' };

const revertDocument = graphql(`
    mutation EndofsznRevertDesign($revisionId: ID!) {
        revertStoreDesign(revisionId: $revisionId) {
            published {
                number
            }
        }
    }
`);

type Revision = ResultOf<typeof designDocument>['storeDesignRevisions'][number];
type Device = 'desktop' | 'mobile';
type Confirmation = { kind: 'publish' | 'revert'; revision: Revision };

const when = (value: string | Date) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function tomorrowMorning(): string {
    const date = new Date(Date.now() + 86_400_000);
    date.setHours(9, 0, 0, 0);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T09:00`;
}

const SOURCES: Record<string, string> = { assistant: 'the assistant', dashboard: 'the dashboard', system: 'a schedule' };

function Frame({ src, title, device, frameRef }: { src?: string; title: string; device: Device; frameRef?: RefObject<HTMLIFrameElement | null> }) {
    return (
        <div className={device === 'mobile' ? 'mx-auto w-full max-w-[390px]' : 'w-full'}>
            {src ? (
                <iframe ref={frameRef} key={src} src={src} title={title} className="h-[720px] w-full rounded-lg border bg-background" />
            ) : (
                <div className="flex h-[720px] w-full items-center justify-center rounded-lg border text-sm text-muted-foreground">Loading the preview…</div>
            )}
        </div>
    );
}

function Choice({ id, label, value, options, onChange }: { id: string; label: string; value: string; options: Array<{ value: string; label: string }>; onChange: (value: string) => void }) {
    return (
        <div className="flex items-center gap-2">
            <Label htmlFor={id} className="text-muted-foreground">
                {label}
            </Label>
            <Select items={Object.fromEntries(options.map(option => [option.value, option.label]))} value={value} onValueChange={next => next && onChange(next)}>
                <SelectTrigger id={id} className="w-48">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {options.map(option => (
                        <SelectItem key={option.value} value={option.value}>
                            {option.label}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </div>
    );
}

export function DesignPage({ splat }: { splat?: string }) {
    const { activeChannel } = useChannel();
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const assistant = useAssistant();
    const queryKey = ['endofszn', 'storeDesign', activeChannel?.id];
    const { data, error } = useQuery({ queryKey, queryFn: () => api.query(designDocument) });
    const design = data?.storeDesign;
    const document = design?.document as DesignDocument | undefined;
    const [shownId, setShownId] = useState<string>();
    const revisionId = shownId ?? design?.draft?.id;
    const shown = data?.storeDesignRevisions.find(revision => revision.id === revisionId);
    const [page, setPage] = useState('/');
    const [device, setDevice] = useState<Device>('desktop');
    const [compare, setCompare] = useState(false);
    const [selecting, setSelecting] = useState(true);
    const [confirmation, setConfirmation] = useState<Confirmation>();
    const [scheduling, setScheduling] = useState(false);
    const [scheduleAt, setScheduleAt] = useState(tomorrowMorning);
    const [busy, setBusy] = useState(false);
    const [frameReady, setFrameReady] = useState(false);
    const frameRef = useRef<HTMLIFrameElement>(null);
    const selection = selectionOf(`/design/${splat ?? ''}`);
    const origin = data ? new URL(data.storeProfile.storefrontUrl).origin : undefined;

    const preview = useQuery({
        queryKey: ['endofszn', 'designPreview', activeChannel?.id, revisionId],
        enabled: !!revisionId,
        staleTime: 3_600_000,
        queryFn: () => api.mutate(previewDocument, { revisionId }),
    });
    const changes = useQuery({
        queryKey: ['endofszn', 'designChanges', activeChannel?.id, design?.published?.id, design?.draft?.id],
        enabled: !!design?.published && !!design?.draft && design.published.id !== design.draft.id,
        queryFn: () => api.query(changesDocument, { from: design!.published!.id, to: design!.draft!.id }),
    });

    useEffect(() => setFrameReady(false), [revisionId, page, selecting, compare, preview.data]);

    useEffect(() => {
        if (!origin) return;
        const onMessage = (event: MessageEvent) => {
            const message = event.data as { type?: string; area?: string; sectionId?: string } | null;
            if (event.origin !== origin || event.source !== frameRef.current?.contentWindow) return;
            if (message?.type === 'endofszn:design-ready') setFrameReady(true);
            if (message?.type === 'endofszn:design-select' && message.area && message.sectionId) void navigate({ to: selectionPath(message.area, message.sectionId) });
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
    }, [origin, navigate]);

    if (error) {
        return (
            <Page pageId="endofszn-design">
                <PageTitle>Design</PageTitle>
                <PageLayout>
                    <PageBlock column="main" blockId="design-unavailable">
                        <p className="text-sm text-muted-foreground">Only the store's owners can change its design. Select one of your stores to continue.</p>
                    </PageBlock>
                </PageLayout>
            </Page>
        );
    }
    if (!data || !design || !origin) {
        return null;
    }

    const token = preview.data?.createDesignPreviewLink.token;
    const draftSrc = token ? `${origin}${page}${page.includes('?') ? '&' : '?'}preview=${encodeURIComponent(token)}${selecting && !compare ? '&select=1' : ''}` : undefined;
    const hint = selecting && !compare && frameReady;
    const liveSrc = `${origin}${page}`;
    const unpublished = !!design.draft && design.draft.id !== design.published?.id;
    const pages = [
        { value: '/', label: 'Home' },
        { value: '/shop', label: 'Shop' },
        ...(data.products.items[0] ? [{ value: `/products/${data.products.items[0].slug}`, label: 'A product page' }] : []),
        ...(document?.pages ?? []).map(item => ({ value: `/pages/${item.slug}`, label: item.title })),
    ];
    const openAssistant = () => {
        if (!assistant.available) {
            toast('Select one of your stores to chat with the assistant');
        } else if (!assistant.open) {
            assistant.toggle();
        }
    };

    const run = async (work: () => Promise<unknown>, done: string, failed: string) => {
        setBusy(true);
        try {
            await work();
            await queryClient.invalidateQueries({ queryKey: ['endofszn'] });
            toast.success(done);
        } catch (err) {
            toast.error(errorMessage(err, failed));
        } finally {
            setBusy(false);
        }
    };
    const restoreAsDraft = (revision: Revision) =>
        run(
            async () => {
                const full = await api.query(revisionDocument, { id: revision.id });
                await api.mutate(saveDocument, {
                    input: { document: full.storeDesignRevision.document, baseRevisionId: design.draft?.id ?? null, note: `Back to revision ${revision.number}` },
                });
                setShownId(undefined);
            },
            `Revision ${revision.number} is the draft again`,
            'The draft could not be changed',
        );
    const confirm = () => {
        if (!confirmation) return;
        const { kind, revision } = confirmation;
        setConfirmation(undefined);
        void (kind === 'publish'
            ? run(() => api.mutate(publishDocument, { revisionId: revision.id }), `Revision ${revision.number} is live`, 'The design could not be published')
            : run(() => api.mutate(revertDocument, { revisionId: revision.id }), `Revision ${revision.number} is live again`, 'The design could not be reverted'));
    };
    const schedule = () =>
        run(
            async () => {
                await api.mutate(scheduleDocument, { at: new Date(scheduleAt).toISOString(), revisionId: design.draft?.id });
                setScheduling(false);
            },
            'The draft is scheduled',
            'The draft could not be scheduled',
        );
    const draftRevision = data.storeDesignRevisions.find(revision => revision.id === design.draft?.id);
    const latestReview = data.storeDesignReviews[0];
    const test = data.storeDesignExperiment;
    const testing = test?.status === 'running';
    const readiness = data.designExperimentReadiness;

    return (
        <Page pageId="endofszn-design">
            <PageTitle>Design</PageTitle>
            <PageActionBar>
                <PageActionBarRight>
                    <Button variant="outline" onClick={openAssistant}>
                        <SparklesIcon />
                        Design with the assistant
                    </Button>
                    {unpublished && draftRevision && (
                        <>
                            <Button variant="outline" disabled={busy || testing} onClick={() => setScheduling(true)}>
                                Schedule…
                            </Button>
                            <Button disabled={busy || testing} onClick={() => setConfirmation({ kind: 'publish', revision: draftRevision })}>
                                Publish
                            </Button>
                        </>
                    )}
                </PageActionBarRight>
            </PageActionBar>
            <PageLayout>
                <PageBlock column="main" blockId="design-preview">
                    {!design.draft ? (
                        <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed p-6">
                            <h2 className="text-lg font-semibold">Start your store's design</h2>
                            <p className="max-w-xl text-sm text-muted-foreground">
                                Shoppers see EndofSzn's default storefront until you publish a design. The assistant can read your brand from your website or photos, suggest
                                three directions and build the one you pick. Nothing goes live until you approve it.
                            </p>
                            <Button onClick={openAssistant}>
                                <SparklesIcon />
                                Design with the assistant
                            </Button>
                        </div>
                    ) : (
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-4">
                                <Choice id="design-page" label="Page" value={page} options={pages} onChange={setPage} />
                                <div className="flex items-center gap-2">
                                    <Switch id="design-compare" checked={compare} onCheckedChange={setCompare} />
                                    <Label htmlFor="design-compare">Before and after</Label>
                                </div>
                                {!compare && (
                                    <div className="flex items-center gap-2">
                                        <Switch id="design-select" checked={selecting} onCheckedChange={setSelecting} />
                                        <Label htmlFor="design-select">Select to edit</Label>
                                    </div>
                                )}
                            </div>
                            <div className="flex items-center gap-1">
                                <Button variant={device === 'desktop' ? 'secondary' : 'ghost'} size="icon" aria-label="Desktop" aria-pressed={device === 'desktop'} onClick={() => setDevice('desktop')}>
                                    <MonitorIcon />
                                </Button>
                                <Button variant={device === 'mobile' ? 'secondary' : 'ghost'} size="icon" aria-label="Phone" aria-pressed={device === 'mobile'} onClick={() => setDevice('mobile')}>
                                    <SmartphoneIcon />
                                </Button>
                                {draftSrc && (
                                    <a
                                        href={draftSrc.replace('&select=1', '')}
                                        target="_blank"
                                        rel="noreferrer"
                                        aria-label="Open the preview in a new tab"
                                        className="inline-flex size-9 items-center justify-center rounded-md hover:bg-accent"
                                    >
                                        <ExternalLinkIcon className="size-4" />
                                    </a>
                                )}
                            </div>
                        </div>
                    )}
                    {hint && <p className="mt-3 text-xs text-muted-foreground">Click any part of the preview to select it for the assistant.</p>}
                    <div className="mt-4">
                        {compare && design.draft ? (
                            <div className="grid gap-4 lg:grid-cols-2">
                                <div className="space-y-2">
                                    <p className="text-sm font-medium">Before: what shoppers see now</p>
                                    <Frame src={liveSrc} title="What shoppers see now" device={device} />
                                </div>
                                <div className="space-y-2">
                                    <p className="text-sm font-medium">After: revision {shown?.number ?? design.draft.number}</p>
                                    <Frame src={draftSrc} title={`Revision ${shown?.number ?? design.draft.number}`} device={device} />
                                </div>
                            </div>
                        ) : (
                            <Frame
                                src={design.draft ? draftSrc : liveSrc}
                                title={design.draft ? `Revision ${shown?.number ?? design.draft.number}` : 'Your storefront'}
                                device={device}
                                frameRef={frameRef}
                            />
                        )}
                    </div>
                </PageBlock>

                <PageBlock column="side" blockId="design-status" title="Status">
                    <dl className="space-y-3 text-sm">
                        <div>
                            <dt className="text-muted-foreground">Live</dt>
                            <dd>{design.published ? `Revision ${design.published.number}${design.publishedAt ? `, since ${when(design.publishedAt)}` : ''}` : "EndofSzn's default storefront"}</dd>
                        </div>
                        {design.draft && (
                            <div>
                                <dt className="text-muted-foreground">Draft</dt>
                                <dd>Revision {design.draft.number}{unpublished ? ', not live yet' : ', live'}</dd>
                            </div>
                        )}
                        {design.scheduled && design.scheduledAt && (
                            <div>
                                <dt className="text-muted-foreground">Scheduled</dt>
                                <dd className="flex flex-wrap items-center gap-2">
                                    Revision {design.scheduled.number} on {when(design.scheduledAt)}
                                    <Button
                                        variant="link"
                                        size="sm"
                                        className="h-auto p-0"
                                        disabled={busy}
                                        onClick={() => run(() => api.mutate(scheduleDocument, { at: null }), 'The schedule is cancelled', 'The schedule could not be cancelled')}
                                    >
                                        Cancel
                                    </Button>
                                </dd>
                            </div>
                        )}
                    </dl>
                    {unpublished && (
                        <div className="mt-4 space-y-2">
                            <p className="text-sm font-medium">Changes not live yet</p>
                            <ul className="list-disc space-y-1 ps-5 text-sm text-muted-foreground">
                                {(design.published ? changes.data?.compareStoreDesignRevisions ?? [] : ["Everything: publishing replaces EndofSzn's default storefront"]).slice(0, 8).map(change => (
                                    <li key={change}>{change}</li>
                                ))}
                            </ul>
                        </div>
                    )}
                </PageBlock>

                <PageBlock column="side" blockId="design-checks" title="Storefront checks">
                    {latestReview ? (
                        <div className="space-y-3 text-sm">
                            <p className="text-muted-foreground">
                                {latestReview.source === 'weekly' ? 'Weekly check' : 'Checked'} on {when(latestReview.createdAt)}
                            </p>
                            <p>{latestReview.summary}</p>
                            {latestReview.findings.length > 0 && (
                                <ul className="space-y-2">
                                    {latestReview.findings.slice(0, 5).map((finding, index) => (
                                        <li key={`${finding.issue}-${index}`} className="space-y-1">
                                            <div className="flex items-start gap-2">
                                                <Badge variant={SEVERITY_BADGES[finding.severity as keyof typeof SEVERITY_BADGES] ?? 'outline'}>{SEVERITY_LABELS[finding.severity] ?? finding.severity}</Badge>
                                                <span>{finding.issue}</span>
                                            </div>
                                            <p className="text-xs text-muted-foreground">{finding.suggestion}</p>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    ) : (
                        <p className="text-sm text-muted-foreground">Every week EndofSzn checks your live storefront for accessibility, speed and broken links, and emails the owners what to fix.</p>
                    )}
                    <div className="mt-3 flex flex-wrap gap-2">
                        <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => run(() => api.mutate(checkDocument, {}), 'The storefront has been checked', "The storefront couldn't be checked")}
                        >
                            {busy ? 'Checking…' : 'Check now'}
                        </Button>
                        {!!latestReview?.findings.length && (
                            <Button size="sm" variant="ghost" onClick={openAssistant}>
                                <SparklesIcon />
                                Fix with the assistant
                            </Button>
                        )}
                    </div>
                </PageBlock>

                <PageBlock column="side" blockId="design-test" title="Design test">
                    {test && testing ? (
                        <div className="space-y-3 text-sm">
                            <p>
                                Testing revision {test.variant.revision.number} against the live revision {test.control.revision.number} since {when(test.startedAt)}.
                                Each visitor who allows analytics always sees the same one.
                            </p>
                            <table className="w-full text-xs tabular-nums">
                                <thead className="text-left text-muted-foreground">
                                    <tr>
                                        <th className="pb-1 font-normal">Version</th>
                                        <th className="pb-1 font-normal">Visitors</th>
                                        <th className="pb-1 font-normal">Orders</th>
                                        <th className="pb-1 font-normal">Rate</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {[
                                        { label: `Live (${test.control.revision.number})`, arm: test.control },
                                        { label: `Revision ${test.variant.revision.number}`, arm: test.variant },
                                    ].map(({ label, arm }) => (
                                        <tr key={label} className="border-t">
                                            <td className="py-1">{label}</td>
                                            <td className="py-1">{arm.visitors.toLocaleString()}</td>
                                            <td className="py-1">{arm.orders.toLocaleString()}</td>
                                            <td className="py-1">{share(arm.conversionRate)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            <p>{verdictOf(test)}</p>
                            <div className="flex flex-wrap gap-2">
                                <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() =>
                                        run(() => api.mutate(stopTestDocument, { publishVariant: false }), 'The test has stopped and the live design stays', "The test couldn't be stopped")
                                    }
                                >
                                    Keep the live design
                                </Button>
                                <Button
                                    size="sm"
                                    disabled={busy}
                                    onClick={() =>
                                        run(
                                            () => api.mutate(stopTestDocument, { publishVariant: true }),
                                            `Revision ${test.variant.revision.number} is live`,
                                            "The test couldn't be stopped",
                                        )
                                    }
                                >
                                    Publish revision {test.variant.revision.number}
                                </Button>
                            </div>
                        </div>
                    ) : (
                        <div className="space-y-3 text-sm">
                            {test?.stoppedAt && (
                                <p className="text-muted-foreground">
                                    The test of revision {test.variant.revision.number} stopped on {when(test.stoppedAt)}:{' '}
                                    {test.outcome === 'variant' ? `revision ${test.variant.revision.number} went live` : 'the live design stayed'}.
                                </p>
                            )}
                            <p className={readiness.canStart ? undefined : 'text-muted-foreground'}>{readiness.reason}</p>
                            {readiness.canStart && unpublished && draftRevision && design.published && (
                                <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() =>
                                        run(() => api.mutate(startTestDocument, { revisionId: draftRevision.id }), 'The test has started', "The test couldn't start")
                                    }
                                >
                                    Test the draft against the live design
                                </Button>
                            )}
                        </div>
                    )}
                </PageBlock>

                {selection && (
                    <PageBlock column="side" blockId="design-selection" title="Selected">
                        <p className="text-sm">{describeSelection(document, selection.area, selection.sectionId) ?? 'A part of the page'}</p>
                        <p className="mt-1 text-xs text-muted-foreground">The assistant sees what you selected, so you can ask for a change such as “make this heading shorter”.</p>
                        <div className="mt-3 flex gap-2">
                            <Button size="sm" onClick={openAssistant}>
                                <SparklesIcon />
                                Ask the assistant
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => void navigate({ to: '/design' })}>
                                Clear
                            </Button>
                        </div>
                    </PageBlock>
                )}

                {data.storeDesignRevisions.length > 0 && (
                    <PageBlock column="side" blockId="design-history" title="History">
                        <ol className="space-y-4">
                            {data.storeDesignRevisions.map(revision => {
                                const live = revision.id === design.published?.id;
                                const draft = revision.id === design.draft?.id;
                                return (
                                    <li key={revision.id} className="space-y-1 text-sm">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="font-medium">Revision {revision.number}</span>
                                            {live && <Badge variant="success">Live</Badge>}
                                            {draft && <Badge variant="outline">Draft</Badge>}
                                            {revision.id === design.scheduled?.id && <Badge variant="warning">Scheduled</Badge>}
                                            {revision.id === revisionId && !draft && <Badge variant="ghost">Previewing</Badge>}
                                        </div>
                                        {revision.note && <p>{revision.note}</p>}
                                        <p className="text-xs text-muted-foreground">
                                            {when(revision.createdAt)}
                                            {revision.author ? ` by ${revision.author}` : ''}
                                            {revision.source !== 'dashboard' ? ` through ${SOURCES[revision.source] ?? revision.source}` : ''}
                                        </p>
                                        {revision.changes.length > 0 && (
                                            <p className="text-xs text-muted-foreground">
                                                {revision.changes.slice(0, 3).join('; ')}
                                                {revision.changes.length > 3 ? `; and ${revision.changes.length - 3} more` : ''}
                                            </p>
                                        )}
                                        <div className="flex flex-wrap gap-x-3">
                                            {revision.id !== revisionId && (
                                                <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setShownId(revision.id)}>
                                                    Preview
                                                </Button>
                                            )}
                                            {!draft && (
                                                <Button variant="link" size="sm" className="h-auto p-0" disabled={busy} onClick={() => void restoreAsDraft(revision)}>
                                                    Use as draft
                                                </Button>
                                            )}
                                            {!live && !draft && design.published && revision.number < design.published.number && (
                                                <Button variant="link" size="sm" className="h-auto p-0" disabled={busy} onClick={() => setConfirmation({ kind: 'revert', revision })}>
                                                    Revert to this
                                                </Button>
                                            )}
                                        </div>
                                    </li>
                                );
                            })}
                        </ol>
                    </PageBlock>
                )}
            </PageLayout>

            <AlertDialog open={!!confirmation} onOpenChange={open => !open && setConfirmation(undefined)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {confirmation?.kind === 'publish' ? `Publish revision ${confirmation.revision.number}?` : `Put revision ${confirmation?.revision.number} live again?`}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {confirmation?.kind === 'publish'
                                ? 'Shoppers see it straight away. You can revert to an earlier revision at any time.'
                                : 'Shoppers see it straight away. Your draft stays as it is.'}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={confirm}>{confirmation?.kind === 'publish' ? 'Publish' : 'Revert'}</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <AlertDialog open={scheduling} onOpenChange={setScheduling}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Schedule revision {design.draft?.number}</AlertDialogTitle>
                        <AlertDialogDescription>It goes live at this time, in your time zone. Until then shoppers see the live design.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <div className="space-y-2">
                        <Label htmlFor="design-schedule-at">Goes live</Label>
                        <Input id="design-schedule-at" type="datetime-local" value={scheduleAt} onChange={event => setScheduleAt(event.target.value)} />
                    </div>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction disabled={!scheduleAt || busy} onClick={() => void schedule()}>
                            Schedule
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </Page>
    );
}
