---
name: cancel-or-refund-an-order
description: Use when the person wants to cancel an order or some of its items, or give a customer money back.
metadata:
  title: Cancel or refund an order
  audiences: [merchant]
---

## Read it first

```graphql
query OrderToRefund {
  order(id: "42") {
    code state totalWithTax currencyCode
    lines { id quantity linePriceWithTax productVariant { name } }
    payments { id state amount refunds { id total state } }
  }
}
```

Say what will happen in money before you change anything, such as "Refund $68.00 of $136.00 to the card".

## Cancel

```graphql
mutation Cancel($input: CancelOrderInput!) {
  cancelOrder(input: $input) {
    ... on Order { id code state }
    ... on ErrorResult { errorCode message }
  }
}
```

with `{ "input": { "orderId": "42", "reason": "Customer changed their mind" } }`.

- Add `"lines": [{ "orderLineId": "88", "quantity": 1 }]` to cancel only some items, and `"cancelShipping": true` to cancel the shipping charge too.
- Cancelling doesn't give money back: refund the payment as well.

## Refund

```graphql
mutation Refund($input: RefundOrderInput!) {
  refundOrder(input: $input) {
    ... on Refund { id state total }
    ... on ErrorResult { errorCode message }
  }
}
```

with `{ "input": { "paymentId": "31", "amount": 6800, "reason": "Damaged in transit" } }`.

- `amount` is in minor units, at most what's left on that payment after earlier refunds.
- A card payment's refund goes back to the shopper's card through Stripe. It can show `Pending` until Stripe finishes it, usually within seconds, and the shopper sees it in 5 to 10 days. A `Failed` refund gave nothing back: say why from the order's history.
- The refund also returns EndofSzn's share of its fee. Stripe keeps its processing fee.
- Refunds only happen here, from the order, so they're in the order's history and the activity log.
- An order that was never paid can't be refunded: cancel it instead.
- Shipped items can be refunded but not cancelled.
