---
name: add-a-page
description: Use when the person wants a new page - an about or story page, a size guide, shipping and returns, a lookbook or a landing page - or a new route on the storefront.
metadata:
  title: Add a page
  audiences: [merchant]
---

Work in the design's clone on a change request (storefront-code-rules).

## Content pages
Simple pages of text and pictures are route files: `app/routes/about.tsx` for `/about`, added to `app/routes.ts`, with the copy as plain text in the JSX. Pages without data are prerendered automatically. Link them from the header's `NAV` or the footer's `LINKS`.

## A new route
For a page with its own layout or data:
1. Write the route module in `app/routes/` (for example `size-guide.tsx`) with a default component, `Seo` with a title and description, and, if it loads data, `load` exported as both `loader` and `clientLoader = clientLoaderFor(load)`.
2. Register it in `app/routes.ts`: `route('size-guide', 'routes/size-guide.tsx')`, before the `*` route.
3. Only products and collections are prerendered from store data, and `react-router.config.ts` stays as it is, so give each page a static path (`guides/sizing`) rather than a dynamic segment (`guides/:slug`). `node_modules/@endofszn/storefront-kit/docs/react-router.md` covers routes and route modules.
4. Link to it, then `npm run typecheck && npm run lint && npm run build`: the build lists the pages it prerendered, so check yours is there (`ls build/client/size-guide`).
5. Commit, push, and look at it on both screens:

```bash
eos designs screenshot --artifact-id <id> --revision cr/<n> --path /size-guide --device phone -q | view
eos designs screenshot --artifact-id <id> --revision cr/<n> --path /size-guide --device desktop -q | view
```

## Every page
- One `h1`, a clear title in `Seo`, and a description that says what the page offers.
- Words as plain text in the JSX.
- Works on a phone first, with the main action visible.
- No made-up policies or facts: a returns page uses the store's real terms, which you ask for if they aren't in the store's details.
