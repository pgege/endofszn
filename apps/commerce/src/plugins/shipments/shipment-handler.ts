import { FulfillmentHandler, LanguageCode, UserInputError } from '@vendure/core';
import { CARRIERS } from './tracking';

const en = (value: string) => [{ languageCode: LanguageCode.en, value }];

/**
 * How every store ships: the person fulfilling an order (in the dashboard's Fulfil dialog, or the assistant through
 * `addFulfillmentToOrder`) picks the carrier and gives the tracking number, or the carrier's tracking link. The order
 * page and the shipped email turn them into a link the shopper can follow (`tracking.ts`).
 */
export const shipmentHandler = new FulfillmentHandler({
    code: 'endofszn-shipment',
    description: en('Shipped with a carrier, with its tracking number'),
    args: {
        carrier: {
            type: 'string',
            required: true,
            defaultValue: CARRIERS[0].code,
            label: en('Carrier'),
            ui: { component: 'select-form-input', options: CARRIERS.map(carrier => ({ value: carrier.code, label: en(carrier.name) })) },
        },
        trackingNumber: {
            type: 'string',
            required: false,
            label: en('Tracking number or link'),
            description: en("The carrier's tracking number, or a tracking link for carriers not in the list. Shoppers see it on their order page and in the shipped email."),
        },
    },
    createFulfillment: (_ctx, _orders, _lines, args) => {
        const carrier = CARRIERS.find(candidate => candidate.code === args.carrier);
        if (!carrier) {
            throw new UserInputError(`Choose a carrier from the list (${CARRIERS.map(candidate => candidate.code).join(', ')}); "${args.carrier}" isn't one.`);
        }
        // Nothing the person types is refused here: Vendure replaces a handler's error with a generic one the Fulfil
        // dialog can't explain, so a value that isn't an http(s) link is kept and shown as text (tracking.ts). Anything
        // past 500 characters is cut: no tracking number or link is that long.
        return { method: carrier.name, trackingCode: (args.trackingNumber ?? '').trim().slice(0, 500) };
    },
});
