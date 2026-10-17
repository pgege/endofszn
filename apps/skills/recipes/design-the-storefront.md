---
name: design-the-storefront
title: Design the storefront
description: Use when the person wants their storefront designed or redesigned - the home page, header, footer, content pages and the sections under products - from a short brief, with three directions to choose from. Owners only.
audience: [merchant]
---

## What can be designed
A design is one JSON document, checked against the section library: `designSections { document sections { type label description schema } fonts }`. It has `tokens` (see design-brand-kit), `header` (logo, announcement, up to 6 links), `footer` (text, up to 12 links), `templates.home.sections` and `templates.product.sections` (shown under every product's details), `pages` (`/pages/<slug>`, each with sections) and `notes`. Sections are hero, featured-collection, collection-list, image-with-text, rich-text and catalog; each has a stable `id` (lowercase, dashes) and `settings`. EndofSzn keeps the checkout, the cart, account and order pages, and `/shop`.

## 1. Look before asking
Read the draft, the library and what the store sells:

```graphql
query DesignStart {
  storeDesign { document draft { id number } published { id number } }
  collections(options: { take: 20 }) { items { id name slug featuredAsset { id preview } } }
  products(options: { take: 20 }) { items { id name slug featuredAsset { id preview } } }
}
```

References use the store's own ids: `collection:7`, `asset:12`, `product:5`. Links are store paths (`/shop?collection=new-arrivals`, `/pages/story`) or full `https://` addresses.

## 2. A short brief
Ask at most four questions with ask_user, one at a time, each multiple choice, and take a skipped one as no preference. Good ones: the feeling (calm and editorial, bold and modern, warm and handmade), what to feature first (a collection, best sellers, the story), the brand source (their website, photos they'll attach, or pick for me), and must-have pages (our story, FAQ, shipping and returns). If they give a website or photos, set up the brand kit first (design-brand-kit).

## 3. Three directions
Save three drafts in a row, one per direction, each with a note naming it, and make a preview link for each:

```graphql
mutation SaveDraft($input: UpdateStoreDesignDraftInput!) {
  updateStoreDesignDraft(input: $input) { draft { id number changes } }
}
```

with `{ "input": { "document": { ... }, "baseRevisionId": "<the draft id you read>", "note": "Direction A: calm editorial" } }` (no `baseRevisionId` for a store's first design), then

```graphql
mutation PreviewLink($revisionId: ID) {
  createDesignPreviewLink(revisionId: $revisionId) { url revision { number } }
}
```

Make the directions really differ (layout, colour use, what leads), not three shades of one idea. Then ask which to build with ask_user, an option per direction, and put the preview links in your message. Approving the first draft once "for this chat" covers the rest of the drafts.

## 4. Build the chosen one
If the chosen direction isn't the newest draft, read it and save its document again as the newest draft:

```graphql
query Revision($id: ID!) {
  storeDesignRevision(id: $id) { id number document }
}
```

Then refine it with the person (edit-a-design-section), and show before and after: the Design page's "Before and after" view puts what shoppers see now beside the draft, and `compareStoreDesignRevisions(fromRevisionId, toRevisionId)` lists the changes in words. Before offering to publish, get the UI expert's review of the draft (review-the-storefront).

## Pitfalls
- Send the whole document on every save, starting from the latest `storeDesign.document`; a save on an older draft is refused so nothing is lost. Read again and redo the change.
- Keep section ids stable when editing, so the history and the activity log can say what changed.
- Never publish here. Publishing, scheduling and reverting are publish-a-design, and the person approves each one.
- Every heading, text and button label is shown as written; no markup, scripts or HTML.
