import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Button, Input, Label, Page, PageBlock, PageLayout, PageTitle, toast, useChannel } from '@vendure/dashboard';
import { useEffect, useState } from 'react';
import { errorMessage } from '../../tenancy/dashboard/error-message';
import { emailSendingDocument, keys, updateSenderDocument } from './operations';

const STATUS_TEXT: Record<string, string> = {
    QUEUED: 'Waiting to send',
    SENT: 'Sent',
    DELIVERED: 'Delivered',
    DEFERRED: 'Retrying',
    BOUNCED: 'Bounced',
    COMPLAINED: 'Reported as spam',
    SUPPRESSED: 'Not sent',
    FAILED: 'Failed',
};

const DOMAIN_STATUS: Record<string, string> = { PENDING: 'Being set up', VERIFIED: 'Ready', FAILED: 'Needs attention' };

const date = (value: string | null | undefined) => (value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

/**
 * Settings > Email sending: who the store's emails come from and where replies go, its sending domains, and every
 * email it sent with what happened to it (delivered, bounced, opened…).
 */
export function EmailSendingPage() {
    const { activeChannel } = useChannel();
    const queryClient = useQueryClient();
    const queryKey = keys.sending(activeChannel?.id);
    const { data, error } = useQuery({ queryKey, queryFn: () => api.query(emailSendingDocument, { options: { take: 50 } }) });
    const [fromName, setFromName] = useState('');
    const [replyTo, setReplyTo] = useState('');
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!data) return;
        setFromName(data.emailSending.sender.fromName);
        setReplyTo(data.emailSending.sender.replyTo ?? '');
    }, [data]);

    const save = async () => {
        setSaving(true);
        try {
            await api.mutate(updateSenderDocument, { input: { fromName, replyTo: replyTo.trim() || null } });
            await queryClient.invalidateQueries({ queryKey });
            toast.success('Sender saved');
        } catch (err) {
            toast.error(errorMessage(err, "The sender couldn't be saved"));
        } finally {
            setSaving(false);
        }
    };

    if (error) {
        return (
            <Page pageId="endofszn-email-sending">
                <PageTitle>Email sending</PageTitle>
                <PageLayout>
                    <PageBlock column="main" blockId="email-sending-unavailable">
                        <p className="text-sm text-muted-foreground">{errorMessage(error, 'Email sending settings are unavailable right now.')}</p>
                    </PageBlock>
                </PageLayout>
            </Page>
        );
    }

    const sending = data?.emailSending;
    return (
        <Page pageId="endofszn-email-sending">
            <PageTitle>Email sending</PageTitle>
            <PageLayout>
                <PageBlock column="main" blockId="sender" title="Sender" description="How the store's emails appear in inboxes, such as order confirmations.">
                    {sending && (
                        <div className="space-y-4">
                            <div className="rounded-md border bg-muted/40 p-3 text-sm">
                                <p className="font-medium">{fromName || sending.sender.fromName}</p>
                                <p className="text-muted-foreground">{sending.sender.fromAddress}</p>
                            </div>
                            <div className="flex flex-wrap items-end gap-4">
                                <div className="min-w-64 flex-1 space-y-1">
                                    <Label htmlFor="sender-name">Sender name</Label>
                                    <Input id="sender-name" value={fromName} onChange={event => setFromName(event.target.value)} />
                                </div>
                                <div className="min-w-64 flex-1 space-y-1">
                                    <Label htmlFor="sender-reply-to">Replies go to</Label>
                                    <Input id="sender-reply-to" type="email" value={replyTo} placeholder="orders@yourbrand.com" onChange={event => setReplyTo(event.target.value)} />
                                </div>
                                <Button onClick={() => void save()} disabled={saving}>
                                    {saving ? 'Saving…' : 'Save sender'}
                                </Button>
                            </div>
                        </div>
                    )}
                </PageBlock>
                <PageBlock column="side" blockId="domains" title="Sending domain">
                    {sending && (
                        <ul className="space-y-3 text-sm">
                            {sending.domains.map(domain => (
                                <li key={domain.id}>
                                    <p className="break-all font-medium">{domain.name}</p>
                                    <p className="text-muted-foreground">
                                        {DOMAIN_STATUS[domain.status] ?? domain.status}
                                        {domain.kind === 'PLATFORM' ? ' · set up by EndofSzn' : ''}
                                    </p>
                                </li>
                            ))}
                            {!sending.domains.length && <li className="text-muted-foreground">Your store's sending domain is being set up.</li>}
                        </ul>
                    )}
                </PageBlock>
                <PageBlock column="main" blockId="sent" title="Sent emails" description="The latest emails the store sent and what happened to each.">
                    {data && (
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead className="text-left text-xs uppercase text-muted-foreground">
                                    <tr>
                                        <th className="py-2 pr-4 font-medium">To</th>
                                        <th className="py-2 pr-4 font-medium">Subject</th>
                                        <th className="py-2 pr-4 font-medium">Status</th>
                                        <th className="py-2 font-medium">Sent</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y">
                                    {data.emailDeliveries.items.map(delivery => (
                                        <tr key={delivery.id}>
                                            <td className="py-2 pr-4">{delivery.recipient}</td>
                                            <td className="py-2 pr-4">{delivery.subject || '—'}</td>
                                            <td className="py-2 pr-4">
                                                {STATUS_TEXT[delivery.status] ?? delivery.status}
                                                {delivery.openedAt ? ' · opened' : ''}
                                                {delivery.error && <span className="block text-xs text-muted-foreground">{delivery.error}</span>}
                                            </td>
                                            <td className="whitespace-nowrap py-2">{date(delivery.sentAt ?? delivery.createdAt)}</td>
                                        </tr>
                                    ))}
                                    {!data.emailDeliveries.items.length && (
                                        <tr>
                                            <td colSpan={4} className="py-4 text-muted-foreground">
                                                No emails yet. Order confirmations and other store emails will show here.
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    )}
                </PageBlock>
            </PageLayout>
        </Page>
    );
}
