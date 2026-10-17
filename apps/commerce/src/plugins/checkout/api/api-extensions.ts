import gql from 'graphql-tag';

const checkoutSettingsTypes = `
    """
    Whether a checkout field shows, and whether shoppers must fill it in.
    """
    enum CheckoutFieldMode {
        HIDDEN
        OPTIONAL
        REQUIRED
    }

    """
    How the discount code field shows in the checkout's order summary.
    """
    enum DiscountCodeField {
        "Always open."
        OPEN
        "Behind an 'Add discount code' link."
        COLLAPSED
        "Not shown."
        HIDDEN
    }

    """
    How Stripe's payment form lists payment methods.
    """
    enum PaymentFormLayout {
        TABS
        ACCORDION
    }

    """
    How the store's checkout page behaves. EndofSzn owns the checkout's layout, section order, validation and legal
    text, and every store's checkout is the same page with the store's name and brand; stores choose these options.
    """
    type StoreCheckoutSettings {
        "The phone field with the delivery address. OPTIONAL by default, with the reason shown to shoppers."
        phone: CheckoutFieldMode!
        "A company name field with the delivery address. HIDDEN by default."
        company: CheckoutFieldMode!
        "Whether shoppers see an unticked box to get the store's marketing email."
        marketingOptIn: Boolean!
        "The marketing box's label, up to 120 characters."
        marketingOptInLabel: String!
        "Whether Apple Pay, Google Pay and Link show at the top of the checkout when the shopper's device has them."
        wallets: Boolean!
        "How the payment form lists payment methods."
        paymentLayout: PaymentFormLayout!
        "How the discount code field shows."
        discountCode: DiscountCodeField!
        "Whether shoppers can leave a note with the order, up to 500 characters."
        orderNotes: Boolean!
        "The refund policy link in the checkout's footer. Null hides it."
        refundPolicyUrl: String
        "The privacy policy link in the checkout's footer. Null hides it."
        privacyPolicyUrl: String
        "The terms of service link in the checkout's footer. Null hides it."
        termsUrl: String
        "The shipping policy link in the checkout's footer. Null hides it."
        shippingPolicyUrl: String
        "A support email shown on the checkout and the thank-you page."
        supportEmail: String
        "A support phone number shown on the checkout and the thank-you page."
        supportPhone: String
        "A short message on the thank-you page after the order details, up to 500 characters."
        thankYouMessage: String
    }
`;

export const checkoutAdminApiExtensions = gql`
    ${checkoutSettingsTypes}

    """
    Changes to the store's checkout settings. Leave out a field to keep it; send an empty string to clear a link or
    contact detail.
    """
    input UpdateStoreCheckoutSettingsInput {
        phone: CheckoutFieldMode
        company: CheckoutFieldMode
        marketingOptIn: Boolean
        "1 to 120 characters."
        marketingOptInLabel: String
        wallets: Boolean
        paymentLayout: PaymentFormLayout
        discountCode: DiscountCodeField
        orderNotes: Boolean
        "A full web address starting with https://."
        refundPolicyUrl: String
        "A full web address starting with https://."
        privacyPolicyUrl: String
        "A full web address starting with https://."
        termsUrl: String
        "A full web address starting with https://."
        shippingPolicyUrl: String
        supportEmail: String
        "Digits, spaces and + ( ) - . only."
        supportPhone: String
        "Up to 500 characters."
        thankYouMessage: String
    }

    extend type Query {
        "The checkout settings of the store in vendure-token. Owners only."
        storeCheckoutSettings: StoreCheckoutSettings!
    }

    extend type Mutation {
        "Changes the store's checkout settings. Owners only. The change is recorded in the store's activity log."
        updateStoreCheckoutSettings(input: UpdateStoreCheckoutSettingsInput!): StoreCheckoutSettings!
    }
`;

export const checkoutShopApiExtensions = gql`
    ${checkoutSettingsTypes}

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

    """
    The test payment method offered in local development when a store can't take cards yet.
    """
    type CheckoutTestMethod {
        "Pass this as the method to addPaymentToOrder."
        code: String!
        "The method's name."
        name: String!
    }

    """
    How the store's checkout takes payment.
    """
    type CheckoutPayment {
        "Stripe's publishable key for Stripe.js, or null when Stripe isn't set up on EndofSzn."
        publishableKey: String
        "The store's Stripe account for Stripe.js. Null before the store sets up payments."
        stripeAccountId: String
        "Whether the store can take card payments now."
        canTakeCards: Boolean!
        "The payment method code to pass to addPaymentToOrder for card payments, when the store can take cards."
        cardMethodCode: String
        "The payment method types to give Stripe Elements; createStripePaymentIntent uses the same."
        paymentMethodTypes: [String!]!
        "In local development only, the test method to use while the store can't take cards."
        testMethod: CheckoutTestMethod
    }

    """
    Everything the store's checkout page needs besides the cart.
    """
    type StorefrontCheckout {
        settings: StoreCheckoutSettings!
        "The country the store sells from, to prefill the delivery address. Null when it isn't set."
        country: String
        payment: CheckoutPayment!
    }

    extend type Query {
        "Everything the store's checkout page needs besides the cart: its settings and how it takes payment."
        storefrontCheckout: StorefrontCheckout!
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
