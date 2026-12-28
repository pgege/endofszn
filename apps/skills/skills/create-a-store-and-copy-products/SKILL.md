---
name: create-a-store-and-copy-products
description: Use when the person wants a new store, or wants products from one of their stores in another, with their pictures.
metadata:
  title: Create a store and copy products into it
  audiences: [merchant]
---

## A new store

```graphql
mutation NewStore {
  createStore(input: { name: "Harbor Goods Outlet" }) { id code name storefrontUrl }
}
```

- The person owns it, with a warehouse and standard and express shipping. It takes card payments once the owner sets them up in Settings > Payments (see take-card-payments), and charges no tax until they add rates (see set-tax-rates). An account owns up to 10 stores.
- Work in it by passing its `code` as `store` to run_query and run_mutation. Your context still names the store selected in the dashboard, so say which store each step runs in.

## Copy products into another of the person's stores
1. Read the products in the store they're in now, with what you'll copy:

```graphql
query ProductsToCopy {
  products(options: { take: 50 }) {
    items {
      id name slug description enabled
      featuredAsset { id } assets { id }
      variants { name sku price stockOnHand }
    }
  }
}
```

2. Share all their pictures with the other store in one call, from the store they're in now. The other store's id comes from `createStore` or `me { channels { id code } }`.

```graphql
mutation SharePictures($input: AssignAssetsToChannelInput!) {
  assignAssetsToChannel(input: $input) { id }
}
```

with `{ "input": { "assetIds": ["7", "8"], "channelId": "12" } }`.

3. With `store` set to the other store's code, create each product (`createProduct` with its translations, `featuredAssetId` and `assetIds`) and then its variants (`createProductVariants` with productId, sku, price, stockOnHand and translations), as in the create-a-product recipe.

## Pitfalls
- Copies are separate products: changing one store's price doesn't change the other.
- Prices copy as the same amounts. If the other store sells in another currency, say so and ask before copying.
- Each store asks for its own approval; "Allow for this chat" in the new store covers the rest of the copying there.
