---
name: checkout-and-cart-settings
title: Checkout and cart settings
description: Use to change how the store's checkout or cart behaves - phone and company fields, wallets, the discount code field, order notes, the marketing box, policy links, support contact, the thank-you message, or the cart's options. Owners only.
audience: [merchant]
---

## What the store can and can't change
Every store uses EndofSzn's checkout and cart, with the store's name and brand. EndofSzn keeps the layout, the order of the sections, validation and legal text; stores choose the options below. A store design can link to the checkout and place the cart, but never rebuild them.

## Read the checkout settings

```graphql
query CheckoutSettings {
  storeCheckoutSettings {
    phone company marketingOptIn marketingOptInLabel wallets paymentLayout discountCode orderNotes
    refundPolicyUrl privacyPolicyUrl termsUrl shippingPolicyUrl supportEmail supportPhone thankYouMessage
  }
}
```

## Change the checkout settings

```graphql
mutation UpdateCheckout($input: UpdateStoreCheckoutSettingsInput!) {
  updateStoreCheckoutSettings(input: $input) { phone company wallets discountCode orderNotes refundPolicyUrl supportEmail }
}
```

with only what changes, such as `{ "input": { "phone": "REQUIRED", "refundPolicyUrl": "https://harborgoods.com/refunds" } }`.

- `phone` and `company` are `HIDDEN`, `OPTIONAL` or `REQUIRED`. Asking for less converts better: suggest `OPTIONAL` for phone unless the courier needs it.
- `discountCode` is `COLLAPSED` (behind a link, the default), `OPEN` or `HIDDEN`. An open field tempts shoppers to leave and look for codes.
- `wallets` shows Apple Pay, Google Pay and Link at the top when the shopper's device has them; keep it on.
- Links must be full addresses starting with `https://`. An empty string clears a link or contact detail.
- The marketing box is always unticked; its label is 1 to 120 characters.
- The change goes in the activity log, so tell the owner what you changed.
