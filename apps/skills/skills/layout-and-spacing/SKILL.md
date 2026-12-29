---
name: layout-and-spacing
description: Use when arranging sections and grids, setting widths and spacing, or when a page looks crowded, empty, misaligned or different from phone to desktop.
metadata:
  title: Layout and spacing
  audiences: [merchant]
---

## The grid
- Content sits in the `site` utility (a centred container up to `--container-site`, with side padding). Full-bleed sections put their background outside it and their content inside.
- Product grids: 2 columns on phones, 3–4 on desktop (`grid-cols-2 md:grid-cols-4 gap-4 md:gap-6`). Collection tiles: 1–2 on phones.
- Align to one left edge per section. Centre only short, important text.

## Spacing
- Use Tailwind's scale, in a small set of steps: sections `py-16 md:py-24`, groups `gap-6`–`gap-10`, related items `gap-2`–`gap-4`.
- More space between sections than within them, so the page reads as chunks.
- Don't fill space for its own sake: a section with one strong picture and a line can beat a crowded one.

## Rhythm down the page
Alternate dense and calm sections (a product row, then a story, then a grid). Start with what the store most wants shoppers to do, and put the products within the first two screens on a phone.

## Check
After pushing, look at both screens:

```bash
eos designs screenshot --artifact-id <id> --revision cr/<n> --path / --device phone -q | view
eos designs screenshot --artifact-id <id> --revision cr/<n> --path / --device desktop -q | view
```

The screenshot is the first screen only (390 by 844 on a phone, 1366 by 900 on a desktop); read the rest of the page in `app/routes/home.tsx` and its blocks, section by section, for widths, padding and the step after each section. Look for: sideways scrolling (never), crowded edges on phones, a hero taller than the screen hiding everything else, misaligned headings, and sections that end without a clear next step.
