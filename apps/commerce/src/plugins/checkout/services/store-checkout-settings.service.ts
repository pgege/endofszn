import { Injectable } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { Channel, EventBus, ID, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';
import { StorefrontSettingsEvent } from '../checkout.events';
import { CheckoutFieldMode, DiscountCodeField, PaymentFormLayout, StoreCheckoutSettings } from '../entities/store-checkout-settings.entity';
import { changesBetween, oneOf, optionalEmail, optionalPhone, optionalText, optionalUrl, requiredText } from './settings-input';

const FIELD_MODES: CheckoutFieldMode[] = ['HIDDEN', 'OPTIONAL', 'REQUIRED'];
const DISCOUNT_FIELDS: DiscountCodeField[] = ['OPEN', 'COLLAPSED', 'HIDDEN'];
const LAYOUTS: PaymentFormLayout[] = ['TABS', 'ACCORDION'];

export const CHECKOUT_SETTING_FIELDS = [
    'phone',
    'company',
    'marketingOptIn',
    'marketingOptInLabel',
    'wallets',
    'paymentLayout',
    'discountCode',
    'orderNotes',
    'refundPolicyUrl',
    'privacyPolicyUrl',
    'termsUrl',
    'shippingPolicyUrl',
    'supportEmail',
    'supportPhone',
    'thankYouMessage',
] as const;

export type CheckoutSettingsView = Pick<StoreCheckoutSettings, (typeof CHECKOUT_SETTING_FIELDS)[number]>;
export type UpdateCheckoutSettingsInput = Partial<{ [K in keyof CheckoutSettingsView]: CheckoutSettingsView[K] | null }>;

const DEFAULTS: CheckoutSettingsView = {
    phone: 'OPTIONAL',
    company: 'HIDDEN',
    marketingOptIn: true,
    marketingOptInLabel: 'Email me news and offers',
    wallets: true,
    paymentLayout: 'TABS',
    discountCode: 'COLLAPSED',
    orderNotes: false,
    refundPolicyUrl: null,
    privacyPolicyUrl: null,
    termsUrl: null,
    shippingPolicyUrl: null,
    supportEmail: null,
    supportPhone: null,
    thankYouMessage: null,
};

function viewOf(settings: CheckoutSettingsView): CheckoutSettingsView {
    return Object.fromEntries(CHECKOUT_SETTING_FIELDS.map(field => [field, settings[field]])) as CheckoutSettingsView;
}

export function storeChannelOf(ctx: RequestContext): Channel {
    if (ctx.channel.code === DEFAULT_CHANNEL_CODE) {
        throw new UserInputError('Select a store first');
    }
    return ctx.channel;
}

@Injectable()
export class StoreCheckoutSettingsService {
    constructor(
        private connection: TransactionalConnection,
        private eventBus: EventBus,
    ) {}

    async forStore(ctx: RequestContext, channelId: ID = ctx.channelId): Promise<CheckoutSettingsView> {
        const stored = await this.connection.getRepository(ctx, StoreCheckoutSettings).findOne({ where: { channelId } });
        return viewOf(stored ?? DEFAULTS);
    }

    async update(ctx: RequestContext, input: UpdateCheckoutSettingsInput): Promise<CheckoutSettingsView> {
        const channel = storeChannelOf(ctx);
        const patch: UpdateCheckoutSettingsInput = {
            phone: oneOf(input.phone, FIELD_MODES, 'The phone field'),
            company: oneOf(input.company, FIELD_MODES, 'The company field'),
            marketingOptIn: input.marketingOptIn ?? undefined,
            marketingOptInLabel: requiredText(input.marketingOptInLabel, 'The marketing box label', 120),
            wallets: input.wallets ?? undefined,
            paymentLayout: oneOf(input.paymentLayout, LAYOUTS, 'The payment layout'),
            discountCode: oneOf(input.discountCode, DISCOUNT_FIELDS, 'The discount code field'),
            orderNotes: input.orderNotes ?? undefined,
            refundPolicyUrl: optionalUrl(input.refundPolicyUrl, 'The refund policy link'),
            privacyPolicyUrl: optionalUrl(input.privacyPolicyUrl, 'The privacy policy link'),
            termsUrl: optionalUrl(input.termsUrl, 'The terms link'),
            shippingPolicyUrl: optionalUrl(input.shippingPolicyUrl, 'The shipping policy link'),
            supportEmail: optionalEmail(input.supportEmail, 'The support email'),
            supportPhone: optionalPhone(input.supportPhone, 'The support phone'),
            thankYouMessage: optionalText(input.thankYouMessage, 'The thank-you message', 500),
        };
        const repository = this.connection.getRepository(ctx, StoreCheckoutSettings);
        await repository.createQueryBuilder().insert().values({ channelId: channel.id, ...DEFAULTS }).orIgnore().execute();
        const stored = await repository
            .createQueryBuilder('settings')
            .setLock('pessimistic_write')
            .where('settings.channelId = :channelId', { channelId: channel.id })
            .getOneOrFail();
        const before = viewOf(stored);
        for (const [field, value] of Object.entries(patch)) {
            if (value !== undefined) {
                (stored as unknown as Record<string, unknown>)[field] = value;
            }
        }
        const after = viewOf(await repository.save(stored));
        const changes = changesBetween(before, after, [...CHECKOUT_SETTING_FIELDS]);
        if (Object.keys(changes).length) {
            await this.eventBus.publish(new StorefrontSettingsEvent(ctx, channel, 'checkout', changes, ctx.activeUserId));
        }
        return after;
    }
}
