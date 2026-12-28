---
name: mobile-first
description: Use when building or checking any storefront page - most shoppers are on phones, so design for a 390px screen first and grow to desktop.
metadata:
  title: Mobile first
  audiences: [merchant]
---

## Build small first
Write classes for the phone, then add `md:` and `lg:` for larger screens. Check every change with `studio open <path> --phone --desktop --screenshot`: designed for the phone first, but not done until the desktop looks right too.

## On a phone
- The first screen shows what the store is and a way in: a headline and a button, or products. A hero taller than the screen hides everything.
- Tap targets at least 44px; spacing between links in menus and footers.
- No sideways scrolling, except deliberate rows that show there's more (a peeking next card).
- The header stays short; the cart and menu are always one tap away.
- Product pages: picture, name, price, options and Add to cart before anything else. Long descriptions go below.

## Check like a shopper
- `studio open /products/<slug> --phone`, `studio select "Size" M`, `studio click "Add to cart"`: the result says what changed.
- `studio scroll bottom` on the home page, with `--screenshot` to see the end of the page.
- `studio hover` refuses on phones on purpose: nothing should depend on hover.
- The outline marks where the phone screen ends; key content above that line is what most shoppers see first.
