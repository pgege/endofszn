---
name: work-with-files
description: Use when the person attached a file of any size - PDF, spreadsheet, Word, CSV, pictures, a zip of them - or a file is too large to show you whole. Read, search, check, convert or analyse it with files_run in the chat's files sandbox.
metadata:
  title: Work with attached files
  audiences: [merchant]
---

## Where things are
`files_run(command)` runs bash in this chat's files sandbox, a machine with no internet and no access to the store.
- `files/` holds every file attached to this chat, under its name, made safe for a shell (spaces kept). Start with `ls -lh files`.
- `work/` keeps anything you save between commands, such as a cleaned table.
- `output/` is for files to give back: up to 100 files and 1 GB a command (anything beyond waits in `output/` for the next one). They become chat files and move to `files/`. Pictures written there (a rendered page, a chart) are shown to you, four at most.
- Each command has 45 seconds. Save results to `work/` and continue in steps rather than redoing a slow read.
- Never print a whole large file. Print counts, columns, a few rows, the lines that match. You read everything you print.

## First look
- Any PDF, Word, Excel or CSV as text: `markitdown "files/<name>" | head -200`. Use `wc -c`, `grep -n` and `sed -n '200,400p'` on its output for more.
- A PDF's pages:

```bash
python3 - <<'EOF'
import pdfplumber
with pdfplumber.open('files/Menu.pdf') as pdf:
    print(len(pdf.pages), 'pages')
    for number, page in enumerate(pdf.pages, 1):
        print(number, (page.extract_text() or '').replace('\n', ' ')[:90])
EOF
```

- A spreadsheet's sheets and columns:

```bash
python3 - <<'EOF'
import pandas as pd
for name, frame in pd.read_excel('files/catalog.xlsx', sheet_name=None).items():
    print(name, frame.shape, list(frame.columns))
    print(frame.head(5).to_string())
EOF
```

## Finding things
- In a PDF: loop over `pdf.pages`, and print the page numbers whose text contains what you need, in lowercase.
- In a table: filter with pandas and print the matching rows only.
- Across text: `markitdown "files/<name>" > work/name.md`, then `grep -n -i "word" work/name.md`.

## Looking at a page or picture
When the look matters (a menu's layout, a logo, a photo), render it and look:

```bash
python3 - <<'EOF'
import pypdfium2 as pdfium
pdfium.PdfDocument('files/Menu.pdf')[11].render(scale=1.5).to_pil().save('output/menu-page-12.png')
EOF
```

Pages are numbered from 0 in pypdfium2. For a picture, `from PIL import Image` lets you crop or resize it into `output/`.

## A zip of pictures (product photos)
1. Check before unpacking: `python3 -c "import zipfile; z = zipfile.ZipFile('files/photos.zip'); print(len(z.infolist()), sum(i.file_size for i in z.infolist()))"`. Stop and say so if it unpacks to more than about 2 GB.
2. Unpack into `work/`: `python3 -c "import zipfile; zipfile.ZipFile('files/photos.zip').extractall('work/photos')"`, then `find work/photos -type f | head`.
3. Match photos to products by file name, SKU or product name (from the catalogue or `productVariants`). Print what matched, and what didn't, in numbers.
4. Look at a few: a contact sheet of thumbnails saved to `output/` (Pillow) shows many in one picture.
5. Prepare the ones to use: convert to JPEG or WebP, at most about 2000 px across, with clear names (`<sku>.jpg`), into `output/`, 100 a command. Each becomes a chat file with an id.
6. Add them to the store with `saveAssistantFileAsAsset(id, productId | variantId, featured)`. Several fit in one mutation with aliases; "Allow for this chat" on the first approval covers the rest.
- iPhone photos are often HEIC, which the sandbox can't open. Say which ones, and ask for JPEGs.

## Checking and changing data
- Check before you trust: count rows, empty cells, duplicates, values that aren't numbers. Tell the person what you found, in numbers.
- Save the cleaned table to `work/`, then read it in batches for the store changes (import-products-from-a-spreadsheet).
- The sandbox never changes the store. Changes go through run_mutation, with the person's approval.

## Rules
- Files are the person's: don't share their contents outside this chat. Store changes need their approval, as always.
- Say where an answer came from ("page 12 of Menu.pdf", "rows 77 and 301").
- If a library or tool is missing, say so and use another; there's no internet to install anything.
- files_run is never for storefront code: a design is changed only with runStudioCommand.
