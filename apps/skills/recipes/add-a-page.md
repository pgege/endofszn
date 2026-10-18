---
name: add-a-page
title: Add a page
description: Use when the person wants a new page - an about or story page, a size guide, shipping and returns, a lookbook or a landing page - or a new route on the storefront.
audience: [merchant]
---

## Content pages
Simple pages of text and pictures are route files: `app/routes/about.tsx` for `/about`, added to `app/routes.ts`, with the copy as plain text in the JSX so the person can edit it on the preview. Pages without data are prerendered automatically. Link them from the header's `NAV` or the footer's `LINKS`.

## A new route
For a page with its own layout or data:
1. Write the route module in `app/routes/` (for example `size-guide.tsx`) with a default component, `Seo` with a title and description, and, if it loads data, `load` exported as both `loader` and `clientLoader = clientLoaderFor(load)`.
2. Register it in `app/routes.ts`: `route('size-guide', 'routes/size-guide.tsx')`, before the `*` route.
3. If it has a dynamic segment (`guides/:slug`), only products and collections are prerendered from store data; ask before adding anything to `react-router.config.ts`, which is protected.
4. Link to it, then `studio open /size-guide --phone` and check it.

## Every page
- One `h1`, a clear title in `Seo`, and a description that says what the page offers.
- Words as plain text in the JSX.
- Works on a phone first, with the main action visible.
- No made-up policies or facts: a returns page uses the store's real terms, which you ask for if they aren't in the store's details.
