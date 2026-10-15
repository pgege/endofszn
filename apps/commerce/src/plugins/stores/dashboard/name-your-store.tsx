import { graphql } from '@/gql';
import { api, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label, useAuth } from '@vendure/dashboard';
import { FormEvent, ReactNode, useEffect, useState } from 'react';
import { selectChannel } from '../../tenancy/dashboard/accounts';

const createStoreDocument = graphql(`
    mutation EndofsznCreateStore($input: CreateStoreInput!) {
        createStore(input: $input) {
            id
            code
            token
            name
        }
    }
`);

export const NEW_STORE_PATH = '/dashboard/stores/new';
const DEFAULT_CHANNEL_CODE = '__default_channel__';

type AuthChannels = ReturnType<typeof useAuth>['channels'];

export function hasStore(channels: AuthChannels): boolean {
    return (channels ?? []).some(channel => channel.code !== DEFAULT_CHANNEL_CODE);
}

export function isPlatformAdmin(channels: AuthChannels): boolean {
    return (channels ?? []).some(channel => channel.permissions.includes('SuperAdmin'));
}

export function StoreGate({ children }: { children: ReactNode }) {
    const { status, channels } = useAuth();
    useEffect(() => {
        if (status !== 'authenticated' || !channels) return;
        if (hasStore(channels) || isPlatformAdmin(channels)) return;
        if (!window.location.pathname.startsWith(NEW_STORE_PATH)) {
            window.location.replace(NEW_STORE_PATH);
        }
    }, [status, channels]);
    return <>{children}</>;
}

export function NameYourStore() {
    const { status, channels } = useAuth();
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const first = status === 'authenticated' && !hasStore(channels);

    useEffect(() => {
        if (status === 'unauthenticated') {
            window.location.replace(`/dashboard/signin?redirect=${encodeURIComponent('/stores/new')}`);
        }
    }, [status]);

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        setBusy(true);
        setError(undefined);
        try {
            const { createStore } = await api.mutate(createStoreDocument, {
                input: { name: name.trim(), locale: navigator.language },
            });
            selectChannel(createStore);
            window.location.replace('/dashboard/');
        } catch (err) {
            setError((err as Error).message || 'The store could not be created. Please try again.');
            setBusy(false);
        }
    };

    return (
        <div className="flex min-h-svh flex-col items-center justify-center p-6 md:p-10 bg-sidebar">
            <Card className="w-full max-w-sm">
                <CardHeader className="text-center">
                    <CardTitle>{first ? 'Name your store' : 'Add a store'}</CardTitle>
                    <CardDescription>This is the name shoppers see on your storefront.</CardDescription>
                </CardHeader>
                <CardContent>
                    <form onSubmit={submit} className="flex flex-col gap-4">
                        <div className="flex flex-col gap-2">
                            <Label htmlFor="store-name">Store name</Label>
                            <Input
                                id="store-name"
                                value={name}
                                maxLength={60}
                                autoFocus
                                required
                                onChange={event => setName(event.target.value)}
                            />
                        </div>
                        {error && <p className="text-sm text-destructive">{error}</p>}
                        <Button type="submit" disabled={busy || !name.trim()}>
                            Create store
                        </Button>
                        {!first && status === 'authenticated' && (
                            <Button type="button" variant="ghost" onClick={() => window.location.replace('/dashboard/')}>
                                Cancel
                            </Button>
                        )}
                    </form>
                </CardContent>
            </Card>
        </div>
    );
}
