import gql from 'graphql-tag';

const storeBrandType = `
    """
    The store's brand: the checkout, emails, EndofSzn's standard storefront and new studio designs use it. Anything left
    empty keeps EndofSzn's standard look.
    """
    type StoreBrand {
        "The logo, from the store's Assets."
        logo: Asset
        "Buttons, links and highlights, as six-digit hex such as #1D4ED8."
        primary: String
        "A second brand colour, as six-digit hex."
        accent: String
        "Inter, System UI, Georgia, Rounded or Monospace."
        headingFont: String
        "Inter, System UI, Georgia, Rounded or Monospace."
        bodyFont: String
        "Corner radius such as 8px, up to 24px."
        radius: String
    }
`;

export const brandAdminApiExtensions = gql`
    ${storeBrandType}

    "Changes to the store's brand. Leave a field out to keep it, or send null to clear it."
    input UpdateStoreBrandInput {
        "An asset id from the store's Assets."
        logoId: ID
        "Buttons, links and highlights, as six-digit hex such as #1D4ED8."
        primary: String
        "A second brand colour, as six-digit hex."
        accent: String
        "Heading font: Inter, System UI, Georgia, Rounded or Monospace."
        headingFont: String
        "Body font: Inter, System UI, Georgia, Rounded or Monospace."
        bodyFont: String
        "Corner radius such as 8px, up to 24px."
        radius: String
    }

    "Colours, fonts, a logo and pictures read from a website, to start the store's brand."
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
        "The closest heading font the storefront ships."
        suggestedHeadingFont: String!
        "The closest body font the storefront ships."
        suggestedBodyFont: String!
        "A logo picture, if one was found. Add it with importAssetFromUrl before using it."
        logo: String
        "Pictures from the site, such as its share image. Add one with importAssetFromUrl before using it."
        images: [String!]!
    }

    extend type Query {
        "The store's brand."
        storeBrand: StoreBrand!
        "Owners only: reads a public website's colours, fonts, logo and pictures, to start the store's brand. Nothing is saved."
        brandKitFromWebsite("The public website address to read." url: String!): BrandKit!
    }

    extend type Mutation {
        "Owners only: changes the store's brand."
        updateStoreBrand("The brand fields to change." input: UpdateStoreBrandInput!): StoreBrand!
        "Owners only: adds a PNG, JPEG, WebP or GIF picture from a public web address to the store's Assets, such as the logo from brandKitFromWebsite."
        importAssetFromUrl(
            "The picture's public web address."
            url: String!
            "The asset's name; left out, it is taken from the address's file name."
            name: String
        ): Asset!
    }
`;

export const brandShopApiExtensions = gql`
    ${storeBrandType}

    extend type Query {
        "The store's brand, for the checkout and EndofSzn's standard storefront."
        storefrontBrand: StoreBrand!
    }
`;
