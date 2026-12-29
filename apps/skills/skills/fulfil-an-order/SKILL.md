---
name: fulfil-an-order
description: Use when the person wants to ship or deliver an order, add a tracking code, or mark it delivered.
metadata:
  title: Fulfil and ship an order
  audiences: [merchant]
---

## Read the order

```bash
eos orders get --id 42 --fields "code state totalWithTax currencyCode lines { id quantity productVariant { name sku } } payments { id state amount method } fulfillments { id state method trackingCode }"
```

Find it by its code with `eos orders list --filter '{"code":{"eq":"ABC123"}}' --fields "id code state"`.

- An order ships once its payment is settled (state PaymentSettled). A payment that's only Authorized needs `eos payments settle --id <payment id>` first.

## Ship it

```bash
eos fulfillments add-to-order --input '{"lines":[{"orderLineId":"88","quantity":1}],"handler":{"code":"manual-fulfillment","arguments":[{"name":"method","value":"Courier"},{"name":"trackingCode","value":"1Z999AA10123456784"}]}}' --fields "id state method trackingCode"
```

It prints the fulfilment, or the error code and message.

- Ship every line in one fulfilment unless the person wants to send part of the order.
- The store's handlers and their arguments: `eos fulfillment-handlers list --fields "code args { name type }"`.

## Shipped, then delivered

```bash
eos fulfillments transition-to-state --id 15 --state Shipped --fields "id state"
```

Then `--state Delivered` once it arrives. The order moves to PartiallyShipped, Shipped and Delivered with its fulfilments.
