---
name: import-products-from-a-spreadsheet
title: Import products from a spreadsheet
description: Use when the person attached a CSV or Excel file of products, prices or stock and wants them added to or updated in the store.
audience: [merchant]
---

## Read the file
1. Open it with `fetch_attachment(id)`; its id is under Referenced items.
2. Work out which columns are the name, SKU, price, stock, description and options (size, colour). If a column's meaning isn't clear, ask with ask_user, offering the likely ones.
3. Check the rows: missing names or SKUs, prices that aren't numbers, duplicate SKUs. Tell the person how many rows are fine and which ones aren't, before changing anything.

## New or existing
Look up the SKUs that already exist, in batches of up to 50:

```graphql
query ExistingSkus {
  productVariants(options: { filter: { sku: { in: ["HG-TOTE-WAX-NAT", "HG-MUG-STONE"] } }, take: 50 }) {
    items { id sku name price stockOnHand product { id name } }
  }
}
```

- Existing SKUs: update their price or stock with `updateProductVariants` (see change-prices-and-stock).
- New SKUs: create the product and its variants (see create-a-product). Rows that share a product name are variants of one product.

## Doing it
- Say the plan in numbers first ("Create 12 products and update 30 prices") and keep a running count.
- Prices in a spreadsheet are usually in major units: 68 or 68.00 becomes 6800.
- Send changes in batches of up to 50; "Allow for this chat" on the first approval covers the rest of this store's catalogue changes.
- If a batch fails, stop, report which rows were done and which weren't, and ask how to go on.
