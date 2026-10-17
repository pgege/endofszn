import type { DesignDocument } from '@endofszn/storefront-design';
import { useQuery } from '@tanstack/react-query';
import { api } from '@vendure/dashboard';
import { describeSelection, selectionOf } from '../../design/dashboard/selection';
import type { PageContext } from './assistant-chat';
import { designDraftDocument, pageEntityDocument } from './operations';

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

export function usePageContext(pathname: string | undefined, enabled: boolean): PageContext | null {
    const match = matchPage(pathname);
    const selection = selectionOf(pathname);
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
    const design = useQuery({
        queryKey: ['endofszn', 'assistantDesign'],
        enabled: enabled && !!selection,
        queryFn: () => api.query(designDraftDocument),
        staleTime: 10_000,
    });
    if (selection) {
        const name = describeSelection(design.data?.storeDesign.document as DesignDocument | undefined, selection.area, selection.sectionId);
        return name ? { kind: 'designSection', id: `${selection.area}/${selection.sectionId}`, name, label: 'Section' } : null;
    }
    if (!match || !data) return null;
    const customer = data.customer ? `${data.customer.firstName} ${data.customer.lastName}`.trim() : undefined;
    const name = data.product?.name ?? data.productVariant?.name ?? (data.order ? `#${data.order.code}` : undefined) ?? customer;
    return name ? { kind: match.kind, id: match.id, name, label: match.label } : null;
}
