---
name: fulfil-an-order
description: Use when the person wants to ship or deliver an order, add a tracking code, or mark it delivered.
metadata:
  title: Fulfil and ship an order
  audiences: [merchant]
---

## Read the order

```graphql
query OrderToShip {
  order(id: "42") {
    code state totalWithTax currencyCode
    lines { id quantity productVariant { name sku } }
    payments { id state amount method }
    fulfillments { id state method trackingCode }
  }
}
```

Find it by its code with `orders(options: { filter: { code: { eq: "ABC123" } } }) { items { id code state } }`.

- An order ships once its payment is settled (state PaymentSettled). A payment that's only Authorized needs `settlePayment(id: "<payment id>")` first.

## Ship it

```graphql
mutation Ship($input: FulfillOrderInput!) {
  addFulfillmentToOrder(input: $input) {
    ... on Fulfillment { id state method trackingCode }
    ... on ErrorResult { errorCode message }
  }
}
```

with `{ "input": { "lines": [{ "orderLineId": "88", "quantity": 1 }], "handler": { "code": "manual-fulfillment", "arguments": [{ "name": "method", "value": "Courier" }, { "name": "trackingCode", "value": "1Z999AA10123456784" }] } } }`.

- Ship every line in one fulfilment unless the person wants to send part of the order.
- The store's handlers and their arguments: `fulfillmentHandlers { code args { name type } }`.

## Shipped, then delivered

```graphql
mutation MarkShipped {
  transitionFulfillmentToState(id: "15", state: "Shipped") {
    ... on Fulfillment { id state }
    ... on ErrorResult { errorCode message }
  }
}
```

Then `state: "Delivered"` once it arrives. The order moves to PartiallyShipped, Shipped and Delivered with its fulfilments.
