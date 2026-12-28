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
Look at it with `studio open /products/<slug> --phone --desktop --screenshot`. Then, on the phone (`studio open /products/<slug> --phone`), choose an option with `studio select`, `studio click "Add to cart"`, and confirm the result shows the cart opened. Save it as a flow (`studio flow save add-to-cart`) so every version check repeats it.
