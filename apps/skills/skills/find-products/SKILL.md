---
name: find-products
description: Use when the shopper is looking for something - by name, kind, price or collection - or asks what the store sells.
metadata:
  title: Find products
  audiences: [shopper]
---

## Search

```graphql
query Search {
  search(input: { term: "tote", groupByProduct: true, take: 10 }) {
    totalItems
    items {
      productName slug currencyCode inStock
      productAsset { preview }
      priceWithTax { ... on PriceRange { min max } ... on SinglePrice { value } }
    }
  }
}
```

- Keep these fields: the shopper sees the results as product cards with their pictures.
- Under a price: add `priceRangeWithTax: { min: 0, max: 5000 }` to the input (minor units).
- Nothing found: try a broader word or a synonym once, then say what the store has instead.

## Browse by collection

```graphql
query Collections {
  collections(options: { topLevelOnly: true }) { items { name slug } }
}
```

Products in one: `search(input: { collectionSlug: "bags", groupByProduct: true, take: 10 })`.

## Recommending
- Read the product before suggesting a size or colour (see sizes-colours-and-stock).
- Never invent a product, price or stock level: everything comes from the tools.
