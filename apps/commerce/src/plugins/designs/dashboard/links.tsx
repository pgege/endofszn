import { useQuery } from '@tanstack/react-query';
import { graphql } from '@/gql';
import { api, Button, toast } from '@vendure/dashboard';
import { CopyIcon, ExternalLinkIcon } from 'lucide-react';
import { Tip } from './tip';

const storefrontAddressDocument = graphql(`
    query DesignsStorefrontAddress {
        storefrontAddress
    }
`);

/** The store's web address, where shoppers see the live design. */
export function useStorefrontAddress(): string | null {
    const { data } = useQuery({ queryKey: ['designs', 'storefront-address'], queryFn: () => api.query(storefrontAddressDocument), staleTime: 60_000 });
    return data?.storefrontAddress ?? null;
}

async function copy(url: string, what: string) {
    try {
        await navigator.clipboard.writeText(url);
        toast.success(`${what} copied`);
    } catch {
        toast.error(`Couldn't copy the link. It is ${url}`);
    }
}

/** Copies a link, such as a preview's: anyone with a preview link can see that version, without signing in. */
export function CopyLinkButton({ url, what }: { url: string | null | undefined; what: string }) {
    if (!url) return null;
    return (
        <Tip label={what === 'Preview link' ? 'Copy the preview link: anyone with it can see this version, without signing in' : `Copy the ${what.toLowerCase()}`}>
            <Button variant="ghost" size="icon-sm" aria-label={`Copy the ${what.toLowerCase()}`} onClick={() => void copy(url, what)}>
                <CopyIcon />
            </Button>
        </Tip>
    );
}

/** The store's address as a link that opens it, with a button to copy it. */
export function StoreAddress({ className }: { className?: string }) {
    const address = useStorefrontAddress();
    if (!address) return null;
    return (
        <span className={`inline-flex items-center gap-1 ${className ?? ''}`}>
            <a href={address} target="_blank" rel="noopener" className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline">
                {address.replace(/^https?:\/\//, '')}
                <ExternalLinkIcon className="size-3.5" />
            </a>
            <CopyLinkButton url={address} what="Store link" />
        </span>
    );
}
