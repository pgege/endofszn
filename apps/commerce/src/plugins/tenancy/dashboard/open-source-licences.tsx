import { useQuery } from '@tanstack/react-query';
import {
    Page,
    PageBlock,
    PageLayout,
    PageTitle,
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@vendure/dashboard';
import { ReactNode } from 'react';

interface OpenSourcePackage {
    name: string;
    version: string | null;
    license: string | null;
    url: string | null;
}

const BASE = '/dashboard/';
const GPL = 'https://www.gnu.org/licenses/gpl-3.0.html';
const VENDURE_SOURCE = 'https://github.com/vendurehq/vendure';

function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
    return (
        <a href={href} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">
            {children}
        </a>
    );
}

export function OpenSourceLicencesPage() {
    const { data: packages, isError } = useQuery({
        queryKey: ['endofszn', 'openSourceLicences'],
        queryFn: async () => {
            const res = await fetch(`${BASE}open-source-licences.json`);
            if (!res.ok) throw new Error(`The licence list could not be loaded (${res.status})`);
            return (await res.json()) as OpenSourcePackage[];
        },
        staleTime: Infinity,
    });
    const version = packages?.find(item => item.name === '@vendure/dashboard')?.version;

    return (
        <Page pageId="endofszn-open-source-licences">
            <PageTitle>Open-source licences</PageTitle>
            <PageLayout>
                <PageBlock column="main" blockId="open-source-notice">
                    <div className="space-y-3 text-sm">
                        <p>EndofSzn is built with open-source software. These are the packages in this dashboard and the licences we use them under.</p>
                        <div className="space-y-2 rounded-lg border p-4">
                            <p className="font-medium">Vendure{version ? ` ${version}` : ''}</p>
                            <p className="text-muted-foreground">
                                Copyright Vendure GmbH. Licensed under the GNU General Public License v3.0 or later, and provided without any warranty.
                            </p>
                            <p className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
                                <ExternalLink href={GPL}>Read the licence</ExternalLink>
                                <ExternalLink href={version ? `${VENDURE_SOURCE}/tree/v${version}` : VENDURE_SOURCE}>Source code</ExternalLink>
                                <ExternalLink href={`${BASE}open-source/vendure-dashboard-changes.patch`}>Our changes to the Vendure dashboard</ExternalLink>
                            </p>
                        </div>
                    </div>
                </PageBlock>
                <PageBlock column="main" blockId="open-source-packages">
                    {isError ? (
                        <p className="text-sm text-muted-foreground">The package list could not be loaded. Reload the page to try again.</p>
                    ) : (
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Package</TableHead>
                                    <TableHead className="w-28">Version</TableHead>
                                    <TableHead className="w-56">Licence</TableHead>
                                    <TableHead className="w-28">Source</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {(packages ?? []).map(item => (
                                    <TableRow key={`${item.name}@${item.version}`}>
                                        <TableCell className="text-sm">{item.name}</TableCell>
                                        <TableCell className="text-sm text-muted-foreground">{item.version}</TableCell>
                                        <TableCell className="text-sm">{item.license ?? 'See the source'}</TableCell>
                                        <TableCell className="text-sm">{item.url ? <ExternalLink href={item.url}>View</ExternalLink> : '—'}</TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    )}
                </PageBlock>
            </PageLayout>
        </Page>
    );
}
