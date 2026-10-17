---
name: edit-a-design-section
title: Edit a part of the storefront design
description: Use when the person asks to change one part of their storefront design - a section they selected on the Design page, the header, the footer or the announcement - or to add, move or remove a section. Owners only.
audience: [merchant]
---

## What they selected
On the Design page the person can click part of the preview. Your context's page item then has kind `designSection` and an id `<area>/<section id>`: area `home`, `product`, `page:<slug>`, or `header`, `footer` and `announcement` for those parts. Its name says what it is, such as Hero “New season” on the home page. "This", "here" and "it" mean that part.

## Change it
1. Read the latest draft and, if you need a section's settings, the library:

```graphql
query DraftToEdit {
  storeDesign { document draft { id number } }
  designSections { sections { type label schema } }
}
```

2. Change only what was asked, in the section with that id (`templates.home.sections`, `templates.product.sections` or the page's `sections`), or in `header` / `footer`. Keep its `id`. To add a section, give it a new id; to move one, reorder the list.

3. Save the whole document with the draft's id:

```graphql
mutation SaveEdit($input: UpdateStoreDesignDraftInput!) {
  updateStoreDesignDraft(input: $input) { draft { id number changes } }
}
```

with `{ "input": { "document": { ... }, "baseRevisionId": "<draft id>", "note": "Shorter hero heading" } }`. The answer's `changes` says what changed, in words; tell the person, and that the Design page preview shows it.

## Pitfalls
- When you offer choices with ask_user, make every option a real change; the current text isn't one.
- Never make up contact details, policies or claims (an email address, a phone number, a returns period). Ask for them with ask_user; the person types their own under Other. A link can be a page on the store, an `https://` address or `mailto:` with an email address.
- A refused save names the problem and where, such as `templates.home.sections[0].settings.buttonLink: A button needs both a label and a link`. Fix that and save again.
- An image must be one of the store's assets (`asset:<id>`); add new ones as in design-brand-kit.
- This changes the draft only; shoppers see it after it's published (publish-a-design).
