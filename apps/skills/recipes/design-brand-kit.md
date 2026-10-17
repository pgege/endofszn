---
name: design-brand-kit
title: Set up the brand kit
description: Use to set a store's brand colours, fonts, corners and logo, from the person's own website, photos they attach, or what they describe. Owners only.
audience: [merchant]
---

## What the brand kit is
The design's `tokens` (DTCG): `color.primary` (buttons, links, highlights), optional `color.background` and `color.text` (set both, at least 4.5:1 apart, to fix the colour scheme; leave them out to follow the shopper's light or dark mode), `font.heading` and `font.body` (one of the fonts in `designSections { fonts }`), `radius.base` (such as `"8px"`, up to 24), and `header.logo`. The storefront, the checkout and the confirmation email all use them.

## From the person's website

```graphql
query ReadBrand($url: String!) {
  brandKitFromWebsite(url: $url) { url name description colors neutrals fonts suggestedHeadingFont suggestedBodyFont logo images }
}
```

with `{ "url": "https://harborgoods.com" }`. Nothing is saved. Use the first of `colors` as `primary` unless the person says otherwise, `suggestedHeadingFont` and `suggestedBodyFont` for the fonts, and a dark or tinted first neutral with a light one as background and text only when the site clearly uses them.

To use the logo or a picture, add it to the store first, then refer to it as `asset:<id>`:

```graphql
mutation ImportLogo($url: String!, $name: String) {
  importDesignImage(url: $url, name: $name) { id preview }
}
```

with `{ "url": "https://harborgoods.com/logo.png", "name": "Harbor Goods logo" }`. Only PNG, JPEG, WebP and GIF pictures work; for an SVG logo, ask the person to attach a PNG.

## From photos in the chat
Open them with fetch_attachment and read the palette and mood yourself. To use one on the storefront, add it to the store with `saveAssistantFileAsAsset(id: "<file id>") { id }` (see pictures-and-files), then refer to it as `asset:<id>`.

## Save it in the draft
Read the draft, change only `tokens` (and `header.logo`), then save the whole document as in design-the-storefront:

```graphql
query DesignDraft {
  storeDesign { document draft { id number } }
}
```

Note the source in `notes`, such as "Brand from harborgoods.com: deep green, Georgia headings". Then make a preview link (createDesignPreviewLink) and share it. Don't publish; that's publish-a-design, and the person approves it.

## Pitfalls
- A colour that reads badly on the page is shifted toward white or black on the storefront until it passes, so pick one close to the brand, not a pale tint.
- Background and text go together; set neither unless the brand really is a fixed colour scheme.
