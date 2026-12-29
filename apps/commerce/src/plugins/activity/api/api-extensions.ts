import gql from 'graphql-tag';

export const activityAdminApiExtensions = gql`
    """
    One change in the selected store, by a person in the dashboard, by the assistant on someone's behalf, or by EndofSzn.
    Entries can't be changed or deleted, and are kept for a year.
    """
    type StoreActivityEntry {
        """
        The entry's ID.
        """
        id: ID!
        """
        When the change happened.
        """
        createdAt: DateTime!
        """
        Where the change came from: dashboard, assistant or system.
        """
        source: String!
        """
        Who made the change, in words, such as "Mira" or "Assistant, on behalf of Mira, approved by Mira".
        """
        who: String!
        """
        Who made the change: the person's name, Assistant or EndofSzn.
        """
        actor: String!
        """
        For assistant changes, the person the assistant acted for.
        """
        onBehalfOf: String
        """
        For assistant changes, who approved them.
        """
        approvedBy: String
        """
        For assistant changes, what the approval covered: once, or for the chat until a time.
        """
        approval: String
        """
        What happened, such as created, updated, deleted or transitioned.
        """
        action: String!
        """
        What changed, such as Product, ProductVariantPrice, Stock, Order, Store or StoreMember.
        """
        entity: String!
        """
        The ID of what changed.
        """
        entityId: String
        """
        The change in a sentence.
        """
        summary: String!
        """
        Before and after values, for prices, stock, store details and roles.
        """
        changes: JSON
        """
        The assistant run that made the change.
        """
        runId: String
        """
        For assistant changes, the titles of the recipes the assistant loaded in the turn that made the change, such as
        "Copy products to another store". Empty for other changes.
        """
        recipes: [String!]!
    }

    type StoreActivityList {
        items: [StoreActivityEntry!]!
        totalItems: Int!
    }

    input StoreActivityListOptions {
        """
        How many entries to return, 100 at most (25 by default).
        """
        take: Int
        """
        How many entries to skip, for paging.
        """
        skip: Int
        """
        Only entries about this, such as Product or Order.
        """
        entity: String
        """
        Only entries from this source: dashboard, assistant or system.
        """
        source: String
        """
        Only entries from these assistant runs (50 at most), such as the runs of one chat turn.
        """
        runIds: [String!]
    }

    extend type Query {
        """
        The selected store's activity, newest first. Needs the ManageStore permission, which the store's owners hold.
        """
        storeActivity(options: StoreActivityListOptions): StoreActivityList!
    }
`;
