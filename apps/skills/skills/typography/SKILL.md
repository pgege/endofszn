---
name: typography
description: Use when choosing or changing the storefront's fonts, sizes, weights, line lengths and headline styles.
metadata:
  title: Typography
  audiences: [merchant]
---

## Fonts
- Two families at most: a display face for headlines and a text face for everything else. The template ships Space Grotesk and Inter through `@fontsource-variable`; other families can be installed the same way (add-a-package) and imported at the top of `app/styles/app.css`.
- Set them in the theme: `--font-display` and `--font-sans`. Headlines use `font-display` through the base styles.
- Prefer variable fonts and two to three weights.

## Scale
- Headlines: the hero uses `text-display` (fluid, up to about 96px on desktop) or `text-5xl`–`text-7xl`; section titles `text-2xl`–`text-4xl`; body `text-base` or `text-lg`.
- Tight leading for big headlines (`leading-none`, `tracking-tight`), comfortable leading for text (`leading-relaxed`).
- Line length 45–75 characters for paragraphs: `max-w-prose` or `max-w-xl`.
- Phones: check the hero headline wraps well on a 390px screen; long words may need a smaller size or `text-balance`.

## Details
- Uppercase only for short labels, with wide tracking (`tracking-widest text-xs`).
- Prices in the text face, tabular figures if they line up in a column (`tabular-nums`).
- Contrast still applies to light weights and small sizes; thin grey text fails easily.
