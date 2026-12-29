---
name: checkout-help
description: Use when the shopper asks how to check out, what shipping costs, which payment methods there are, or why they can't pay.
metadata:
  title: Checkout help
  audiences: [shopper]
---

## What you can and can't do
- You can't check out or take payment. Point the shopper to the checkout page: the cart button on the site.
- Shoppers don't need an account: they can check out as a guest with their email, or sign in from the checkout page. A guest's confirmation email links to their order, and "Find my order" on the site opens it again with the order number and that email.
- Orders placed as a guest don't show in an account made later with the same email.

## Shipping and payment options
Once the cart has items and a shipping address, read the options:

```graphql
query CheckoutOptions {
  eligibleShippingMethods { id name description priceWithTax }
  eligiblePaymentMethods { id name description isEligible eligibilityMessage }
}
```

- Prices are in minor units in the store's currency; say them in major units.
- Tax and shipping are added at checkout, so the cart's subtotal is before shipping. Tax depends on the shipping address: in the US and Canada, the state or province they choose.
- Without an address, say the costs show at checkout once they've entered one.
- Shoppers pay by card on the checkout page. A store that hasn't finished setting up card payments can't take payment yet.

## When something's wrong
- Out of stock at checkout: see sizes-colours-and-stock for alternatives.
- A payment that fails: the shopper should try again or another card; you can't see or retry payments. Their bank may ask them to confirm the payment in a pop-up.
- An order showing "Payment processing": the bank is still confirming it; the order page updates when it's done.
