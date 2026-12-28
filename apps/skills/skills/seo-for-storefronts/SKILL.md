---
name: seo-for-storefronts
description: Use when working on how the storefront appears in search and when shared - page titles, descriptions, headings, structured data, image alt text, links and speed.
metadata:
  title: SEO for storefronts
  audiences: [merchant]
---

## What's already done
Every page is prerendered as static HTML, so search engines see the full page. The kit's `Seo` writes the title, description, canonical link and social tags; `ProductJsonLd` adds product structured data with price and stock; deployments write the sitemap and robots file.

## On every page
- `Seo` with a specific title ("Washed Logo Tee | Northside Streetwear", not "Product") and a description of about 150 characters that says what the shopper gets.
- One `h1` that matches the page's purpose, then `h2`s for sections, in order.
- Links with words that say where they go ("Shop outerwear", not "Click here").
- Alt text on pictures that carry meaning, from the product or what the picture shows; decorative pictures get `alt=""`.

## Products and collections
- Product pages keep `ProductJsonLd` and show price, availability and options as text.
- Collection pages say what's in them in a sentence near the top, from the collection's description.
- Never hide text for search engines or stuff keywords.

## Speed is SEO
- Only the hero image gets `priority`; everything else lazy-loads through `Image` and `Picture`.
- Keep fonts to two families and avoid large packages (add-a-package).
- Nothing measures speed before publishing, so keep to these rules in the code; after going live, the store's real-visit numbers (`storefrontWebVitals`, with `eos api query`) show Largest Contentful Paint and layout shift against the budgets (2.5 s, 0.1).
- The SEO review in the go-live checks (`eos designs check-version`, publish-a-design) flags pages without a title, description, canonical link or product structured data.
