---
name: pictures-and-files
title: Pictures and files from the chat
description: Use when the person attached a picture, PDF, spreadsheet or document, or wants a picture from the chat added to the store or to a product.
audience: [merchant]
---

## Reading what was attached
- Files the person attached in this chat are listed under Referenced items, each with its id.
- You see a file on the turn it's attached. On later turns, `fetch_attachment(id)` opens it again.
- Pictures are PNG, JPEG, GIF or WebP up to 3.75 MB; documents are PDF, CSV, text, Markdown, Word and Excel up to 4.5 MB.

## Adding a picture to the store
Files stay in the chat until the person asks for one in the store. Then copy it into the media library:

```graphql
mutation SavePicture {
  saveAssistantFileAsAsset(id: "12") { id name preview }
}
```

Pictures and PDFs can be saved; spreadsheets and documents can't.

## Putting it on a product

```graphql
mutation SetPicture($input: UpdateProductInput!) {
  updateProduct(input: $input) { id featuredAsset { id preview } assets { id } }
}
```

with `{ "input": { "id": "4", "featuredAssetId": "31", "assetIds": ["31", "30"] } }`.

- `assetIds` replaces the product's gallery, so read `product(id: "4") { assets { id } }` first and keep what it has.
- `featuredAssetId` is the picture shown first.
- Saving and attaching are catalogue changes and ask for approval; "Allow for this chat" covers both.
