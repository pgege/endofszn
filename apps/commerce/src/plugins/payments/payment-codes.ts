import { LanguageCode } from '@vendure/core';

export const STRIPE_CARD_HANDLER = 'stripe-card';
export const STRIPE_READY_CHECKER = 'stripe-account-ready';
export const STRIPE_WEBHOOK_ROUTE = '/api/commerce/payments/stripe';

export function cardPaymentMethod(storeCode: string) {
    return {
        code: `${storeCode}-card`,
        enabled: true,
        handler: { code: STRIPE_CARD_HANDLER, arguments: [] },
        checker: { code: STRIPE_READY_CHECKER, arguments: [] },
        translations: [{ languageCode: LanguageCode.en, name: 'Card', description: '' }],
    };
}
