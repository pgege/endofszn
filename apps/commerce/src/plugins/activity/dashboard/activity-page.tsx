import { graphql } from '@/gql';
import { useQuery } from '@tanstack/react-query';
import {
    api,
    Badge,
    Button,
    Page,
    PageBlock,
    PageLayout,
    PageTitle,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
    useChannel,
} from '@vendure/dashboard';
import { useState } from 'react';

const storeActivityDocument = graphql(`
    query EndofsznStoreActivity($options: StoreActivityListOptions) {
        storeActivity(options: $options) {
            totalItems
            items {
                id
                createdAt
                source
                who
                summary
                changes
                recipes
            }
        }
    }
`);

const PAGE = 25;
const SOURCES = [
    { value: 'all', label: 'Everyone' },
    { value: 'dashboard', label: 'People in the dashboard' },
    { value: 'assistant', label: 'The assistant' },
    { value: 'system', label: 'EndofSzn' },
];

function changeLine(changes: unknown): string {
    if (!changes || typeof changes !== 'object') return '';
    return Object.entries(changes as Record<string, { before: unknown; after: unknown }>)
        .map(([field, change]) => `${field}: ${String(change?.before ?? '—')} → ${String(change?.after ?? '—')}`)
        .join('; ');
}

export function ActivityPage() {
    const { activeChannel } = useChannel();
    const [source, setSource] = useState('all');
    const [pages, setPages] = useState(1);
    const options = { take: PAGE * pages, ...(source === 'all' ? {} : { source }) };
    const { data, error, isFetching } = useQuery({
        queryKey: ['endofszn', 'storeActivity', activeChannel?.id, source, pages],
        queryFn: () => api.query(storeActivityDocument, { options }),
    });

    if (error) {
        return (
            <Page pageId="endofszn-activity">
                <PageTitle>Activity</PageTitle>
                <PageLayout>
                    <PageBlock column="main" blockId="activity-unavailable">
                        <p className="text-sm text-muted-foreground">
                            Only the store's owners can see its activity. Select one of your stores to continue.
                        </p>
                    </PageBlock>
                </PageLayout>
            </Page>
        );
    }
    const activity = data?.storeActivity;

    return (
        <Page pageId="endofszn-activity">
            <PageTitle>Activity</PageTitle>
            <PageLayout>
                <PageBlock column="main" blockId="activity-list">
                    <div className="mb-4 flex items-center gap-3">
                        <Select
                            value={source}
                            onValueChange={value => {
                                setSource(value);
                                setPages(1);
                            }}
                        >
                            <SelectTrigger className="w-64" aria-label="Show changes by">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {SOURCES.map(item => (
                                    <SelectItem key={item.value} value={item.value}>
                                        {item.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <p className="text-sm text-muted-foreground">
                            Every change in this store, kept for a year. Entries can't be edited or deleted.
                        </p>
                    </div>
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead className="w-44">When</TableHead>
                                <TableHead className="w-72">Who</TableHead>
                                <TableHead>What</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {(activity?.items ?? []).map(entry => (
                                <TableRow key={entry.id}>
                                    <TableCell className="whitespace-nowrap text-sm">{new Date(entry.createdAt).toLocaleString()}</TableCell>
                                    <TableCell className="whitespace-normal text-sm">
                                        {entry.source === 'assistant' && (
                                            <Badge variant="outline" className="mr-2">
                                                Assistant
                                            </Badge>
                                        )}
                                        {entry.who}
                                    </TableCell>
                                    <TableCell className="whitespace-normal text-sm">
                                        <div>{entry.summary}</div>
                                        {changeLine(entry.changes) && <div className="text-muted-foreground">{changeLine(entry.changes)}</div>}
                                        {entry.recipes.length > 0 && (
                                            <div className="text-muted-foreground">Followed: {entry.recipes.join(', ')}</div>
                                        )}
                                    </TableCell>
                                </TableRow>
                            ))}
                            {activity && activity.items.length === 0 && (
                                <TableRow>
                                    <TableCell colSpan={3} className="text-sm text-muted-foreground">
                                        Nothing yet.
                                    </TableCell>
                                </TableRow>
                            )}
                        </TableBody>
                    </Table>
                    {activity && activity.items.length < activity.totalItems && (
                        <Button variant="outline" className="mt-4" disabled={isFetching} onClick={() => setPages(pages + 1)}>
                            Show more
                        </Button>
                    )}
                </PageBlock>
            </PageLayout>
        </Page>
    );
}
