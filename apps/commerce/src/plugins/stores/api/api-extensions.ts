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

    extend type Mutation {
        """
        Creates a store owned by the signed-in administrator: its channel, warehouse, standard and express shipping,
        a test card payment method, and owner and staff roles, with the caller as owner. Everything is created or
        nothing is. An account can own a limited number of stores (MAX_STORES_PER_ACCOUNT, 10 by default).
        """
        createStore(input: CreateStoreInput!): CreatedStore!
    }
`;
