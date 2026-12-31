import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Button, Input, Label, Page, PageBlock, PageLayout, PageTitle, toast } from '@vendure/dashboard';
import { useEffect, useState } from 'react';
import { errorMessage } from '../../tenancy/dashboard/error-message';
import { platformSettingsDocument, updatePlatformSettingsDocument } from './operations';

const queryKey = ['endofszn', 'platform-messaging'];

/** Settings > Platform email (platform admins): EndofSzn's postal address for the footer of platform emails. */
export function PlatformMessagingPage() {
    const queryClient = useQueryClient();
    const { data, error } = useQuery({ queryKey, queryFn: () => api.query(platformSettingsDocument) });
    const [address, setAddress] = useState('');
    useEffect(() => setAddress(data?.platformMessagingSettings.businessAddress ?? ''), [data]);

    const save = async () => {
        try {
            await api.mutate(updatePlatformSettingsDocument, { input: { businessAddress: address.trim() || null } });
            await queryClient.invalidateQueries({ queryKey });
            toast.success('Saved');
        } catch (err) {
            toast.error(errorMessage(err, "The address couldn't be saved"));
        }
    };

    return (
        <Page pageId="endofszn-platform-messaging">
            <PageTitle>Platform email</PageTitle>
            <PageLayout>
                <PageBlock column="main" blockId="platform-address" title="Business address" description="Shown in the footer of emails EndofSzn sends itself, such as sign-in codes and team invitations.">
                    {error ? (
                        <p className="text-sm text-muted-foreground">{errorMessage(error, 'Platform settings are unavailable right now.')}</p>
                    ) : (
                        <div className="flex flex-wrap items-end gap-4">
                            <div className="min-w-80 flex-1 space-y-1">
                                <Label htmlFor="platform-address">Postal address</Label>
                                <Input id="platform-address" value={address} placeholder="Street, city, region, postcode, country" onChange={event => setAddress(event.target.value)} />
                            </div>
                            <Button onClick={() => void save()}>Save</Button>
                        </div>
                    )}
                </PageBlock>
            </PageLayout>
        </Page>
    );
}
