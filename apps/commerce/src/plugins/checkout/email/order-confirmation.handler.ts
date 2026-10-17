import { EntityHydrator, OrderStateTransitionEvent } from '@vendure/core';
import { EmailEventListener, shippingLinesWithMethod, transformOrderLineAssetUrls } from '@vendure/email-plugin';
import { storeNameOf } from '../../stores/services/store-profile.service';
import { OrderStatusService } from '../services/order-status.service';

const PLACED = new Set(['PaymentAuthorized', 'PaymentSettled']);

export const orderConfirmationEmailHandler = new EmailEventListener('order-confirmation')
    .on(OrderStateTransitionEvent)
    .filter(event => event.fromState === 'ArrangingPayment' && PLACED.has(event.toState) && !!event.order.customer)
    .loadData(async ({ event, injector }) => {
        await injector.get(EntityHydrator).hydrate(event.ctx, event.order, {
            relations: ['customer', 'lines.featuredAsset', 'lines.productVariant', 'shippingLines.shippingMethod'],
        });
        transformOrderLineAssetUrls(event.ctx, event.order, injector);
        return {
            shippingLines: shippingLinesWithMethod(event.order),
            storeName: storeNameOf(event.ctx.channel),
            statusUrl: await injector.get(OrderStatusService).statusUrl(event.ctx, event.order.code),
            taxTotal: event.order.totalWithTax - event.order.total,
            brandColor: '#18181b',
        };
    })
    .setRecipient(event => event.order.customer?.emailAddress ?? '')
    .setFrom('{{ fromAddress }}')
    .setSubject('Your {{ storeName }} order {{ order.code }}')
    .setTemplateVars(event => ({ order: event.order, ...event.data }));
