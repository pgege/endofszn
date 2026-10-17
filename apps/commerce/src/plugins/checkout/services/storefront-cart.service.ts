import { Injectable } from '@nestjs/common';
import { ActiveOrderService, RequestContext } from '@vendure/core';
import { CartAddOnsService, CartAddOnView } from './cart-add-ons.service';
import { CartSettingsView, StoreCartSettingsService } from './store-cart-settings.service';

export interface StorefrontCartView {
    settings: CartSettingsView;
    freeShippingThreshold: number | null;
    addOns: CartAddOnView[];
}

@Injectable()
export class StorefrontCartService {
    constructor(
        private settings: StoreCartSettingsService,
        private addOns: CartAddOnsService,
        private activeOrders: ActiveOrderService,
    ) {}

    async view(ctx: RequestContext): Promise<StorefrontCartView> {
        const settings = await this.settings.forStore(ctx);
        const order = ctx.session ? await this.activeOrders.getActiveOrder(ctx, undefined) : undefined;
        const currencyCode = order?.currencyCode ?? ctx.channel.defaultCurrencyCode;
        return {
            settings,
            freeShippingThreshold: settings.freeShippingThresholds.find(threshold => threshold.currencyCode === currencyCode)?.amount ?? null,
            addOns: await this.addOns.forCart(ctx, settings),
        };
    }
}
