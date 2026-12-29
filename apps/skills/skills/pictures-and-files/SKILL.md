---
name: pictures-and-files
description: Use when the person attached a picture, PDF, spreadsheet or document, or wants a picture from the chat added to the store or to a product.
metadata:
  title: Pictures and files from the chat
  audiences: [merchant]
---

## Reading what was attached
- People attach pictures (PNG, JPEG, GIF, WebP), PDF, CSV, text, Markdown, Word and Excel files, and zip archives of them, up to 500 MB each. `eos files list` lists the chat's files with their ids.
- `eos files get --id <id>` saves a read-only copy in `~/files/`; `eos files get --id <id> -q | view` shows you a picture. Read, search and unpack anything else in your computer (work-with-files); to look at a PDF page, render it with `pdftoppm -png` and `view` it.

## Adding a picture to the store
Files stay in the chat until the person asks for one in the store, and so do pictures made or edited in the chat (make-and-edit-pictures). Then copy it into the media library, and put it on a product, variant or collection in the same step:

```graphql
mutation SavePicture($file: ID!, $product: ID) {
  saveAssistantFileAsAsset(id: $file, productId: $product, featured: true) { id name preview }
}
```

with `{ "file": "12", "product": "4" }`, which is `eos files promote --id 12 --product-id 4`. Leave out the item to only add it to Assets.

- `featured: true` makes it the main picture and first in the gallery; `false` adds it at the end. `variantId` and `collectionId` work the same way.
- Pictures and PDFs can be saved; spreadsheets and documents can't.
- Saving is a catalogue change and asks for approval; the card shows the picture.

## Rearranging a product's pictures

```graphql
mutation SetPictures($input: UpdateProductInput!) {
  updateProduct(input: $input) { id featuredAsset { id preview } assets { id } }
}
```

with `{ "input": { "id": "4", "featuredAssetId": "31", "assetIds": ["31", "30"] } }`.

- `assetIds` replaces the product's gallery, so read `product(id: "4") { assets { id } }` first and keep what it has.
- `featuredAssetId` is the picture shown first.
