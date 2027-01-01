import { Badge } from '@vendure/dashboard';
import { ChangedFiles } from './changed-files';
import { formatDate } from './common';
import { StoreAddress } from './links';
import type { Design, DesignVersion } from './operations';

/** The Version tab: what the version is, whether shoppers see it, and what it changed from the version before. */
export function VersionDetails({ design, version, liveHere, canEdit, onOpenFile }: { design: Design; version: DesignVersion; liveHere: number | null; canEdit: boolean; onOpenFile: (path: string) => void }) {
    const isLive = version.number === liveHere;
    const previous = design.versions.filter(item => item.number < version.number).sort((a, b) => b.number - a.number)[0];
    return (
        <div className="space-y-4">
            <div className="space-y-1">
                <div className="flex items-center gap-2">
                    <Badge variant={isLive ? 'success' : 'outline'}>{isLive ? 'Live' : 'Not live'}</Badge>
                    <span className="text-sm text-muted-foreground">Version {version.number}</span>
                </div>
                <h3 className="font-semibold">{version.title}</h3>
                <p className="text-xs text-muted-foreground">
                    By {version.author} · {formatDate(version.createdAt)}
                    {version.changeRequest ? ` · from draft ${version.changeRequest}` : ''}
                </p>
            </div>
            {isLive ? (
                <p className="text-sm">
                    Shoppers see this version at <StoreAddress />
                </p>
            ) : (
                <p className="text-sm text-muted-foreground">Shoppers don't see this version until it's published.</p>
            )}
            {previous && (
                <div className="space-y-2">
                    <h4 className="text-sm font-semibold">Changed since version {previous.number}</h4>
                    <ChangedFiles designId={design.id} from={`v${previous.number}`} to={`v${version.number}`} onOpen={canEdit ? onOpenFile : undefined} />
                </div>
            )}
        </div>
    );
}
