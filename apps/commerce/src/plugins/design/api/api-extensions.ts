import gql from 'graphql-tag';

export const designAdminApiExtensions = gql`
    """
    A saved version of the store's design. Revisions never change: saving the draft adds one, and publishing,
    scheduling and reverting only choose which revision is live.
    """
    type StoreDesignRevision {
        id: ID!
        "Numbered from 1 in each store."
        number: Int!
        "The design document; designSections describes its shape."
        document: JSON!
        "What changed from the revision it was saved over, in words."
        changes: [String!]!
        "A note saved with the revision."
        note: String
        "Who saved it, when known."
        author: String
        "Where it was saved: dashboard, assistant or system."
        source: String!
        createdAt: DateTime!
    }

    "The store's design: the draft being edited, the live revision and any scheduled one."
    type StoreDesign {
        """
        The draft's design document: the latest saved draft, or EndofSzn's starting design before the first save.
        Change it and save the whole document with updateStoreDesignDraft.
        """
        document: JSON!
        "The draft revision, or null before the first save. Pass its id as baseRevisionId when saving."
        draft: StoreDesignRevision
        "The revision shoppers see, or null while the store uses EndofSzn's default storefront."
        published: StoreDesignRevision
        "When the live revision was published or reverted to."
        publishedAt: DateTime
        "The revision that goes live at scheduledAt."
        scheduled: StoreDesignRevision
        scheduledAt: DateTime
    }

    "One section in the section library."
    type DesignSection {
        "The value for a section's type, such as hero."
        type: String!
        label: String!
        description: String!
        "JSON Schema of the section's settings."
        schema: JSON!
    }

    "The section library and the schema of a design document."
    type DesignLibrary {
        "JSON Schema of the whole document: tokens (DTCG), header, footer, templates (home, product), pages and notes."
        document: JSON!
        sections: [DesignSection!]!
        "The fonts a font token can use."
        fonts: [String!]!
    }

    "A link that shows a revision on the storefront without publishing it."
    type DesignPreviewLink {
        url: String!
        "The preview token in the link, for storefrontDesign(previewToken)."
        token: String!
        expiresAt: DateTime!
        revision: StoreDesignRevision!
    }

    "Colours, fonts, a logo and pictures read from a website, to start a store's brand kit."
    type BrandKit {
        "The address that was read, after any redirects."
        url: String!
        name: String
        description: String
        "Brand colours, most used first, as hex."
        colors: [String!]!
        "The greys, whites and blacks the site uses, most used first."
        neutrals: [String!]!
        "Font families the site uses, most used first."
        fonts: [String!]!
        "The closest heading font the storefront ships, for the heading font token."
        suggestedHeadingFont: String!
        "The closest body font the storefront ships, for the body font token."
        suggestedBodyFont: String!
        "A logo picture, if one was found. Import it with importDesignImage before using it."
        logo: String
        "Pictures from the site, such as its share image. Import one with importDesignImage before using it."
        images: [String!]!
    }

    "One finding from a storefront review, in the same shape as the UI expert's."
    type DesignFinding {
        issue: String!
        "Where on the storefront, such as 'Home page: Hero' or 'On phones'."
        where: String
        "The design section it's about, when it's about one."
        sectionId: String
        "check, rule, analytics, benchmark or simulation, strongest first."
        evidence: String!
        "The check, rule or data it rests on, such as 'axe color-contrast'."
        source: String!
        "blocker, major or minor."
        severity: String!
        "high, medium or low."
        confidence: String!
        suggestion: String!
    }

    "The fixed checks of the live storefront: accessibility, lab speed and links, as findings."
    type StoreDesignReview {
        id: ID!
        createdAt: DateTime!
        "The page that was checked."
        url: String!
        "The live revision at the time, or null for EndofSzn's default storefront."
        revisionNumber: Int
        summary: String!
        findings: [DesignFinding!]!
        "weekly or on-demand."
        source: String!
    }

    "What saving a design document as the draft would change, before it's saved."
    type DesignDraftCheck {
        "The changes from the current draft, in words."
        changes: [String!]!
        "Why the document would be refused, if it would."
        problems: [String!]!
    }

    input UpdateStoreDesignDraftInput {
        "The whole design document, as read from storeDesign.document, with your changes."
        document: JSON!
        "The draft revision you edited (storeDesign.draft.id); null for the first save. A draft that has moved on since is refused, so no edit is lost."
        baseRevisionId: ID
        "A short note for the revision history, up to 200 characters."
        note: String
    }

    extend type Query {
        "The store's design. Owners only."
        storeDesign: StoreDesign!
        "Saved revisions of the store's design, newest first (20 unless take is given, up to 100)."
        storeDesignRevisions(take: Int): [StoreDesignRevision!]!
        "One saved revision of the store's design."
        storeDesignRevision(id: ID!): StoreDesignRevision!
        "The section library: each section's settings and the design document's schema."
        designSections: DesignLibrary!
        "What changed between two revisions, in words, for before and after views."
        compareStoreDesignRevisions(fromRevisionId: ID!, toRevisionId: ID!): [String!]!
        "Checks a design document against the current draft without saving it: what would change, or why it would be refused."
        storeDesignDraftChanges(document: JSON!): DesignDraftCheck!
        "Reads a public website's colours, fonts, logo and pictures, to start a brand kit. Nothing is saved."
        brandKitFromWebsite(url: String!): BrandKit!
        "The latest checks of the live storefront, newest first (5 unless take is given, up to 20). They run weekly and on request."
        storeDesignReviews(take: Int): [StoreDesignReview!]!
    }

    extend type Mutation {
        "Saves the design draft as a new revision. Shoppers don't see it until it's published."
        updateStoreDesignDraft(input: UpdateStoreDesignDraftInput!): StoreDesign!
        "A link to preview a revision on the storefront (the draft unless revisionId is given), valid for 7 days."
        createDesignPreviewLink(revisionId: ID): DesignPreviewLink!
        "Makes a revision live (the draft unless revisionId is given)."
        publishStoreDesign(revisionId: ID): StoreDesign!
        "Schedules a revision (the draft unless revisionId is given) to go live at a time; a null time cancels the schedule."
        scheduleStoreDesign(at: DateTime, revisionId: ID): StoreDesign!
        "Puts an earlier revision live again. The draft stays as it is."
        revertStoreDesign(revisionId: ID!): StoreDesign!
        "Adds a PNG, JPEG, WebP or GIF picture from a public web address to the store's media library, such as the logo from brandKitFromWebsite."
        importDesignImage(url: String!, name: String): Asset!
        "Runs the fixed checks on the live storefront now and saves them. Takes up to a few minutes."
        runStoreDesignReview: StoreDesignReview!
    }
`;

export const designShopApiExtensions = gql`
    "The store's design as the storefront renders it."
    type StorefrontDesign {
        revisionId: ID!
        number: Int!
        "True when this is an unpublished revision shown by a preview link."
        preview: Boolean!
        "The design document."
        document: JSON!
        "The images the design uses, for its asset references."
        assets: [Asset!]!
    }

    extend type Query {
        "The live design, or the revision a preview link points at. Null while the store uses EndofSzn's default storefront."
        storefrontDesign(previewToken: String): StorefrontDesign
    }
`;
