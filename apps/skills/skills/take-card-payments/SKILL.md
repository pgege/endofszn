---
name: take-card-payments
description: Use when the person asks whether the store can take card payments, how to set them up, about payouts, Stripe, platform fees, or why shoppers can't pay by card. Owners only.
metadata:
  title: Take card payments
  audiences: [merchant]
---

## What you can and can't do
- You can read where the store is with card payments. You can't set them up: the owner signs up with Stripe themselves in Settings > Payments, with their business and bank details. Stripe may text them a code before showing or changing bank details.
- Refunds happen from the order (see cancel-or-refund-an-order), never in Stripe.

## Read the status

```graphql
query StorePayments {
  storePayments(refresh: true) {
    configured status canTakeCards canReceivePayouts requirementsDue
    platformFee { enabled percentBps fixedMinor }
  }
}
```

- `configured` false: card payments aren't available on EndofSzn yet, so no store can set them up. Nothing to do in the store.
- `NOT_STARTED`: point the owner to Settings > Payments and "Set up payments".
- `ACTION_NEEDED`: Stripe needs more details (`requirementsDue` of them). The owner finishes them in Settings > Payments.
- `IN_REVIEW`: Stripe is checking the details, usually for a few minutes.
- `LIVE`: shoppers can pay by card. When `canReceivePayouts` is false, payments work and wait in the store's Stripe balance until the owner adds a bank account under Payouts in Settings > Payments.
- Setting up asks the owner whether they sell as themselves or as a registered business, fills in their name and email from EndofSzn, the state from the store's selling region and a product description from its products, uses the store name on shoppers' card statements, and leaves the bank account for later. Setting up payments after adding products gives Stripe a better description.
- `REJECTED`: Stripe turned the account down; the store can't take card payments.
- Only owners can read this; for staff it's refused.

## Fees
- `platformFee` is EndofSzn's share of each card payment: `percentBps` in basis points (250 is 2.5%) plus `fixedMinor` in the currency's smallest unit. Only EndofSzn can change it. Stripe's own processing fees also come out of each payment.
- A refund returns the matching share of EndofSzn's fee.
