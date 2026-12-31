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

const cartSettingsTypes = `
    """
    What the store's cart button opens.
    """
    enum CartMode {
        "A drawer that slides in over the page."
        DRAWER
        "The /cart page."
        PAGE
        "The drawer, with a link to the /cart page."
        BOTH
    }

    """
    What happens when a shopper adds something to the cart.
    """
    enum CartAddBehaviour {
        "Open the cart drawer with an 'Added' confirmation."
        OPEN_DRAWER
        "Show a short notice with links to the cart and checkout."
        NOTICE
        "Only update the cart button's count."
        NOTHING
    }

    """
    Where the cart's suggested add-ons come from.
    """
    enum CartAddOnSource {
        "No add-ons."
        NONE
        "Products from one collection, such as 'Add-ons'."
        COLLECTION
        "Other products from the collections of what's in the cart."
        RELATED
        "Up to three chosen products."
        CHOSEN
    }

    """
    A link shown in the empty cart.
    """
    type CartLink {
        label: String!
        "A page on the store starting with /, or a full https:// address."
        url: String!
    }

    """
    The order subtotal, in one currency, from which shipping is free. The cart shows how much more to spend.
    """
    type FreeShippingThreshold {
        currencyCode: CurrencyCode!
        "In minor units, such as cents."
        amount: Money!
    }

    """
    How the store's cart drawer and /cart page behave. EndofSzn owns the cart's layout and workings; store designs
    place the cart button and choose these options.
    """
    type StoreCartSettings {
        mode: CartMode!
        onAdd: CartAddBehaviour!
        "Free-shipping thresholds per currency; the cart uses the one for the cart's currency. Match the store's free-shipping promotion."
        freeShippingThresholds: [FreeShippingThreshold!]!
        addOnSource: CartAddOnSource!
        "The collection add-ons come from, when addOnSource is COLLECTION."
        addOnCollectionId: ID
        "The products offered as add-ons, when addOnSource is CHOSEN."
        addOnProductIds: [ID!]!
        "How many add-ons the cart shows, 1 to 3. Fewer, relevant add-ons convert better than many."
        addOnMax: Int!
        "The heading above the add-ons, such as 'Pairs well with'."
        addOnLabel: String!
        "Whether Apple Pay, Google Pay and Link show under the cart's checkout button."
        wallets: Boolean!
        "Whether the cart has a discount code field (the checkout always offers one unless hidden there)."
        discountCode: Boolean!
        "Whether shoppers can add a note to the order from the cart."
        orderNotes: Boolean!
        "A short reassurance under the checkout button, such as 'Free returns within 30 days'."
        trustLine: String
        "Up to 4 links shown in the empty cart, after 'Continue shopping'."
        emptyCartLinks: [CartLink!]!
    }
`;

export const checkoutAdminApiExtensions = gql`
    ${checkoutSettingsTypes}
    ${cartSettingsTypes}

    input FreeShippingThresholdInput {
        "The currency this threshold applies to."
        currencyCode: CurrencyCode!
        "In minor units, 0 or more."
        amount: Money!
    }

    input CartLinkInput {
        "1 to 40 characters."
        label: String!
        "A page on the store starting with /, or a full https:// address."
        url: String!
    }

    """
    Changes to the store's cart settings. Leave out a field to keep it.
    """
    input UpdateStoreCartSettingsInput {
        "What the cart button opens: a drawer, the /cart page, or both."
        mode: CartMode
        "What happens when a shopper adds something to the cart."
        onAdd: CartAddBehaviour
        "Replaces all the thresholds; an empty list turns the free-shipping bar off."
        freeShippingThresholds: [FreeShippingThresholdInput!]
        "Where the cart's suggested add-ons come from, or NONE."
        addOnSource: CartAddOnSource
        "A collection in this store; null clears it."
        addOnCollectionId: ID
        "Up to 3 products in this store."
        addOnProductIds: [ID!]
        "1 to 3."
        addOnMax: Int
        "1 to 60 characters."
        addOnLabel: String
        "Whether Apple Pay, Google Pay and Link show under the cart's checkout button."
        wallets: Boolean
        "Whether the cart has a discount code field."
        discountCode: Boolean
        "Whether shoppers can add a note to the order from the cart."
        orderNotes: Boolean
        "Up to 200 characters; an empty string removes it."
        trustLine: String
        "Replaces all the links; up to 4."
        emptyCartLinks: [CartLinkInput!]
    }

    """
    Changes to the store's checkout settings. Leave out a field to keep it; send an empty string to clear a link or
    contact detail.
    """
    input UpdateStoreCheckoutSettingsInput {
        "Whether the phone field with the delivery address is hidden, optional or required."
        phone: CheckoutFieldMode
        "Whether the company name field with the delivery address is hidden, optional or required."
        company: CheckoutFieldMode
        "Whether shoppers see an unticked box to get the store's marketing email."
        marketingOptIn: Boolean
        "1 to 120 characters."
        marketingOptInLabel: String
        "Whether Apple Pay, Google Pay and Link show at the top of the checkout."
        wallets: Boolean
        "Whether the payment form lists methods as tabs or an accordion."
        paymentLayout: PaymentFormLayout
        "Whether the discount code field is open, collapsed behind a link, or hidden."
        discountCode: DiscountCodeField
        "Whether shoppers can leave a note with the order."
        orderNotes: Boolean
        "A full web address starting with https://."
        refundPolicyUrl: String
        "A full web address starting with https://."
        privacyPolicyUrl: String
        "A full web address starting with https://."
        termsUrl: String
        "A full web address starting with https://."
        shippingPolicyUrl: String
        "A support email shown on the checkout and the thank-you page."
        supportEmail: String
        "Digits, spaces and + ( ) - . only."
        supportPhone: String
        "Up to 500 characters."
        thankYouMessage: String
    }

    extend type Query {
        "The checkout settings of the store in vendure-token. Owners only."
        storeCheckoutSettings: StoreCheckoutSettings!
        "The cart settings of the store in vendure-token. Owners only."
        storeCartSettings: StoreCartSettings!
    }

    extend type Mutation {
        "Changes the store's checkout settings. Owners only. The change is recorded in the store's activity log."
        updateStoreCheckoutSettings("The settings to change." input: UpdateStoreCheckoutSettingsInput!): StoreCheckoutSettings!
        "Changes the store's cart settings. Owners only. The change is recorded in the store's activity log."
        updateStoreCartSettings("The settings to change." input: UpdateStoreCartSettingsInput!): StoreCartSettings!
    }
`;

