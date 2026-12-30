import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    api,
    Button,
    Checkbox,
    Input,
    Label,
    Page,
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
} from '@vendure/dashboard';
import { useEffect, useState } from 'react';
import { errorMessage } from '../../tenancy/dashboard/error-message';
import {
    createAlertDocument,
    deleteAlertDocument,
    keys,
    notificationSettingsDocument,
    setPreferenceDocument,
    setQuietHoursDocument,
    updateAlertDocument,
    type AlertRuleItem,
    type EventTypeItem,
    type PreferenceItem,
} from './operations';

type Frequency = 'INSTANT' | 'HOURLY' | 'DAILY';
type Channel = 'IN_APP' | 'EMAIL';
type Role = 'OWNER' | 'STAFF';

const FREQUENCIES: Array<{ value: Frequency; label: string }> = [
    { value: 'INSTANT', label: 'Right away' },
    { value: 'HOURLY', label: 'Hourly digest' },
    { value: 'DAILY', label: 'Daily digest (8:00 UTC)' },
];

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function FrequencySelect({ id, value, disabled, onChange }: { id: string; value: Frequency; disabled?: boolean; onChange: (value: Frequency) => void }) {
    return (
        <Select value={value} disabled={disabled} onValueChange={next => onChange(next as Frequency)}>
            <SelectTrigger id={id} className="w-48">
                <SelectValue>{FREQUENCIES.find(item => item.value === value)?.label}</SelectValue>
            </SelectTrigger>
            <SelectContent>
                {FREQUENCIES.map(item => (
                    <SelectItem key={item.value} value={item.value}>
                        {item.label}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}

function MyNotifications({ types, preferences, onSaved }: { types: EventTypeItem[]; preferences: PreferenceItem[]; onSaved: () => Promise<void> }) {
    const save = async (preference: PreferenceItem) => {
        try {
            await api.mutate(setPreferenceDocument, { input: { eventType: preference.eventType, inApp: preference.inApp, email: preference.email, frequency: preference.frequency as Frequency } });
            await onSaved();
        } catch (err) {
            toast.error(errorMessage(err, "Your choice couldn't be saved"));
        }
    };
    return (
        <div className="divide-y">
            {types.map(type => {
                const preference = preferences.find(item => item.eventType === type.type);
                if (!preference) return null;
                return (
                    <div key={type.type} className="flex flex-wrap items-center gap-x-8 gap-y-3 py-4">
                        <div className="min-w-56 flex-1">
                            <p className="text-sm font-medium">{type.label}</p>
                            <p className="text-sm text-muted-foreground">{type.description}</p>
                        </div>
                        <label className="flex items-center gap-2 text-sm">
                            <Switch checked={preference.inApp} onCheckedChange={checked => void save({ ...preference, inApp: checked })} aria-label={`${type.label}: in the dashboard`} />
                            In the dashboard
                        </label>
                        <label className="flex items-center gap-2 text-sm">
                            <Switch checked={preference.email} onCheckedChange={checked => void save({ ...preference, email: checked })} aria-label={`${type.label}: by email`} />
                            By email
                        </label>
                        <FrequencySelect id={`frequency-${type.type}`} value={preference.frequency as Frequency} disabled={!preference.email} onChange={frequency => void save({ ...preference, frequency })} />
                    </div>
                );
            })}
        </div>
    );
}

function QuietHoursForm({ value, onSaved }: { value: { start: string; end: string; timeZone: string } | null; onSaved: () => Promise<void> }) {
    const [enabled, setEnabled] = useState(Boolean(value));
    const [draft, setDraft] = useState(value ?? { start: '22:00', end: '07:00', timeZone: browserTimeZone() });
    useEffect(() => {
        setEnabled(Boolean(value));
        if (value) setDraft(value);
    }, [value]);
    const save = async () => {
        try {
            await api.mutate(setQuietHoursDocument, { input: enabled ? draft : null });
            await onSaved();
            toast.success(enabled ? 'Quiet hours saved' : 'Quiet hours removed');
        } catch (err) {
            toast.error(errorMessage(err, "Quiet hours couldn't be saved"));
        }
    };
    return (
        <div className="space-y-4">
            <label className="flex items-center gap-2 text-sm">
                <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Quiet hours" />
                Hold notification emails during quiet hours; they arrive when the hours end
            </label>
            <div className="flex flex-wrap items-end gap-4">
                <div className="space-y-1">
                    <Label htmlFor="quiet-start">From</Label>
                    <Input id="quiet-start" type="time" value={draft.start} disabled={!enabled} onChange={event => setDraft({ ...draft, start: event.target.value })} className="w-32" />
                </div>
                <div className="space-y-1">
                    <Label htmlFor="quiet-end">Until</Label>
                    <Input id="quiet-end" type="time" value={draft.end} disabled={!enabled} onChange={event => setDraft({ ...draft, end: event.target.value })} className="w-32" />
                </div>
                <div className="space-y-1">
                    <Label htmlFor="quiet-zone">Time zone</Label>
                    <Input id="quiet-zone" value={draft.timeZone} disabled={!enabled} onChange={event => setDraft({ ...draft, timeZone: event.target.value })} className="w-56" />
                </div>
                <Button onClick={() => void save()}>Save quiet hours</Button>
            </div>
        </div>
    );
}

interface AlertDraft {
    id: string | null;
    builtIn: boolean;
    name: string;
    eventType: string;
    roles: Role[];
    addresses: string;
    people: string[];
    channels: Channel[];
    frequency: Frequency;
    enabled: boolean;
}

const emptyDraft = (types: EventTypeItem[]): AlertDraft => ({ id: null, builtIn: false, name: '', eventType: types[0]?.type ?? '', roles: ['OWNER'], addresses: '', people: [], channels: ['IN_APP'], frequency: 'INSTANT', enabled: true });

const draftOf = (rule: AlertRuleItem): AlertDraft => ({
    id: rule.id,
    builtIn: rule.builtIn,
    name: rule.name,
    eventType: rule.eventType,
    roles: rule.recipients.roles as Role[],
    addresses: rule.recipients.addresses.join(', '),
    people: rule.recipients.people,
    channels: rule.channels as Channel[],
    frequency: rule.frequency as Frequency,
    enabled: rule.enabled,
});

function recipientsText(rule: AlertRuleItem): string {
    const parts = [...rule.recipients.roles.map(role => (role === 'OWNER' ? 'Owners' : 'Staff')), ...rule.recipients.addresses];
    if (rule.recipients.people.length) parts.push(`${rule.recipients.people.length} ${rule.recipients.people.length === 1 ? 'person' : 'people'}`);
    return parts.join(', ') || 'The person it concerns';
}

function AlertForm({ draft, types, onCancel, onSaved }: { draft: AlertDraft; types: EventTypeItem[]; onCancel: () => void; onSaved: () => Promise<void> }) {
    const [value, setValue] = useState(draft);
    const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter(entry => entry !== item) : [...list, item]);
    const save = async () => {
        const input = {
            name: value.name,
            eventType: value.eventType,
            recipients: { roles: value.roles, people: value.people, addresses: value.addresses.split(',').map(item => item.trim()).filter(Boolean) },
            channels: value.channels,
            frequency: value.frequency,
            enabled: value.enabled,
        };
        try {
            if (value.id) await api.mutate(updateAlertDocument, { id: value.id, input });
            else await api.mutate(createAlertDocument, { input });
            await onSaved();
            toast.success(value.id ? 'Alert saved' : 'Alert added');
        } catch (err) {
            toast.error(errorMessage(err, "The alert couldn't be saved"));
        }
    };
    return (
        <div className="space-y-4 rounded-md border p-4">
            <div className="flex flex-wrap gap-4">
                <div className="min-w-64 flex-1 space-y-1">
                    <Label htmlFor="alert-name">Name</Label>
                    <Input id="alert-name" value={value.name} disabled={value.builtIn} placeholder="Big orders to the owners" onChange={event => setValue({ ...value, name: event.target.value })} />
                </div>
                <div className="space-y-1">
                    <Label htmlFor="alert-event">When</Label>
                    <Select value={value.eventType} disabled={value.builtIn} onValueChange={eventType => setValue({ ...value, eventType: String(eventType) })}>
                        <SelectTrigger id="alert-event" className="w-64">
                            <SelectValue>{types.find(type => type.type === value.eventType)?.label}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                            {types.map(type => (
                                <SelectItem key={type.type} value={type.type}>
                                    {type.label}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
            </div>
            <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Tell</legend>
                <div className="flex flex-wrap gap-6">
                    {(['OWNER', 'STAFF'] as Role[]).map(role => (
                        <label key={role} className="flex items-center gap-2 text-sm">
                            <Checkbox checked={value.roles.includes(role)} onCheckedChange={() => setValue({ ...value, roles: toggle(value.roles, role) })} />
                            {role === 'OWNER' ? 'Owners' : 'Staff'}
                        </label>
                    ))}
                </div>
                <div className="space-y-1">
                    <Label htmlFor="alert-addresses">And these email addresses</Label>
                    <Input id="alert-addresses" value={value.addresses} placeholder="support@yourbrand.com" onChange={event => setValue({ ...value, addresses: event.target.value })} />
                    <p className="text-xs text-muted-foreground">Separate addresses with commas. Addresses outside the team only get email.</p>
                </div>
            </fieldset>
            <fieldset className="flex flex-wrap items-center gap-6">
                <legend className="mb-2 text-sm font-medium">How</legend>
                {(['IN_APP', 'EMAIL'] as Channel[]).map(channel => (
                    <label key={channel} className="flex items-center gap-2 text-sm">
                        <Checkbox checked={value.channels.includes(channel)} onCheckedChange={() => setValue({ ...value, channels: toggle(value.channels, channel) })} />
                        {channel === 'IN_APP' ? 'In the dashboard' : 'By email'}
                    </label>
                ))}
                <FrequencySelect id="alert-frequency" value={value.frequency} disabled={!value.channels.includes('EMAIL')} onChange={frequency => setValue({ ...value, frequency })} />
            </fieldset>
            <div className="flex gap-2">
                <Button onClick={() => void save()}>{value.id ? 'Save alert' : 'Add alert'}</Button>
                <Button variant="ghost" onClick={onCancel}>
                    Cancel
                </Button>
            </div>
        </div>
    );
}

function StoreAlerts({ rules, types, onSaved }: { rules: AlertRuleItem[]; types: EventTypeItem[]; onSaved: () => Promise<void> }) {
    const [editing, setEditing] = useState<AlertDraft | null>(null);
    const label = (eventType: string) => types.find(type => type.type === eventType)?.label ?? eventType;
    const setEnabled = async (rule: AlertRuleItem, enabled: boolean) => {
        const draft = draftOf(rule);
        try {
            await api.mutate(updateAlertDocument, { id: rule.id, input: { name: draft.name, eventType: draft.eventType, recipients: { roles: draft.roles, people: draft.people, addresses: rule.recipients.addresses }, channels: draft.channels, frequency: draft.frequency, enabled } });
            await onSaved();
        } catch (err) {
            toast.error(errorMessage(err, "The alert couldn't be changed"));
        }
    };
    const remove = async (rule: AlertRuleItem) => {
        try {
            await api.mutate(deleteAlertDocument, { id: rule.id });
            await onSaved();
            toast.success('Alert deleted');
        } catch (err) {
            toast.error(errorMessage(err, "The alert couldn't be deleted"));
        }
    };
    return (
        <div className="space-y-4">
            <ul className="divide-y">
                {rules.map(rule => (
                    <li key={rule.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
                        <div className="min-w-56 flex-1">
                            <p className="text-sm font-medium">
                                {rule.name}
                                {rule.builtIn && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">Built in</span>}
                            </p>
                            <p className="text-sm text-muted-foreground">
                                {label(rule.eventType)} · {recipientsText(rule)} · {rule.channels.map(channel => (channel === 'IN_APP' ? 'dashboard' : 'email')).join(' and ')}
                            </p>
                        </div>
                        <Switch checked={rule.enabled} onCheckedChange={checked => void setEnabled(rule, checked)} aria-label={`${rule.name}: on`} />
                        {rule.recipients.roles.length + rule.recipients.addresses.length + rule.recipients.people.length > 0 && (
                            <Button variant="ghost" size="sm" onClick={() => setEditing(draftOf(rule))}>
                                Edit
                            </Button>
                        )}
                        {!rule.builtIn && (
                            <Button variant="ghost" size="sm" onClick={() => void remove(rule)}>
                                Delete
                            </Button>
                        )}
                    </li>
                ))}
            </ul>
            {editing ? (
                <AlertForm
                    key={editing.id ?? 'new'}
                    draft={editing}
                    types={types}
                    onCancel={() => setEditing(null)}
                    onSaved={async () => {
                        setEditing(null);
                        await onSaved();
                    }}
                />
            ) : (
                <Button variant="outline" onClick={() => setEditing(emptyDraft(types))}>
                    Add an alert
                </Button>
            )}
        </div>
    );
}

/** Settings > Notifications: how the signed-in person hears about things, their quiet hours, and the store's alerts. */
export function NotificationSettingsPage() {
    const { activeChannel } = useChannel();
    const queryClient = useQueryClient();
    const queryKey = keys.settings(activeChannel?.id);
    const { data, error } = useQuery({ queryKey, queryFn: () => api.query(notificationSettingsDocument) });
    const refresh = () => queryClient.invalidateQueries({ queryKey });

    return (
        <Page pageId="endofszn-notification-settings">
            <PageTitle>Notifications</PageTitle>
            <PageLayout>
                {error ? (
                    <PageBlock column="main" blockId="notifications-unavailable">
                        <p className="text-sm text-muted-foreground">{errorMessage(error, 'Notification settings are unavailable right now.')}</p>
                    </PageBlock>
                ) : (
                    <>
                        <PageBlock column="main" blockId="my-notifications" title="Your notifications" description="How you hear about things in this store. Only you see these.">
                            {data && <MyNotifications types={data.notificationEventTypes} preferences={data.notificationSettings.preferences} onSaved={refresh} />}
                        </PageBlock>
                        <PageBlock column="main" blockId="quiet-hours" title="Quiet hours">
                            {data && <QuietHoursForm value={data.notificationSettings.quietHours ?? null} onSaved={refresh} />}
                        </PageBlock>
                        <PageBlock column="main" blockId="store-alerts" title="Store alerts" description="Who in the team hears about what. Changes apply to everyone in the store.">
                            {data && <StoreAlerts rules={data.alertRules} types={data.notificationEventTypes} onSaved={refresh} />}
                        </PageBlock>
                    </>
                )}
            </PageLayout>
        </Page>
    );
}
