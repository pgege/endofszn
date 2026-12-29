---
name: set-the-brand
description: Use to set a store's logo, brand colours, fonts and corners (Settings > Brand), from the person's own website, photos they attach, or what they describe. Owners only.
metadata:
  title: Set the store's brand
  audiences: [merchant]
---

## What the brand is
Settings > Brand: a logo from the store's Assets, a primary colour (buttons, links, highlights), an optional accent colour, heading and body fonts (Inter, System UI, Georgia, Rounded or Monospace) and a corner radius (such as `8px`, up to 24). The checkout, order emails and EndofSzn's standard storefront use it, and new storefront designs start from it. A design that already exists keeps its own look.

```bash
eos store-brand --fields "logo { id preview } primary accent headingFont bodyFont radius"
```

## From the person's website

```bash
eos brand-kit-from-website --url https://harborgoods.com --fields "url name colors neutrals fonts suggestedHeadingFont suggestedBodyFont logo images"
```

Nothing is saved. Use the first of `colors` as `primary` and the second as `accent` unless the person says otherwise, and `suggestedHeadingFont` and `suggestedBodyFont` for the fonts.

To use the logo, add it to the store's Assets first:

```bash
eos assets import-from-url --url https://harborgoods.com/logo.png --name "Harbor Goods logo" --fields "id preview"
```

Only PNG, JPEG, WebP and GIF pictures work; for an SVG logo, ask the person to attach a PNG.

`eos brand-kit-from-website` reads the page's code, so it misses sites built by JavaScript and colours that only show on screen. Check it by looking: open the site with `eos browsers open` (desktop, then phone) and `eos browser-look … -q | view` (research-the-web). Trust what you see over the list: the header, buttons and links show the real brand colours, and the header shows the real logo. If the kit found little, take the colours and fonts from the screenshots and describe them to the person before saving.

## From photos in the chat
Look at them with `eos files get --id <id> -q | view` and read the palette and mood yourself. To use one as the logo, add it with `eos files promote --id <file id> --fields id` (see pictures-and-files).

## Save it

```bash
eos store-brands update --input '{"primary":"#1F4D3A","headingFont":"Georgia","logoId":"42"}' --fields "primary accent headingFont bodyFont radius logo { id }"
```

Leave a field out to keep it; `null` clears it, and a cleared field keeps EndofSzn's standard look. The person approves the change.

## Pitfalls
- A colour that reads badly on the page is shifted toward white or black on the storefront until it passes, so pick one close to the brand, not a pale tint.
- The brand only seeds new storefront designs. An existing design changes its look in its own code, on a change request (colour-and-contrast, typography).
