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
        The region the store sells to. It is the default zone for tax and shipping; the zones query lists the regions.
        """
        sellingRegion: Zone!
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
        The ID of the zone the store sells to (see the zones query). Carts in progress are re-priced.
        """
        sellingRegionId: ID
    }

    extend type Query {
        """
        The selected store's details. The store is the one whose channel token is in the vendure-token header.
        Needs the ManageStore permission, which the store's owners hold.
        """
        storeProfile: StoreProfile!
    }

    extend type Mutation {
        """
        Creates a store owned by the signed-in administrator: its channel, warehouse, standard and express shipping,
        a test card payment method, and owner and staff roles, with the caller as owner. Everything is created or
        nothing is. An account can own a limited number of stores (MAX_STORES_PER_ACCOUNT, 10 by default).
        """
        createStore(input: CreateStoreInput!): CreatedStore!
        """
        Changes the selected store's details: all of the given changes happen, or none do.
        Needs the ManageStore permission, which the store's owners hold.
        """
        updateStoreProfile(input: UpdateStoreProfileInput!): StoreProfile!
    }
`;
