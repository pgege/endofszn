import gql from 'graphql-tag';

export const storesAdminApiExtensions = gql`
    """
    A store the signed-in administrator has just created. A store is a Vendure channel.
    """
    type CreatedStore {
        """
        The store's channel ID.
        """
        id: ID!
        """
        The store's internal code, used in role codes and shopper identifiers. Never shown to people.
        """
        code: String!
        """
        The channel token. Send it in the vendure-token header to work in this store.
        """
        token: String!
        """
        The store's name, as shoppers see it.
        """
        name: String!
        """
        The storefront's web address.
        """
        storefrontUrl: String!
    }

    input CreateStoreInput {
        """
        The store's name, as shoppers see it: 1 to 60 characters.
        """
        name: String!
        """
        A BCP 47 locale such as en-CA. It picks the store's currency and selling region; the default is the United States.
        """
        locale: String
    }

    """
    A former address of the store. It still sends shoppers to the current address until it is released.
    """
    type StoreFormerAddress {
        """
        The former address, such as summit-old.
        """
        address: String!
        """
        When the former address stops redirecting. After that, any store can claim it.
        """
        redirectsUntil: DateTime!
    }

    """
    The selected store's details, as its owners see and change them.
    """
    type StoreProfile {
        """
        The store's channel ID.
        """
        id: ID!
        """
        The store's name, as shoppers see it.
        """
        name: String!
        """
        The store's address: the first part of its storefront's web address, such as summit in https://summit.endofszn.com.
        """
        address: String!
        """
        The storefront's web address.
        """
        storefrontUrl: String!
        """
        Former addresses that still redirect to the current one, oldest first.
        """
        formerAddresses: [StoreFormerAddress!]!
        """
        The currency the store sells in. Product prices, shipping and carts use it.
        """
        currencyCode: CurrencyCode!
        """
        The currencies a store can sell in.
        """
        currencyCodes: [CurrencyCode!]!
        """
        Whether the store's prices include tax.
        """
        pricesIncludeTax: Boolean!
        """
        The country, US state or Canadian province the store sells from (the taxRegions query lists them). It is the
        default shipping zone, and its tax rate applies in listings and before a shopper gives an address.
        """
        sellingRegion: Zone!
    }

    """
    Whether a tax region is a whole country or a US state or Canadian province.
    """
    enum TaxRegionKind {
        COUNTRY
        STATE_OR_PROVINCE
    }

    """
    A country, US state or Canadian province, for tax rates and a store's selling region.
    """
    type TaxRegion {
        """
        A country code such as GB, or a country and state or province such as US-NY or CA-ON.
        """
        code: String!
        """
        The region's name, such as New York, United States.
        """
        name: String!
        kind: TaxRegionKind!
        countryCode: String!
        """
        The region's zone, for UpdateStoreProfileInput.sellingRegionId.
        """
        zoneId: ID!
    }

    """
    One of the store's tax rates.
    """
    type StoreTaxRate {
        region: TaxRegion!
        """
        The rate, such as 8.875 for 8.875%.
        """
        percentage: Float!
    }

    """
    The selected store's tax. At checkout the shopper's state or province rate applies when the store has one, otherwise
    their country's; where the store has no rate, there is no tax. Shipping isn't taxed.
    """
    type StoreTax {
        """
        The store's selling region, set in Store settings. Null until the owner chooses a country, US state or Canadian province.
        """
        homeRegion: TaxRegion
        """
        The rate listings show and carts use before a shopper gives an address: the selling region's, or its country's
        when the state or province has none.
        """
        homeRate: Float!
        """
        Whether the store's prices include tax (Store settings).
        """
        pricesIncludeTax: Boolean!
        """
        The store's rates, by region name. A new store has none.
        """
        rates: [StoreTaxRate!]!
    }

    """
    Changes to the selected store's details. Leave out what should stay the same.
    """
    input UpdateStoreProfileInput {
        """
        A new name: 1 to 60 characters.
        """
        name: String
        """
        A new address: 3 to 40 lowercase letters, numbers and hyphens, starting and ending with a letter or number.
        The old address redirects to the new one for 90 days, then any store can claim it.
        """
        address: String
        """
        A new currency, one of StoreProfile.currencyCodes. Prices are copied into it with the same amounts and the old
        prices are kept, so changing back restores them. Carts in progress are re-priced; placed orders keep their currency.
        """
        currencyCode: CurrencyCode
        """
        Whether prices include tax. The amounts stay the same; carts in progress are re-priced.
        """
        pricesIncludeTax: Boolean
        """
        The zone of the country, US state or Canadian province the store sells from (TaxRegion.zoneId). Carts in
        progress are re-priced.
        """
        sellingRegionId: ID
    }

    extend type Query {
        """
        The selected store's details. The store is the one whose channel token is in the vendure-token header.
        Needs the ManageStore permission, which the store's owners hold.
        """
        storeProfile: StoreProfile!
        """
        The selected store's web address, where shoppers see its live design (the standard storefront until a design is
        published). Anyone in the store can read it, to visit or share the store.
        """
        storefrontAddress: String!
        """
        The selected store's tax: its selling region and its rates. Needs the ManageStore permission.
        """
        storeTax: StoreTax!
        """
        Every country, US state and Canadian province a store can sell from or set a tax rate for, by name.
        """
        taxRegions: [TaxRegion!]!
    }

    extend type Mutation {
        """
        Creates a store owned by the signed-in administrator: its channel, warehouse, standard and express shipping,
        a card payment method (usable once payments are set up), a tax category with no rates yet, and owner and staff
        roles, with the caller as owner. Everything is created or nothing is. An account can own a limited number of
        stores (MAX_STORES_PER_ACCOUNT, 10 by default).
        """
        createStore("The new store's name, and a locale that picks its currency and selling region." input: CreateStoreInput!): CreatedStore!
        """
        Changes the selected store's details: all of the given changes happen, or none do.
        Needs the ManageStore permission, which the store's owners hold.
        """
        updateStoreProfile("The details to change." input: UpdateStoreProfileInput!): StoreProfile!
        """
        Sets the selected store's tax rate for a region (a TaxRegion code such as US-NY, CA-ON or GB), 0 to 50%,
        up to three decimals. Carts in progress are re-priced and listings update. Needs the ManageStore permission.
        """
        setStoreTaxRate(
            "A TaxRegion code, such as US-NY, CA-ON or GB."
            regionCode: String!
            "The rate in percent, 0 to 50, up to three decimals (8.875 is 8.875%)."
            percentage: Float!
        ): StoreTax!
        """
        Removes the selected store's tax rate for a region. Shoppers there then pay their country's rate, or no tax.
        Needs the ManageStore permission.
        """
        removeStoreTaxRate("The TaxRegion code whose rate to remove, such as US-NY." regionCode: String!): StoreTax!
    }
`;

export const storesShopApiExtensions = gql`
    """
    A state or province, for an address.
    """
    type AvailableProvince {
        """
        The code to save as the address's province, such as NY or ON.
        """
        code: String!
        name: String!
    }

    extend type Query {
        """
        The states or provinces an address in this country needs: the US states and DC, and Canada's provinces and
        territories. Empty for other countries.
        """
        availableProvinces(countryCode: String!): [AvailableProvince!]!
    }
`;
