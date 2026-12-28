---
name: run-a-sale
description: Use for discounts that apply for a while or with a code - a percentage or amount off orders, products or a collection, free shipping, buy-x-get-y.
metadata:
  title: Run a sale or coupon code
  audiences: [merchant]
---

## What promotions can do
Read the store's conditions (when a promotion applies) and actions (what it does) first:

```graphql
query PromotionParts {
  promotionConditions { code description args { name type list required } }
  promotionActions { code description args { name type list required } }
}
```

Common ones:
- Actions: `order_percentage_discount` (discount, a percentage), `products_percentage_discount` (discount, productVariantIds), `free_shipping`.
- Conditions: `minimum_order_amount` (amount in minor units, taxInclusive).

## Create it

```graphql
mutation CreatePromotion($input: CreatePromotionInput!) {
  createPromotion(input: $input) {
    ... on Promotion { id name couponCode startsAt endsAt enabled }
    ... on ErrorResult { errorCode message }
  }
}
```

with `{ "input": { "enabled": true, "couponCode": "HARBOR10", "startsAt": "2026-11-27T00:00:00Z", "endsAt": "2026-11-30T23:59:59Z", "translations": [{ "languageCode": "en", "name": "Black Friday 10% off" }], "conditions": [{ "code": "minimum_order_amount", "arguments": [{ "name": "amount", "value": "5000" }, { "name": "taxInclusive", "value": "false" }] }], "actions": [{ "code": "order_percentage_discount", "arguments": [{ "name": "discount", "value": "10" }] }] } }`.

- Argument values are strings; lists are JSON inside the string, such as `"[\"12\",\"13\"]"`.
- Leave out `couponCode` for a discount everyone gets without a code. A promotion needs a coupon code or at least one condition (otherwise `MISSING_CONDITIONS_ERROR`): for a sale on everything with no code, use `minimum_order_amount` with amount `"0"`.
- In the computer: `eos promotions create --input '<the input above>' --fields "id name enabled startsAt endsAt"`.
- Dates are ISO 8601 in UTC. If the person didn't say when, ask with ask_user (this weekend, a week, until I stop it).

## See and stop

```graphql
query Promotions {
  promotions(options: { take: 20 }) { items { id name couponCode enabled startsAt endsAt } }
}
```

End one early with `updatePromotion(input: { id: "3", enabled: false })`.
