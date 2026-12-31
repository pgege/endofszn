import gql from 'graphql-tag';

export const paymentsAdminApiExtensions = gql`
    """
    Where the selected store is with taking card payments through its Stripe account.
    """
    enum StorePaymentsStatus {
        """
        Payments haven't been set up yet. An owner starts in Settings > Payments.
        """
        NOT_STARTED
        """
        Stripe is checking the details the owner gave.
        """
        IN_REVIEW
        """
        Stripe needs more details before the store can take card payments or receive payouts. The owner gives them in
        Settings > Payments.
        """
        ACTION_NEEDED
        """
        The store takes card payments and receives payouts.
        """
        LIVE
        """
        Stripe turned the account down. The store can't take card payments.
        """
        REJECTED
    }

    """
    A platform fee: EndofSzn's share of each card payment, taken by Stripe when the payment is made.
    """
    type PlatformFeeTerms {
        """
        Whether a fee is taken.
        """
        enabled: Boolean!
        """
        The percentage, in basis points (250 is 2.5%).
        """
        percentBps: Int!
        """
        A fixed amount per payment, in the store currency's smallest unit (cents).
        """
        fixedMinor: Int!
    }

    """
    The selected store's card payments.
    """
    type StorePayments {
        """
        Whether card payments are available on EndofSzn at all. Without it, stores can't set up payments yet.
        """
        configured: Boolean!
        """
        Where the store is with setting up payments.
        """
        status: StorePaymentsStatus!
        """
        Whether shoppers can pay by card.
        """
        canTakeCards: Boolean!
        """
        Whether Stripe pays the store's balance out to its bank account. False until the owner adds a bank account
        (under Payouts in Settings > Payments), which can come after the store starts taking cards.
        """
        canReceivePayouts: Boolean!
        """
        How many details Stripe is waiting for before the store can take card payments. The bank account isn't counted.
        """
        requirementsDue: Int!
        """
        The platform fee on the store's card payments. Only platform admins can change it.
        """
        platformFee: PlatformFeeTerms!
        """
        EndofSzn's Stripe publishable key, for loading Stripe's components.
        """
        publishableKey: String
    }

    """
    A short-lived session for Stripe's embedded components in Settings > Payments.
    """
    type StripeAccountSession {
        """
        The session's client secret. Only for loading Stripe's components in the dashboard; never store it.
        """
        clientSecret: String!
        """
        When the session stops working.
        """
        expiresAt: DateTime!
    }

    """
    How a store's owner sells, which decides what Stripe asks for.
    """
    enum StoreBusinessType {
        """
        As themselves: an individual or sole proprietor, identified by their own Social Security number.
        """
        INDIVIDUAL
        """
        As a registered business, such as a company, LLC or partnership, with its own tax ID (an EIN in the US).
        """
        COMPANY
    }

    """
    How a store's platform fee is set.
    """
    enum StorePlatformFeeMode {
        """
        The store follows the platform's default fee.
        """
        DEFAULT
        """
        The store pays no fee.
        """
        OFF
        """
        The store has its own fee.
        """
        CUSTOM
    }

    """
    A store's platform fee setting.
    """
    type StorePlatformFee {
        storeId: ID!
        storeName: String!
        currencyCode: CurrencyCode!
        mode: StorePlatformFeeMode!
        """
        The store's own percentage in basis points, when mode is CUSTOM.
        """
        percentBps: Int!
        """
        The store's own fixed amount in its currency's smallest unit, when mode is CUSTOM.
        """
        fixedMinor: Int!
        """
        The fee new payments get.
        """
        effective: PlatformFeeTerms!
    }

    """
    The platform's default fee and every store's setting.
    """
    type PlatformFees {
        default: PlatformFeeTerms!
        stores: [StorePlatformFee!]!
    }

    input PlatformFeeTermsInput {
        "Whether the fee is taken at all."
        enabled: Boolean!
        """
        0 to 3000 basis points (0 to 30%).
        """
        percentBps: Int!
        """
        0 to 10000 in the store currency's smallest unit.
        """
        fixedMinor: Int!
    }

    input SetStorePlatformFeeInput {
        "The store (channel) ID to set the fee for."
        storeId: ID!
        "Follow the platform default, pay no fee, or pay its own CUSTOM fee."
        mode: StorePlatformFeeMode!
        """
        Needed when mode is CUSTOM. 0 to 3000 basis points.
        """
        percentBps: Int
        """
        Used when mode is CUSTOM. 0 to 10000 in the store currency's smallest unit.
        """
        fixedMinor: Int
    }

    "A refund Stripe couldn't be reached for, so it isn't known to have been sent."
    type UnsentRefund {
        "The refund's ID."
        id: ID!
        "The amount, in the store currency's smallest unit."
        total: Money!
        "When the refund was asked for."
        createdAt: DateTime!
        "What went wrong when it was sent."
        error: String
    }

    "A card payment that was charged but couldn't be added to its order. Nothing was refunded: a person decides."
    type ChargedCardPayment {
        "The Stripe payment's ID."
        paymentIntentId: String!
        "The amount charged, in the currency's smallest unit."
        amount: Money!
        "The currency, lower case as Stripe gives it."
        currency: String!
        "When the payment was made."
        createdAt: DateTime!
    }

    "What on an order's card payments needs a person."
    type CardPaymentProblems {
        "Refunds to send again (sendRefundAgain)."
        unsentRefunds: [UnsentRefund!]!
        "Charged payments that aren't on the order: fulfil the order, or refund them (refundChargedCardPayment)."
        chargedPayments: [ChargedCardPayment!]!
    }

    extend type Query {
        """
        What on an order's card payments needs a person: refunds Stripe couldn't be reached for, and payments that were
        charged but couldn't be added to the order. Both lists are empty for almost every order. Needs ReadOrder.
        """
        cardPaymentProblems("The order's ID." orderId: ID!): CardPaymentProblems!
        """
        The selected store's card payments: whether it can take cards and receive payouts, and its platform fee.
        refresh asks Stripe for the latest status. Needs the ManageStore permission, which the store's owners hold.
        """
        storePayments("true asks Stripe for the latest status now; left out, it asks only when the saved status is over a minute old." refresh: Boolean): StorePayments!
        """
        The platform's default fee and every store's setting. Platform admins only.
        """
        platformFees: PlatformFees!
    }

    extend type Mutation {
        """
        Sends a refund Stripe couldn't be reached for. If Stripe got it after all, that refund is recorded instead, so a
        refund is never made twice. Needs UpdateOrder.
        """
        sendRefundAgain("The refund's ID, from cardPaymentProblems." refundId: ID!): Refund!
        """
        Refunds, in full, a card payment that was charged but couldn't be added to the order, for when the store decides
        not to fulfil the order with it. Once only. Needs UpdateOrder.
        """
        refundChargedCardPayment("The order's ID." orderId: ID!, "The payment, from cardPaymentProblems." paymentIntentId: String!): CardPaymentProblems!
        """
        Creates the selected store's Stripe account, if it has none, with the owner's name and email filled in, so they
        can sign up in Settings > Payments. Needs the ManageStore permission. People do this themselves in the dashboard.
        """
        startStorePayments(businessType: StoreBusinessType!): StorePayments!
        """
        Creates a short-lived session for Stripe's components in Settings > Payments. Needs the ManageStore permission.
        """
        createStripeAccountSession: StripeAccountSession!
        """
        Sets the platform's default fee, which applies to new payments of every store that follows the default.
        Platform admins only.
        """
        updatePlatformFeeDefault("The new default fee." input: PlatformFeeTermsInput!): PlatformFees!
        """
        Sets a store to follow the default fee, pay no fee, or pay its own fee. Applies to new payments.
        Platform admins only.
        """
        setStorePlatformFee("The store and its fee setting." input: SetStorePlatformFeeInput!): PlatformFees!
    }
`;

