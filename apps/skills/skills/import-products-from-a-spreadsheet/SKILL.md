---
name: import-products-from-a-spreadsheet
description: Use when the person attached a CSV or Excel file of products, prices or stock and wants them added to or updated in the store.
metadata:
  title: Import products from a spreadsheet
  audiences: [merchant]
---

## Read the file
The file is in the chat's files sandbox, whatever its size: work with it with `files_run` (work-with-files). Never paste the whole sheet into the chat.
1. Print each sheet's shape, its columns and 5 rows (`pd.read_excel('files/<name>', sheet_name=None)`, or `pd.read_csv`).
2. Work out which columns are the name, SKU, price, stock, description and options (size, colour). If a column's meaning isn't clear, ask with ask_user, offering the likely ones.
3. Check the rows in the sandbox: missing names or SKUs, prices that aren't numbers, duplicate SKUs. Tell the person how many rows are fine and which ones aren't (by row number), before changing anything.
4. Save the rows to import to `work/import.csv`, with the columns you mapped.

## New or existing
Look up the SKUs that already exist, in batches of up to 50 (print the next 50 SKUs from `work/import.csv` with files_run):

```graphql
query ExistingSkus {
  productVariants(options: { filter: { sku: { in: ["HG-TOTE-WAX-NAT", "HG-MUG-STONE"] } }, take: 50 }) {
    items { id sku name price stockOnHand product { id name } }
  }
}
```

- Existing SKUs: update their price or stock with `updateProductVariants` (see change-prices-and-stock).
- New SKUs: create the product and its variants (see create-a-product). Rows that share a product name are variants of one product.

## Photos
If the person also attached the photos (a zip, or the pictures themselves), match them to the rows by SKU or file name in the sandbox and add them after the products exist (work-with-files: "A zip of pictures"). An image column with file names tells you which photo goes where.

## Doing it
- Say the plan in numbers first ("Create 12 products and update 30 prices") and keep a running count.
- Prices in a spreadsheet are usually in major units: 68 or 68.00 becomes 6800.
- Work in batches of up to 50: print the next batch from `work/import.csv` as compact JSON with files_run, then send it with run_mutation. Keep the count of rows done in `work/` so a long import can carry on after a break.
- "Allow for this chat" on the first approval covers the rest of this store's catalogue changes.
- If a batch fails, stop, report which rows were done and which weren't, and ask how to go on.
