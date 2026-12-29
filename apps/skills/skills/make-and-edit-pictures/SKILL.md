---
name: make-and-edit-pictures
description: Use when the person wants a picture made or improved - product pictures, storefront photos, backgrounds, illustrations - or a picture cut out, given a new setting, extended, upscaled or changed.
metadata:
  title: Make and edit pictures
  audiences: [merchant]
---

## What you can do
Check `pictureAbilities { generate edits }` first: the platform may not offer every edit.
- generatePicture makes 1 to 3 pictures from a description: product pictures (when there's no photo yet, or for a styled shot), storefront photos (hero, lookbook, story), backgrounds, textures and illustrations.
- editPicture improves one picture, from the store's Assets (`assetId`) or this chat (`fileId`: attached, or made earlier):
  - REMOVE_BACKGROUND: a cut-out on transparency, for clean product shots.
  - NEW_BACKGROUND: keeps the product exactly as it is and gives it a new setting (`prompt`), for lifestyle shots.
  - EXTEND: a new shape (`aspectRatio`), such as a product shot widened into a 21:9 hero.
  - UPSCALE: four times larger, for pictures up to 1 megapixel that are small or soft.
  - REPLACE and RECOLOR: change what `find` describes into what `prompt` says, such as the same tee in forest green.
- Results stay in the chat as files. Nothing reaches the store until the person picks one.

## Look first
Before suggesting changes, look at the pictures: an asset's `picture { url }` is a copy you can see (4 per call), for example `product(id: "4") { featuredAsset { id name picture { url } } }`. Say what you see and what you'd change.

## Writing the prompt
- In English and concrete: the subject, setting, light, angle, style and colours, with the brand's colours from `storeBrand` or DESIGN.md.
- Shapes by where it goes: a hero 21:9 or 16:9, a story or lookbook 4:5, product pictures in the shape of the store's other product pictures (often 4:5 or 1:1).
- No words, logos or prices in a picture; text goes on the page.
- Never present a picture as a customer's photo, a review or the team.

## Making options
Make 1 to 3, look at each, and show the person the ones that work with a sentence each. Make more only when they ask: every picture counts toward the store's daily limit.

```graphql
mutation MakePictures($prompt: String!) {
  generatePicture(prompt: $prompt, aspectRatio: "4:5", count: 2) {
    file { id name }
    width
    height
    copy { url }
  }
}
```

```graphql
mutation NewSetting($asset: ID!, $prompt: String) {
  editPicture(source: { assetId: $asset }, edit: NEW_BACKGROUND, prompt: $prompt) {
    file { id name }
    copy { url }
  }
}
```

with `{ "asset": "31", "prompt": "on a light oak table in soft morning light" }`. Edits chain: pass a result's file id as `source: { fileId: "..." }` for the next one.

## Adding the one they pick
Add it in one step; that step asks for approval, and the card shows the picture:

```graphql
mutation AddPicture($file: ID!, $product: ID) {
  saveAssistantFileAsAsset(id: $file, productId: $product, featured: true) { id name preview }
}
```

- `featured: true` makes it the main picture; `false` adds it after the others. `variantId` and `collectionId` work the same way.
- For a storefront picture, save it without an item and use its `preview` path in the design (imagery).
- For the logo, save it, then follow set-the-brand.
- The original stays in Assets; say so, so the person knows they can switch back.

## When it fails
Say what happened in a sentence: the provider refused the description (describe it differently), it's busy (try again in a minute), the store reached its daily limit (tomorrow), or the edit isn't offered here.
