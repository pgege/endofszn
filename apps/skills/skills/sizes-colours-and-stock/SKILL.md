---
name: sizes-colours-and-stock
description: Use when the shopper asks about a product's sizes, colours or other options, whether something is in stock, or which variant to pick.
metadata:
  title: Sizes, colours and stock
  audiences: [shopper]
---

## Read the product

```graphql
query Product {
  product(slug: "waxed-canvas-harbor-tote") {
    name slug description
    featuredAsset { preview }
    variants {
      id name sku priceWithTax currencyCode stockLevel
      options { name group { name } }
    }
  }
}
```

- `stockLevel` is IN_STOCK, LOW_STOCK or OUT_OF_STOCK; say low stock plainly ("only a few left").
- Group the variants by their options when you list them: "Small or Large, in Natural or Navy".

## Picking one
- If the shopper hasn't said which size or colour, ask with ask_user, offering only the variants that are in stock.
- Out of stock: say so, and offer another size or colour that's in stock, or a similar product.
- The description may have sizing or care notes; quote them rather than guessing.
