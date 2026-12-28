---
name: change-prices-and-stock
description: Use for changing prices, marking products up or down by a percentage, restocking or correcting stock counts, for one variant or many.
metadata:
  title: Change prices and stock
  audiences: [merchant]
---

## Find the variants

```graphql
query FindVariants {
  productVariants(options: { filter: { name: { contains: "tote" } }, take: 50 }) {
    totalItems
    items { id name sku price priceWithTax currencyCode stockOnHand product { id name } }
  }
}
```

Search by SKU with `filter: { sku: { contains: "HG-" } }`. All of one product's variants: `product(id: "4") { variants { id name sku price stockOnHand } }`.

## Change them

```graphql
mutation UpdateVariants($input: [UpdateProductVariantInput!]!) {
  updateProductVariants(input: $input) { id name sku price priceWithTax stockOnHand }
}
```

with `{ "input": [{ "id": "12", "price": 2900 }, { "id": "13", "stockOnHand": 40 }] }`.

- Prices are in minor units in the store's currency. They're before tax unless the store's prices include tax (`storeProfile { pricesIncludeTax }`).
- `stockOnHand` sets the count: to add 10 to 30, send 40.
- For a percentage, work out each new price, round to the cent, and give old and new prices in the change's description, such as "Lower all 5 Washed Logo Tee variants from $42.00 to $37.80".
- Change up to 50 variants in one call.

## Pitfalls
- Carts in progress pick up a new price at checkout.
- For a sale that ends on a date, or a coupon code, use the run-a-sale recipe instead of changing prices.
