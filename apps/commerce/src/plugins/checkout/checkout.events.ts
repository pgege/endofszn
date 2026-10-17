import { Channel, ID, RequestContext, VendureEvent } from '@vendure/core';

export type StorefrontSettingsArea = 'checkout' | 'cart';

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