export const checkoutShopApiExtensions = gql`
    "A one-time link to EndofSzn's checkout for this cart, on the checkout host, so a store's own code never runs on payment pages."
    type CheckoutLink {
        url: String!
        expiresAt: DateTime!
    }

    "Where a link to the checkout host lands."
    enum CheckoutHandoffPage {
        "The cart's checkout."
        CHECKOUT
        "The signed-in shopper's orders in this store."
        ORDERS
    }

    "A cart, or a signed-in shopper, handed to the checkout host."
    type CheckoutHandoff {
        "Where the link lands."
        page: CheckoutHandoffPage!
        "Where Back to the store goes: the page the shopper came from, when it's on this store's address."
        returnUrl: String
        "Whether the cart was made in a design's preview, so checkout stops before payment."
        preview: Boolean!
    }

    ${checkoutSettingsTypes}
    ${cartSettingsTypes}

    """
    A product suggested in the cart.
    """
    type CartAddOn {
        productId: ID!
        "Set when the product has a single variant, so the cart can add it in one tap; otherwise link to the product."
        productVariantId: ID
        name: String!
        slug: String!
        featuredAsset: Asset
        "The lowest price of its variants that are in stock."
        price: Money!
        currencyCode: CurrencyCode!
    }

    """
    Everything the store's cart needs besides the cart itself.
    """
    type StorefrontCart {
        settings: StoreCartSettings!
        "The free-shipping threshold in the cart's currency, or null when there's none."
        freeShippingThreshold: Money
        "Suggested add-ons, never something already in the cart, up to the store's maximum."
        addOns: [CartAddOn!]!
    }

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
        "Whether the active cart was made in a design's preview: its checkout stops before payment and nothing is charged."
        checkoutPreview: Boolean!
        "Everything the store's checkout page needs besides the cart: its settings and how it takes payment."
        storefrontCheckout: StorefrontCheckout!
        "Everything the store's cart drawer and /cart page need besides the cart: settings, free shipping and add-ons."
        storefrontCart: StorefrontCart!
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
    extend type Mutation {
        """
        A one-time link for the active cart to EndofSzn's checkout host, valid ten minutes. returnUrl is where Back to the
        store goes, and must be on this store's address.
        """
        createCheckoutLink(returnUrl: String): CheckoutLink!
        """
        A one-time link to the signed-in shopper's orders in this store, on EndofSzn's checkout host, valid ten minutes.
        returnUrl is where Back to the store goes, and must be on this store's address. Shoppers who aren't signed in
        find an order by its code and email instead (orderStatusLink).
        """
        createOrdersLink(returnUrl: String): CheckoutLink!
        """
        Redeems a link from createCheckoutLink or createOrdersLink on the checkout host: this session gets the cart
        (signed in, for shoppers who were), or the signed-in shopper for their orders.
        """
        redeemCheckoutLink(code: String!): CheckoutHandoff!
    }
`;
