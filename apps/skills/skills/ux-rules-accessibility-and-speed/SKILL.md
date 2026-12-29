---
name: ux-rules-accessibility-and-speed
description: Use when reviewing a storefront - how to turn the go-live checks (accessibility, links) and the store's real-visit speed numbers into findings, with an id to cite for each rule and how severe each kind of failure is.
metadata:
  title: Rules for reading the fixed checks
  audiences: [merchant]
---

## Accessibility (WCAG 2.2 AA)
- **A11Y-1. Contrast.** axe `color-contrast` on the hero, buttons, prices or navigation is `major`; on decorative or footer text, `minor`. Suggest the token change (a darker primary, a scrim on the hero image).
- **A11Y-2. Images that carry meaning have alt text.** axe `image-alt` on an image-with-text or logo is `major`: suggest `alt` on the block's `Picture` or `Image`. Hero backgrounds are decorative and correctly have none.
- **A11Y-3. One h1, headings in order.** axe `page-has-heading-one` or `heading-order` is `minor` unless the page has no headings at all.
- **A11Y-4. Links and buttons have names.** axe `link-name` or `button-name` is `major`: screen reader users can't tell what they do.
- **A11Y-5. Tap targets.** axe `target-size` on navigation or add to cart is `major` on a phone.
- Any axe `critical` impact on the main path to buying is a `blocker`.

## Speed
The go-live checks don't measure speed, so speed findings rest on the store's real visits (`storefrontWebVitals`, with `eos api query`) or, without enough of them, on what the code shows.
- **PERF-1. LCP over 2.5 s on a phone** is `major`; over 4 s, a `blocker`. The usual cause in a design is a large hero image; suggest a smaller or simpler image, or moving it below a text hero.
- **PERF-2. CLS over 0.1** is `major`: something moves as the page loads. Name what moved if the code shows it (a picture without `aspect`, a banner inserted after load, an animated height).
- **PERF-3. Total Blocking Time over 200 ms** is `minor` for a design review: it's usually code, not design. Mention it without a design suggestion.
- **PERF-4. Real visits decide.** With 50 or more samples, `storefrontWebVitals` decides PERF-1 and PERF-2 (its 75th percentile against the same budgets), and INP over 200 ms on phones is `major`. Say the figures come from real shoppers.
- Without enough samples, a speed finding from the code alone (several `priority` pictures, a large package, a hero image without `sizes`) has `low` confidence.

## Links
- **LINK-1. A broken internal link** (a page that shows "not found") is `major` in the header or hero, `minor` in the footer. Suggest the right page or removing the link.
