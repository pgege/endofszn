---
name: mobile-first
description: Use when building or checking any storefront page - most shoppers are on phones, so design for a 390px screen first and grow to desktop.
metadata:
  title: Mobile first
  audiences: [merchant]
---

## Build small first
Write classes for the phone, then add `md:` and `lg:` for larger screens. After every push, look at the page on both screens: designed for the phone first, but not done until the desktop looks right too.

```bash
eos designs screenshot --artifact-id <id> --revision cr/<n> --path <path> --device phone -q | view
eos designs screenshot --artifact-id <id> --revision cr/<n> --path <path> --device desktop -q | view
```

The phone is 390 by 844 pixels, the desktop 1366 by 900. Each picture is the first screen: what most shoppers see first. When a layout changes at a breakpoint, look in between too: `--device tablet` (834×1194, where `md:` starts), `--device laptop` (1280×800), `--device wide` (1920×1080), or any size with `--width` and `--height` (`--device phone --width 360` for a small phone).

## On a phone
- The first screen shows what the store is and a way in: a headline and a button, or products. A hero taller than the screen hides everything.
- Tap targets at least 44px; spacing between links in menus and footers.
- No sideways scrolling, except deliberate rows that show there's more (a peeking next card).
- The header stays short; the cart and menu are always one tap away.
- Product pages: picture, name, price, options and Add to cart before anything else. Long descriptions go below.

## Check like a shopper
- Screenshots don't tap, scroll or hover. Read the code for what they can't show: `rg -n "hover:|group-hover" app` (anything shown only on hover needs another way in), tap targets (`h-11`/`min-h-11` or more, `p-3` on icon buttons), and `overflow-x` on rows.
- Below the first screen: read the page's route and blocks in order.
- Adding to the cart and the consent banner are tested on a phone and a desktop by the shopper journey check before going live (`eos designs check-version`, publish-a-design).