export const paymentsShopApiExtensions = gql`
    """
    What the storefront needs to show Stripe's card form for the active order.
    """
    type StripePaymentIntent {
        """
        The card payment's ID, passed to completeCardPayment once Stripe.js confirms the card.
        """
        paymentIntentId: String!
        """
        The card payment's client secret, for Stripe.js in the shopper's browser only.
        """
        clientSecret: String!
        """
        The store's Stripe account, which Stripe.js loads with (the stripeAccount option).
        """
        stripeAccountId: String!
        """
        EndofSzn's Stripe publishable key.
        """
        publishableKey: String!
        """
        The store's card payment method's code.
        """
        paymentMethodCode: String!
    }

    "A check that the shopper is a person, from the provider EndofSzn is set up with."
    type HumanCheck {
        "Which provider's widget to show, such as turnstile."
        provider: String!
        "The public key the widget is shown with."
        siteKey: String!
    }

    """
    How checkout goes on: pay with this card payment, show the order (which a payment the shopper already authorised
    has just placed), or show the human check and ask again with its token.
    """
    type CardPaymentStart {
        "The card payment to confirm with Stripe.js. Null when the order is already paid or a human check is needed."
        intent: StripePaymentIntent
        "The order's code, when a payment the shopper made earlier was recorded and the order is placed."
        paidOrderCode: String
        "Set after repeated declined cards: show this check, then call createStripePaymentIntent again with its token."
        humanCheck: HumanCheck
    }

    "What became of a card payment the shopper's browser reported."
    type CardPaymentOutcome {
        "Whether the order is placed (this payment, or one before it, paid for it)."
        placed: Boolean!
        "The order's code, for its page."
        orderCode: String!
        "Why the order wasn't placed, for the shopper. A hold is cancelled then, so nothing is taken; a payment that was already charged is left for the store's team to fulfil or refund."
        message: String
    }

    extend type Mutation {
        """
        Prepares a card payment for the active order, which must be in ArrangingPayment. expectedTotal is the total the
        shopper saw, in minor units; if the order's total is different the payment isn't made, so the shopper is never
        asked for an amount they didn't see. The card is only authorised by Stripe.js and charged when the payment is
        recorded. A payment the shopper already authorised for this order is recorded instead of making another
        (paidOrderCode). Once Stripe.js confirms the card, call completeCardPayment. Null when the store can't take
        card payments yet. After repeated declined cards on the order or from the shopper's address, it returns humanCheck
        instead of a payment; pass the check's token as humanCheckToken. With no check set up it refuses until the
        hour is over.
        """
        createStripePaymentIntent(expectedTotal: Money!, "The token from the human check, when humanCheck asked for one." humanCheckToken: String): CardPaymentStart
        """
        Records a card payment Stripe.js confirmed and places the order, charging the card then. Safe to call again
        (and Stripe's webhook records the same payment): a payment is recorded once.
        """
        completeCardPayment(paymentIntentId: String!): CardPaymentOutcome!
        """
        Opens the active order for changes again after it went to payment. A payment the shopper already authorised is
        recorded first, which places the order (returned as it is); unfinished payments are cancelled.
        """
        reopenCheckout: Order!
    }
`;
