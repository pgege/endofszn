import { useQueryClient } from '@tanstack/react-query';
import { api, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, toast } from '@vendure/dashboard';
import { LoaderCircleIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CheckBadge, CheckList } from './checks';
import { useDesignAction } from './common';
import { TimedProgress } from './progress';
import { type Check, type Design, designsKey, type LiveVersion, type PublishResult, startChecksDocument, startPublishDocument } from './operations';

/** How long the checks before going live usually take (a browser opens every page twice): the bar fills towards it. */
const TYPICAL_CHECK_SECONDS = 60;

interface PublishProps {
    design: Design;
    version: number | null;
    live: LiveVersion | null;
    onClose: () => void;
}

function wording(design: Design, version: number, live: LiveVersion | null) {
    if (live?.artifact.id === design.id && live.version > version)
        return { title: `Roll back to version ${version}?`, action: 'Roll back', description: `Shoppers go back to version ${version} of ${design.name}, from version ${live.version}. Nothing is deleted, and you can publish a newer version again at any time.` };
    if (live && live.artifact.id !== design.id)
        return { title: `Publish ${design.name}?`, action: 'Publish', description: `Shoppers switch from ${live.artifact.name} (version ${live.version}) to version ${version} of ${design.name}.` };
    return { title: `Publish version ${version}?`, action: 'Publish', description: `Shoppers see version ${version} of ${design.name} as soon as it's published.` };
}

/** Run the live checks on a version, then put it live; owners may publish past failed page checks, never the security scan. */
export function PublishDialog({ design, version, live, onClose }: PublishProps) {
    const queryClient = useQueryClient();
    // Both run in the background (the checks open every page in a browser); the live stream says when they're done.
    const check = useDesignAction<Check[]>();
    const publish = useDesignAction<PublishResult>();
    const [found, setFound] = useState<Check[] | null>(null);
    const [checkFailed, setCheckFailed] = useState(false);
    // `again` forgets what the checks found and runs them again (a picture added since, a service that was down).
    const runChecks = (number: number, again: boolean) => {
        setCheckFailed(false);
        void check.start(async () => (await api.mutate(startChecksDocument, { design: design.id, version: number, again })).startDesignChecks.id);
    };
    const startPublish = (override: boolean) => void publish.start(async () => (await api.mutate(startPublishDocument, { design: design.id, version: version!, override })).startDesignPublish.id);

    useEffect(() => {
        if (version === null) return;
        setFound(null);
        publish.reset();
        runChecks(version, false);
    }, [version]);
    useEffect(() => {
        if (check.state.status === 'done') setFound(check.state.result);
        if (check.state.status === 'failed') {
            setCheckFailed(true);
            toast.error(check.state.problem || "The checks couldn't run. Try again.");
        }
    }, [check.state.status]);
    useEffect(() => {
        const state = publish.state;
        if (state.status === 'done') {
            void queryClient.invalidateQueries({ queryKey: designsKey });
            toast.success(`Version ${state.result.version} is live${state.result.overrides.length ? `, past ${state.result.overrides.join(', ')}` : ''}`);
            onClose();
        } else if (state.status === 'failed') {
            toast.error(state.problem || "It wasn't published. Try again.");
            publish.reset();
        }
    }, [publish.state.status]);

    if (version === null) return null;
    const alreadyLive = live?.artifact.id === design.id && live.version === version;
    const copy = wording(design, version, live);
    const checks: Check[] = found ?? [];
    const stopping = checks.filter(item => item.blocks && item.status !== 'passed');
    const unforgivable = stopping.filter(item => !item.overridable);
    const canPublish = !!found && stopping.length === 0;
    const canOverride = !alreadyLive && !!found && stopping.length > 0 && unforgivable.length === 0;

    return (
        <Dialog open onOpenChange={open => !open && onClose()}>
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{alreadyLive ? `Version ${version} is live` : copy.title}</DialogTitle>
                    <DialogDescription>{alreadyLive ? 'Shoppers already see this version. The checks below are what publishing it again would find.' : copy.description}</DialogDescription>
                </DialogHeader>
                <div className="max-h-[50vh] space-y-3 overflow-auto">
                    <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold">Checks before going live</h3>
                        <div className="flex items-center gap-2">
                            {found && !check.running && stopping.length > 0 && (
                                <Button variant="ghost" size="sm" onClick={() => runChecks(version, true)}>
                                    Check again
                                </Button>
                            )}
                            {found && !check.running && <CheckBadge checks={checks} />}
                        </div>
                    </div>
                    {check.running ? (
                        <div className="space-y-2 rounded-md border p-3">
                            <p className="flex items-center gap-2 text-sm">
                                <LoaderCircleIcon className="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden />
                                Checking every page on phone and desktop: pictures, links, the shopper journey, accessibility and the security scan.
                            </p>
                            <TimedProgress typicalSeconds={TYPICAL_CHECK_SECONDS} label="Checking before going live" className="overflow-hidden rounded-full" showTime />
                        </div>
                    ) : checkFailed ? (
                        <Button variant="outline" size="sm" onClick={() => runChecks(version, false)}>
                            Run the checks again
                        </Button>
                    ) : (
                        <CheckList checks={checks} empty="No checks apply." />
                    )}
                    {unforgivable.length > 0 && (
                        <p className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
                            {unforgivable.map(item => item.name).join(', ')} must pass before this version can go live. Fix it in a change request, merge, then publish the new version.
                        </p>
                    )}
                    {canOverride && (
                        <p className="rounded-md border border-amber-400/50 bg-amber-50 p-3 text-sm dark:bg-amber-950">
                            {stopping.map(item => item.name).join(', ')} didn't pass. You can still publish, and the activity log records what was published past.
                        </p>
                    )}
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    {canOverride && (
                        <Button variant="destructive" disabled={publish.running} onClick={() => startPublish(true)}>
                            {publish.running ? 'Publishing…' : `${copy.action} anyway`}
                        </Button>
                    )}
                    {!alreadyLive && !canOverride && (
                        <Button disabled={!canPublish || publish.running} onClick={() => startPublish(false)}>
                            {publish.running ? 'Publishing…' : copy.action}
                        </Button>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
