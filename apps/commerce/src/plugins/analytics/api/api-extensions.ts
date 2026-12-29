import gql from 'graphql-tag';

export const analyticsAdminApiExtensions = gql`
    "One step of the store's funnel: how many visitors reached it."
    type StorefrontFunnelStep {
        "page_view, product_view, add_to_cart, checkout_started, payment_submitted or order_placed."
        type: String!
        label: String!
        "Distinct visitors who reached this step in the period."
        visitors: Int!
        "Share of the previous step's visitors who reached this one, from 0 to 1."
        fromPrevious: Float
    }

    "Visitors at each step from visit to order, from the storefront's own analytics (only visitors who allowed it where consent is needed)."
    type StorefrontFunnel {
        days: Int!
        visitors: Int!
        "Visitors who placed an order, divided by visitors."
        conversionRate: Float
        steps: [StorefrontFunnelStep!]!
    }

    "Core Web Vitals from real visits: the 75th percentile for one metric on one kind of device."
    type StorefrontWebVital {
        "LCP and INP in milliseconds, CLS without a unit."
        metric: String!
        "mobile or desktop."
        device: String!
        p75: Float!
        samples: Int!
        "good, needs-improvement or poor, by Google's thresholds."
        rating: String!
    }

    extend type Query {
        "The store's funnel over the last days (1 to 90)."
        storefrontFunnel("How many days back to count, 1 to 90." days: Int = 30): StorefrontFunnel!
        "The store's Core Web Vitals from real visits over the last days (1 to 90)."
        storefrontWebVitals("How many days back to count, 1 to 90." days: Int = 28): [StorefrontWebVital!]!
    }
`;

export const analyticsShopApiExtensions = gql`
    input StorefrontEventInput {
        "page_view, product_view, add_to_cart, checkout_started, payment_submitted, order_placed or web_vital."
        type: String!
        "A random UUID kept by the browser, only once the visitor allows analytics where consent is needed."
        visitorId: String!
        sessionId: String!
        "The page, without its query string."
        path: String!
        "mobile or desktop."
        device: String!
        productId: ID
        "For web_vital: LCP, INP or CLS."
        metric: String
        value: Float
        experimentId: ID
        "a or b, with experimentId."
        variant: String
        "The design deployment that served the page, from the live site's built-in config."
        deploymentId: String
    }

    type StorefrontAnalytics {
        "Whether the visitor must allow analytics first (the EU, the EEA, the UK, Switzerland, or an unknown country)."
        consentRequired: Boolean!
    }

    extend type Query {
        storefrontAnalytics: StorefrontAnalytics!
    }

    extend type Mutation {
        "Records up to 20 storefront events for the store."
        recordStorefrontEvents(events: [StorefrontEventInput!]!): Boolean!
    }
`;
