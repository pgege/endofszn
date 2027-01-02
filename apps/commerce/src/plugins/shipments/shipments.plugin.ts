import { PluginCommonModule, VendurePlugin } from '@vendure/core';
import { shipmentHandler } from './shipment-handler';
import { ShipmentFieldsResolver, shipmentsApiExtensions } from './shipments.resolver';

/**
 * Shipping an order: the one fulfilment handler every store's shipping methods use (carrier and tracking number), and
 * the carrier, tracking number and tracking link on fulfilments in both APIs, for the dashboard, the assistant and the
 * shopper's order page. The shipped and delivered emails are the messaging producers'.
 */
@VendurePlugin({
    imports: [PluginCommonModule],
    adminApiExtensions: { schema: shipmentsApiExtensions, resolvers: [ShipmentFieldsResolver] },
    shopApiExtensions: { schema: shipmentsApiExtensions, resolvers: [ShipmentFieldsResolver] },
    configuration: config => {
        config.shippingOptions.fulfillmentHandlers = [shipmentHandler];
        return config;
    },
})
export class ShipmentsPlugin {}
