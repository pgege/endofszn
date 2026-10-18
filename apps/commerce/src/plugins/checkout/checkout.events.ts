import { Channel, ID, RequestContext, VendureEvent } from '@vendure/core';

export type StorefrontSettingsArea = 'checkout' | 'cart' | 'brand';

export const STOREFRONT_SETTING_LABELS: Record<string, string> = {
    phone: 'phone field',
    company: 'company field',
    marketingOptIn: 'marketing email box',
    marketingOptInLabel: 'marketing box label',
    wallets: 'Apple Pay, Google Pay and Link',
    paymentLayout: 'payment form layout',
    discountCode: 'discount code field',
    orderNotes: 'order notes',
    refundPolicyUrl: 'refund policy link',
    privacyPolicyUrl: 'privacy policy link',
    termsUrl: 'terms link',
    shippingPolicyUrl: 'shipping policy link',
    supportEmail: 'support email',
    supportPhone: 'support phone',
    thankYouMessage: 'thank-you message',
    mode: 'what the cart button opens',
    onAdd: 'what happens on add',
    freeShippingThresholds: 'free-shipping threshold',
    addOnSource: 'add-ons source',
    addOnCollectionId: 'add-ons collection',
    addOnProductIds: 'add-on products',
    addOnMax: 'number of add-ons',
    addOnLabel: 'add-ons heading',
    trustLine: 'trust line',
    emptyCartLinks: 'empty cart links',
    primary: 'primary colour',
    accent: 'accent colour',
    headingFont: 'heading font',
    bodyFont: 'body font',
    radius: 'corner radius',
    logoId: 'logo',
};

export class StorefrontSettingsEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public store: Channel,
        public area: StorefrontSettingsArea,
        public changes: Record<string, { before: unknown; after: unknown }>,
        public actorUserId: ID | undefined,
    ) {
        super();
    }
}
