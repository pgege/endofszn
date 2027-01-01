---
name: import-products-from-a-spreadsheet
description: Use when the person attached a CSV or Excel file of products, prices or stock and wants them added to or updated in the store.
metadata:
  title: Import products from a spreadsheet
  audiences: [merchant]
---

## Read the file
Get a copy into your computer with `eos files get --id <id>` and work with it there, whatever its size (work-with-files). Never print the whole sheet.
1. Print each sheet's shape, its columns and 5 rows (`pd.read_excel('/home/agent/files/<id>-<name>', sheet_name=None)`, or `pd.read_csv`).
2. Work out which columns are the name, SKU, price, stock, description and options (size, colour). If a column's meaning isn't clear, ask with ask_user, offering the likely ones.
3. Check the rows with pandas: missing names or SKUs, prices that aren't numbers, duplicate SKUs. Tell the person how many rows are fine and which ones aren't (by row number), before changing anything.
4. Save the rows to import to `~/work/import.csv`, with the columns you mapped.

## New or existing
Look up the SKUs that already exist in one go, rather than batch by batch: `eos product-variants list --all --jsonl --fields "id sku name price stockOnHand product { id name }" > ~/work/variants.jsonl`, then match them to `~/work/import.csv` with pandas. For a few SKUs only:

```bash
eos product-variants list --filter '{"sku":{"in":["HG-TOTE-WAX-NAT","HG-MUG-STONE"]}}' --take 50 --fields "id sku name price stockOnHand product { id name }"
```

- Existing SKUs: update their price or stock with `eos product-variants update-many` (see change-prices-and-stock).
- New SKUs: create the product and its variants (see create-a-product). Rows that share a product name are variants of one product.

## Photos
If the person also attached the photos (a zip, or the pictures themselves), match them to the rows by SKU or file name in your computer and add them after the products exist (work-with-files: "A zip of pictures"). An image column with file names tells you which photo goes where.

## Doing it
- Say the plan in numbers first ("Create 12 products and update 30 prices") and keep a running count.
- Prices in a spreadsheet are usually in major units: 68 or 68.00 becomes 6800.
- Write each change into a file first (`~/work/updates.jsonl` for existing variants, one line per variant), check it (`head`, `wc -l`), then apply it in one command fed from the file (`eos product-variants update-many --from ~/work/updates.jsonl`), so the person is asked once. New products follow create-a-product with the matching eos commands; keep the count of rows done in `~/work/` so a long import can carry on after a break.
- A whole import (products, then their variants, then their pictures, then collections) is one approval when it's one command: prepare every file first (products.jsonl, variants.jsonl, pictures.jsonl), then chain the steps with `&&` in a single command, reading the ids each step creates from its `--json` output with `jq`. Don't split it into one approved command per step: each one stops and asks the person again.
- Promote each chat picture once and reuse its asset id for every product that shows it.
- "Allow for this chat" on the first approval covers the rest of this store's catalogue changes.
- If a batch fails, stop, report which rows were done and which weren't, and ask how to go on.
