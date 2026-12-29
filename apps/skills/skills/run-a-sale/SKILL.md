---
name: run-a-sale
description: Use for discounts that apply for a while or with a code - a percentage or amount off orders, products or a collection, free shipping, buy-x-get-y.
metadata:
  title: Run a sale or coupon code
  audiences: [merchant]
---

## What promotions can do
Read the store's conditions (when a promotion applies) and actions (what it does) first:

```bash
eos promotion-conditions list --fields "code description args { name type list required }"
eos promotion-actions list --fields "code description args { name type list required }"
```

Common ones:
- Actions: `order_percentage_discount` (discount, a percentage), `products_percentage_discount` (discount, productVariantIds), `free_shipping`.
- Conditions: `minimum_order_amount` (amount in minor units, taxInclusive).

## Create it

```bash
eos promotions create --input '{"enabled":true,"couponCode":"HARBOR10","startsAt":"2026-11-27T00:00:00Z","endsAt":"2026-11-30T23:59:59Z","translations":[{"languageCode":"en","name":"Black Friday 10% off"}],"conditions":[{"code":"minimum_order_amount","arguments":[{"name":"amount","value":"5000"},{"name":"taxInclusive","value":"false"}]}],"actions":[{"code":"order_percentage_discount","arguments":[{"name":"discount","value":"10"}]}]}' --fields "id name couponCode startsAt endsAt enabled"
```

It prints the promotion, or the error code and message.

- Argument values are strings; lists are JSON inside the string, such as `"[\"12\",\"13\"]"`.
- Leave out `couponCode` for a discount everyone gets without a code. A promotion needs a coupon code or at least one condition (otherwise `MISSING_CONDITIONS_ERROR`): for a sale on everything with no code, use `minimum_order_amount` with amount `"0"`.
- Dates are ISO 8601 in UTC. If the person didn't say when, ask with ask_user (this weekend, a week, until I stop it).

## See and stop

```bash
eos promotions list --take 20 --fields "id name couponCode enabled startsAt endsAt"
```

End one early with `eos promotions update --input '{"id":"3","enabled":false}'`.
