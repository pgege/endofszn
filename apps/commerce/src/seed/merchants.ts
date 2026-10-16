import { CurrencyCode } from '@vendure/core';

export interface MerchantSeed {
    code: string;
    name: string;
    currency: CurrencyCode;
    country: string;
    productsCsv: string;
    collections: Array<{ name: string; facetValues: string[] }>;
    admin: { emailAddress: string; firstName: string; lastName: string };
}

export const MERCHANTS: MerchantSeed[] = [
    {
        code: 'northside',
        name: 'Northside Streetwear',
        currency: CurrencyCode.USD,
        country: 'US',
        productsCsv: 'northside-streetwear.csv',
        collections: [
            { name: 'Tees', facetValues: ['Tees'] },
            { name: 'Hoodies', facetValues: ['Hoodies'] },
            { name: 'Outerwear', facetValues: ['Outerwear'] },
            { name: 'Pants', facetValues: ['Pants'] },
        ],
        admin: { emailAddress: 'admin@northside.test', firstName: 'Nia', lastName: 'Northside' },
    },
    {
        code: 'summit',
        name: 'Summit Outfitters',
        currency: CurrencyCode.CAD,
        country: 'CA',
        productsCsv: 'summit-outfitters.csv',
        collections: [
            { name: 'Jackets', facetValues: ['Jackets'] },
            { name: 'Packs', facetValues: ['Packs'] },
            { name: 'Accessories', facetValues: ['Accessories'] },
        ],
        admin: { emailAddress: 'admin@summit.test', firstName: 'Sam', lastName: 'Summit' },
    },
];
