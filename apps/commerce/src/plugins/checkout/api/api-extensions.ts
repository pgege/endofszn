import gql from 'graphql-tag';

export const checkoutShopApiExtensions = gql`
    """
    A link to one order that works without signing in, like the one in the order confirmation email.
    """
    type OrderStatusLink {
        "The order's code."
        code: String!
        "Pass this to orderStatus with the code. It's signed for this store and order, and works until expiresAt."
        token: String!
        "When the token stops working, 30 days after it was made."
        expiresAt: DateTime!
    }

    extend type Query {
        """
        An order placed in this store, found by its code and the token from its status link, so shoppers who checked
        out without an account can see it. Null when the token is wrong, expired, or made for another order or store.
        """
        orderStatus(
            "The order's code."
            code: String!
            "The token from the order's status link."
            token: String!
        ): Order
        """
        A status link for an order placed in this store, when the email matches the one the order was placed with
        ("Find my order"). Null otherwise. Limited to 10 tries every 10 minutes.
        """
        orderStatusLink(
            "The order's code, from the confirmation email."
            code: String!
            "The email address the order was placed with."
            emailAddress: String!
        ): OrderStatusLink
    }
`;
