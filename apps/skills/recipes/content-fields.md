---
name: content-fields
title: Content the merchant edits
description: Use when adding or changing words, pictures or links on the storefront - declaring them in app/content.ts so the merchant can edit them on the preview, and changing their values for the person.
audience: [builder]
---

## Declare it
Every word, picture and link a shopper sees and the merchant might change is a field in `app/content.ts`, grouped by block:

```ts
banner: {
  message: text({ label: 'Message', default: 'Free shipping over $100', max: 80 }),
  image: image({ label: 'Picture', alt: '' }),
  button: link({ title: 'Button', label: 'Shop now', to: '/collections/all' }),
  show: toggle({ label: 'Show the banner', default: true }),
},
```

Types: `text`, `longText` (paragraphs), `image`, `link`, `toggle`, and `list` for repeated items (questions, reviews, lookbook pictures) with `item` fields and `max`. Every field has a default except pictures, which stay empty until the person picks one.

## Draw it
```tsx
<Text field="banner.message" as="p" className="text-sm" />
<ContentImage field="banner.image" className="aspect-[3/2] w-full object-cover" sizes="100vw" />
<ContentLink field="banner.button" className="rounded-md bg-primary px-5 py-3 text-primary-foreground" />
const { banner } = useContent();
```

Use the components rather than reading values into plain JSX: they mark the element so the merchant can click it in edit mode. Read values with `useContent()` only for logic (a toggle, list lengths). Lint flags long text written straight into blocks.

## Change the values
The values live in the store, not the code. To change them for the person (a new headline, a picture they attached), read the design's draft content, change it, and save the whole draft back. The design's id is in `studio status`.

```graphql
query Content($design: String!) { studioDesignContent(design: $design) { draft draftRevision publishedRevision } }
```

```graphql
mutation SaveContent($design: String!, $values: JSON!, $base: Int) {
  updateStudioDesignContent(design: $design, values: $values, baseRevision: $base, message: "New hero headline") { draftRevision }
}
```

Send the whole draft with your change: fields you leave out go back to their defaults. Pass `draftRevision` as `baseRevision`, so a change the person made meanwhile is refused rather than overwritten; then read again and redo yours. The preview updates straight away; publishing the content (`publishStudioDesignContent`) is the person's call.

## Pictures
A field's picture is one of the store's assets: `{ "id": "12", "preview": "<asset preview url>" }`. Get one with importDesignImage (a public address) or saveAssistantFileAsAsset (a file attached in the chat), then set the field. Never put photos in the code.
