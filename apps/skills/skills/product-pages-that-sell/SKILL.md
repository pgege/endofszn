---
name: product-pages-that-sell
description: Use when designing or changing the product page - pictures, options, price, Add to cart, details and what comes below - so shoppers can choose and buy with confidence.
metadata:
  title: Product pages that sell
  audiences: [merchant]
---

## Above the fold on a phone
Picture, name, price, options and Add to cart, in that order. The shopper should be able to buy without scrolling past marketing.

## Pictures
- The product's own pictures, the first with `priority`; a swipeable row or thumbnails for the rest.
- Keep the ratio consistent across products.

## Options and price
- Options as visible choices (size chips, colour swatches) in a `radiogroup`, not hidden in a select, when there are under ten.
- Unavailable options look unavailable and say why ("sold out").
- The price updates with the chosen option and shows the store's currency; a sale shows both prices.

## Add to cart
- One primary button, full width on phones, using `useAddToCart()`; disabled while adding, then the cart opens or a clear confirmation appears.
- Never build checkout here: `useCheckout().start()` is for the cart.

## Below
Description (the product's own, through `RichText`), details and care, shipping and returns copy written in the block, then related products from the same collection. Keep `ProductJsonLd` and `Seo` (seo-for-storefronts).

## Check
- After pushing, look at a product with options and one without, on both screens:

```bash
eos product-variants list --take 20 --fields "sku product { slug } options { name }"
eos designs screenshot --artifact-id <id> --revision cr/<n> --path /products/<slug> --device phone -q | view
eos designs screenshot --artifact-id <id> --revision cr/<n> --path /products/<slug> --device desktop -q | view
```

- The phone screenshot is the first screen: picture, name, price, options and Add to cart should all be in it.
- Choosing an option and adding to the cart can't be clicked here. Read the block for it (the selected variant drives the price and the button, sold-out variants are disabled, the button is disabled while adding), then let the shopper journey check prove it: it adds to the cart on a product page on both screens before going live (`eos designs check-version`, publish-a-design).
