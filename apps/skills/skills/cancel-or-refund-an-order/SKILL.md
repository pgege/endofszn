---
name: cancel-or-refund-an-order
description: Use when the person wants to cancel an order or some of its items, or give a customer money back.
metadata:
  title: Cancel or refund an order
  audiences: [merchant]
---

## Read it first

```bash
eos orders get --id 42 --fields "code state totalWithTax currencyCode lines { id quantity linePriceWithTax productVariant { name } } payments { id state amount refunds { id total state } }"
```

Say what will happen in money before you change anything, such as "Refund $68.00 of $136.00 to the card".

## Cancel

```bash
eos orders cancel --input '{"orderId":"42","reason":"Customer changed their mind"}' --fields "id code state"
```

It prints the order, or the error code and message.

- Add `"lines": [{ "orderLineId": "88", "quantity": 1 }]` to cancel only some items, and `"cancelShipping": true` to cancel the shipping charge too.
- Cancelling doesn't give money back: refund the payment as well.

## Refund

```bash
eos orders refund --input '{"paymentId":"31","amount":6800,"reason":"Damaged in transit"}' --fields "id state total"
```

- `amount` is in minor units, at most what's left on that payment after earlier refunds.
- A card payment's refund goes back to the shopper's card through Stripe. It can show `Pending` until Stripe finishes it, usually within seconds, and the shopper sees it in 5 to 10 days. A `Failed` refund gave nothing back: say why from the order's history.
- The refund also returns EndofSzn's share of its fee. Stripe keeps its processing fee.
- Refunds only happen here, from the order, so they're in the order's history and the activity log.
- An order that was never paid can't be refunded: cancel it instead.
- Shipped items can be refunded but not cancelled.
