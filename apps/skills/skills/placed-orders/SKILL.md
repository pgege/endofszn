---
name: placed-orders
description: Use when the shopper asks about an order they've placed - its status, what was in it, or when it ships.
metadata:
  title: Placed orders
  audiences: [shopper]
---

## Their orders

```graphql
query MyOrders {
  activeCustomer {
    orders(options: { filter: { active: { eq: false } }, sort: { orderPlacedAt: DESC }, take: 5 }) {
      items { code state orderPlacedAt totalWithTax currencyCode }
    }
  }
}
```

The open cart is an active order, so it's left out.

## One order

```graphql
query MyOrder {
  orderByCode(code: "ABC123") {
    code state orderPlacedAt totalWithTax currencyCode
    lines { quantity linePriceWithTax productVariant { name } }
    fulfillments { state carrier trackingNumber trackingUrl }
  }
}
```

- Say the state in plain words: PaymentSettled is "paid, getting ready to ship", Shipped and Delivered as they are, Cancelled as cancelled.
- Give the carrier and tracking number when there are, with the `trackingUrl` link to follow the parcel.
- You can't change, cancel or refund a placed order: tell the shopper to contact the store.
