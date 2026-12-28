---
name: manage-the-cart
description: Use to add something to the shopper's cart, change a quantity, remove an item, or say what's in the cart and what it costs.
metadata:
  title: Manage the cart
  audiences: [shopper]
---

## What's in it

```graphql
query Cart {
  activeOrder {
    code totalQuantity subTotalWithTax shippingWithTax totalWithTax currencyCode
    lines { id quantity linePriceWithTax productVariant { id name sku } }
  }
}
```

## Add

```graphql
mutation Add {
  addItemToOrder(productVariantId: "12", quantity: 1) {
    ... on Order { totalQuantity subTotalWithTax currencyCode lines { id quantity productVariant { name } } }
    ... on InsufficientStockError { quantityAvailable }
    ... on ErrorResult { errorCode message }
  }
}
```

- Add only once the shopper has confirmed the exact variant and quantity, unless they already said both.
- InsufficientStockError: offer the quantity that's available.

## Change or remove

```graphql
mutation Change {
  adjustOrderLine(orderLineId: "88", quantity: 2) {
    ... on Order { totalQuantity subTotalWithTax currencyCode }
    ... on ErrorResult { errorCode message }
  }
}
```

Remove a line with `removeOrderLine(orderLineId: "88")`, with the same result selection.

- After a change, say what changed and give the new subtotal. The shopper sees the cart update on the site straight away.
- Cart changes run without asking for approval.
