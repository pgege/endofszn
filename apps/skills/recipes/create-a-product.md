---
name: create-a-product
title: Create a product
description: Use when the person wants a new product, with its sizes or colours, prices, stock and pictures.
audience: [merchant]
---

## Before you start
- Check the product doesn't exist yet: `products(options: { filter: { name: { contains: "tote" } } }) { items { id name } }`.
- You need a name, a description, the price, the starting stock and a SKU for each variant. Ask only for what the person hasn't given; offer a SKU built from the store's existing ones (read a few variants' SKUs first) or from the name.
- Prices are in minor units in the store's currency: $68.00 is 6800.

## A product with one variant
1. Create the product. The slug is the name in lowercase with hyphens.

```graphql
mutation CreateProduct($input: CreateProductInput!) {
  createProduct(input: $input) { id name slug enabled }
}
```

with `{ "input": { "enabled": true, "translations": [{ "languageCode": "en", "name": "Waxed Canvas Harbor Tote", "slug": "waxed-canvas-harbor-tote", "description": "Our everyday carry..." }] } }`.

2. Create its variant, with the price and stock:

```graphql
mutation CreateVariants($input: [CreateProductVariantInput!]!) {
  createProductVariants(input: $input) { id name sku price priceWithTax stockOnHand }
}
```

with `{ "input": [{ "productId": "<product id>", "sku": "HG-TOTE-WAX-NAT", "price": 6800, "stockOnHand": 24, "translations": [{ "languageCode": "en", "name": "Waxed Canvas Harbor Tote" }] }] }`.

## Sizes and colours
1. Create one option group per kind of choice, with its options:

```graphql
mutation CreateOptionGroup($input: CreateProductOptionGroupInput!) {
  createProductOptionGroup(input: $input) { id code options { id code name } }
}
```

with `{ "input": { "code": "tote-size", "translations": [{ "languageCode": "en", "name": "Size" }], "options": [{ "code": "small", "translations": [{ "languageCode": "en", "name": "Small" }] }, { "code": "large", "translations": [{ "languageCode": "en", "name": "Large" }] }] } }`.

2. Add the group to the product:

```graphql
mutation AddOptionGroup {
  addOptionGroupToProduct(productId: "4", optionGroupId: "9") { id optionGroups { id name } }
}
```

3. Create one variant per combination, each with its `optionIds`, its own SKU (HG-TOTE-WAX-NAT-S, HG-TOTE-WAX-NAT-L) and price, in one `createProductVariants` call.

## Pictures
Pictures the person attached in this chat: save each one with `saveAssistantFileAsAsset` (see the pictures-and-files recipe), then set them on the product:

```graphql
mutation SetPictures($input: UpdateProductInput!) {
  updateProduct(input: $input) { id featuredAsset { id preview } assets { id } }
}
```

with `{ "input": { "id": "<product id>", "featuredAssetId": "<asset id>", "assetIds": ["<asset id>", "<asset id>"] } }`. `assetIds` replaces the whole gallery, so include any pictures it already has.

## Finish
- Each step asks the person for approval. "Allow for this chat" on the first one covers the rest of this store's catalogue changes.
- Then give the product's name, price and stock, and its page: /products/<id>.
