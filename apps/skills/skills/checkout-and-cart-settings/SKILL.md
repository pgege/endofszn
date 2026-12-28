---
name: checkout-and-cart-settings
description: Use to change how the store's checkout or cart behaves - phone and company fields, wallets, the discount code field, order notes, the marketing box, policy links, support contact, the thank-you message, or the cart's options. Owners only.
metadata:
  title: Checkout and cart settings
  audiences: [merchant]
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

## Read the cart settings

```graphql
query CartSettings {
  storeCartSettings {
    mode onAdd freeShippingThresholds { currencyCode amount } addOnSource addOnCollectionId addOnProductIds addOnMax addOnLabel
    wallets discountCode orderNotes trustLine emptyCartLinks { label url }
  }
}
```

## Change the cart settings

```graphql
mutation UpdateCart($input: UpdateStoreCartSettingsInput!) {
  updateStoreCartSettings(input: $input) { mode onAdd freeShippingThresholds { currencyCode amount } addOnSource addOnMax trustLine }
}
```

with only what changes, such as `{ "input": { "freeShippingThresholds": [{ "currencyCode": "USD", "amount": 7500 }], "addOnSource": "RELATED" } }`.

- `mode` is `BOTH` (a drawer with a link to the cart page, the default), `DRAWER` or `PAGE`. `onAdd` is `OPEN_DRAWER`, `NOTICE` or `NOTHING`; with `PAGE` there is no drawer, so `OPEN_DRAWER` shows the notice.
- Free-shipping amounts are in minor units (`7500` is $75.00), one per currency, and replace the whole list; an empty list hides the bar. Use the amount of the store's free-shipping promotion, so the bar never promises what checkout doesn't give.
- `addOnSource` is `NONE`, `RELATED` (from the collections of what's in the cart), `COLLECTION` (needs `addOnCollectionId`) or `CHOSEN` (needs 1 to 3 `addOnProductIds`). `addOnMax` is 1 to 3. Look up the collection or products first; anything already in the cart is never offered.
- The cart's `discountCode` and `orderNotes` are on or off, separate from the checkout's settings. `trustLine` is one short line under the checkout button, such as free returns.
- `emptyCartLinks` are up to 4 `{ "label", "url" }` links shown in an empty cart; each url is a store page starting with `/` or a full `https://` address.
