import { useQuery } from '@tanstack/react-query';
import { api } from '@vendure/dashboard';
import type { PageContext, StudioShare } from './assistant-chat';
import { pageEntityDocument } from './operations';

type PageKind = 'product' | 'productVariant' | 'order' | 'customer';

const PAGES: Array<{ pattern: RegExp; kind: PageKind; label: string }> = [
    { pattern: /\/products\/([^/]+)\/?$/, kind: 'product', label: 'Product' },
    { pattern: /\/product-variants\/([^/]+)\/?$/, kind: 'productVariant', label: 'Variant' },
    { pattern: /\/orders\/(?:draft\/)?([^/]+)\/?$/, kind: 'order', label: 'Order' },
    { pattern: /\/customers\/([^/]+)\/?$/, kind: 'customer', label: 'Customer' },
];

function matchPage(pathname: string | undefined) {
    for (const page of PAGES) {
        const id = pathname?.match(page.pattern)?.[1];
        if (id && id !== 'new') return { ...page, id };
    }
    return null;
}

export function usePageContext(pathname: string | undefined, enabled: boolean, studio: StudioShare | null = null): PageContext | null {
    const match = studio ? null : matchPage(pathname);
    const { data } = useQuery({
        queryKey: ['endofszn', 'assistantPage', match?.kind, match?.id],
        enabled: enabled && !!match,
        queryFn: () =>
            api.query(pageEntityDocument, {
                id: match!.id,
                product: match!.kind === 'product',
                variant: match!.kind === 'productVariant',
                order: match!.kind === 'order',
                customer: match!.kind === 'customer',
            }),
        staleTime: 60_000,
    });
    if (studio) return { kind: 'design', id: studio.design.id, name: studio.design.name, label: 'Design' };
    if (!match || !data) return null;
    const customer = data.customer ? `${data.customer.firstName} ${data.customer.lastName}`.trim() : undefined;
    const name = data.product?.name ?? data.productVariant?.name ?? (data.order ? `#${data.order.code}` : undefined) ?? customer;
    return name ? { kind: match.kind, id: match.id, name, label: match.label } : null;
}
