---
name: colour-and-contrast
description: Use when choosing or changing the storefront's colours - the design tokens, accents, dark sections and states - and keeping every text readable.
metadata:
  title: Colour and contrast
  audiences: [merchant]
---

## Tokens, not classes
Colours are OKLCH tokens in `app/styles/app.css` with semantic names: `--background`, `--foreground`, `--primary` (buttons and links) with `--primary-hover` and `--primary-foreground`, `--muted` and `--muted-foreground`, `--accent`, `--highlight` (sale badges, small emphasis), `--inverse` for dark sections, `--border`, `--ring`. Change tokens, then use them through Tailwind (`bg-primary`, `text-muted-foreground`). Never write raw hex or rgb colours in blocks.

## Building a palette
- Start from the brand's main colour for `--primary`, then derive the rest by changing lightness, not hue: OKLCH makes that predictable (`oklch(L C H)`: lightness 0–1, chroma, hue).
- Neutrals carry most of the page. Warm a neutral slightly towards the brand's hue (small chroma, same hue) rather than using pure grey.
- One accent, used sparingly: a badge, a link underline, one section.

## Contrast
- Text needs 4.5:1 against its background (3:1 for text 24px and up, or 18.66px bold). Buttons' text against the button too.
- Check with `studio inspect e14`: it reports the ratio against the real background behind the element. axe in `studio check` and `studio audit` catches the rest.
- Muted text on muted backgrounds, light text over photos and coloured text on coloured sections fail most often. Over photos, add a scrim (`bg-black/40`) or put text beside the picture.

## Dark sections
Use `bg-inverse text-inverse-foreground` for a dark band. Check links and buttons inside it have their own readable colours.
