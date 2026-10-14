import { Permission } from '@vendure/core';

const crud = (resource: string): Permission[] =>
    ['Create', 'Read', 'Update', 'Delete'].map(verb => (Permission as Record<string, Permission>)[`${verb}${resource}`]);

/**
 * What a merchant's own administrators may do in their channel: run their
 * catalog, orders and customers, but only read the reference data (countries,
 * zones, taxes) that every merchant shares.
 */
export const TENANT_ADMIN_PERMISSIONS: Permission[] = [
    Permission.Authenticated,
    ...crud('Catalog'),
    ...crud('Product'),
    ...crud('Order'),
    ...crud('Customer'),
    ...crud('CustomerGroup'),
    ...crud('Promotion'),
    ...crud('ShippingMethod'),
    ...crud('PaymentMethod'),
    ...crud('Facet'),
    ...crud('Collection'),
    ...crud('Asset'),
    ...crud('Tag'),
    ...crud('StockLocation'),
    Permission.ReadChannel,
    Permission.ReadCountry,
    Permission.ReadZone,
    Permission.ReadTaxCategory,
    Permission.ReadTaxRate,
];
