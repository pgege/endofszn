import { Permission, PermissionDefinition } from '@vendure/core';

export const manageStorePermission = new PermissionDefinition({
    name: 'ManageStore',
    description: "Allows changing the store's details and its team",
});

export const manageMarketingPermission = new PermissionDefinition({
    name: 'ManageMarketing',
    description: "Allows using the store's notifications, alerts, forms, contacts, email designs and campaigns",
});

const crud = (resource: string): Permission[] =>
    ['Create', 'Read', 'Update', 'Delete'].map(verb => (Permission as Record<string, Permission>)[`${verb}${resource}`]);

const SHARED_REFERENCE_DATA: Permission[] = [
    Permission.ReadChannel,
    Permission.ReadCountry,
    Permission.ReadZone,
    Permission.ReadTaxCategory,
    Permission.ReadTaxRate,
];

const STORE_OPERATIONS: Permission[] = [
    Permission.Authenticated,
    manageMarketingPermission.Permission,
    ...crud('Catalog'),
    ...crud('Product'),
    ...crud('Order'),
    ...crud('Customer'),
    ...crud('Promotion'),
    ...crud('Facet'),
    ...crud('Collection'),
    ...crud('Asset'),
    ...crud('StockLocation'),
    ...SHARED_REFERENCE_DATA,
];

export const STORE_OWNER_PERMISSIONS: Permission[] = [
    ...STORE_OPERATIONS,
    ...crud('ShippingMethod'),
    ...crud('PaymentMethod'),
    manageStorePermission.Permission,
];

export const STORE_STAFF_PERMISSIONS: Permission[] = [
    ...STORE_OPERATIONS,
    Permission.ReadShippingMethod,
    Permission.ReadPaymentMethod,
];

export const BASE_MERCHANT_PERMISSIONS: Permission[] = [Permission.Authenticated];

export const BASE_MERCHANT_ROLE_CODE = 'merchant';
export const ownerRoleCode = (store: string) => `${store}-admin`;
export const staffRoleCode = (store: string) => `${store}-staff`;
export const isOwnerRoleCode = (code: string) => code.endsWith('-admin');
