---
name: fulfil-an-order
description: Use when the person wants to ship or deliver an order, add a tracking code, or mark it delivered.
metadata:
  title: Fulfil and ship an order
  audiences: [merchant]
---

## Read the order

```bash
eos orders get --id 42 --fields "code state totalWithTax currencyCode lines { id quantity productVariant { name sku } } payments { id state amount method } fulfillments { id state carrier trackingNumber trackingUrl }"
```

Find it by its code with `eos orders list --filter '{"code":{"eq":"ABC123"}}' --fields "id code state"`.

- An order ships once its payment is settled (state PaymentSettled). A payment that's only Authorized needs `eos payments settle --id <payment id>` first.

## Ship it

```bash
eos fulfillments add-to-order --input '{"lines":[{"orderLineId":"88","quantity":1}],"handler":{"code":"endofszn-shipment","arguments":[{"name":"carrier","value":"ups"},{"name":"trackingNumber","value":"1Z999AA10123456784"}]}}' --fields "id state carrier trackingNumber trackingUrl"
```

It prints the fulfilment, or the error code and message (a handler's own message is in `fulfillmentHandlerError`).

- Every store ships with the one handler, `endofszn-shipment`. Ask which carrier and the tracking number if the person hasn't said.
- `carrier` is one of: `canada-post`, `purolator`, `usps`, `ups`, `fedex`, `dhl`, `royal-mail`, `own-delivery` (the store delivers it itself) or `other`.
- `trackingNumber` is the carrier's number, or for `other` a tracking link (`https://…`). Shoppers get a "Track your parcel" link from it: the carrier's page for the number, or the link itself. Check `trackingUrl` in the result.
- Ship every line in one fulfilment unless the person wants to send part of the order.

## Shipped, then delivered

```bash
eos fulfillments transition-to-state --id 15 --state Shipped --fields "id state"
```

Then `--state Delivered` once it arrives. The order moves to PartiallyShipped, Shipped and Delivered with its fulfilments.

- Marking it Shipped emails the shopper "on its way" with the carrier, tracking number and link; Delivered emails "was delivered". Both show on their order page. Tell the person before you do it. The store can switch either email off in its alert rules (`order-shipped`, `order-delivered`).
