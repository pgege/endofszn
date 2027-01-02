---
name: work-with-files
description: Use when the person attached a file of any size - PDF, spreadsheet, Word, CSV, pictures, a zip of them - or a file is too large to show you whole. Read, search, check, convert or analyse it in your computer with eos files and Python.
metadata:
  title: Work with attached files
  audiences: [merchant]
---

## Where things are
- The files the person's message comes with are listed with it (name and id). Every file in the chat is in `~/files/index.md`: id, name, type and size, when it came and with which message, and whether it's also in the store. When the person means a file from earlier ("the price list I sent"), look there. Files stay in the chat for as long as it exists, so a file from long ago is still there.
- `eos files list` lists them too, with when each was attached, by whom, the message it came with, and its store asset id if it was added to the store.
- `eos files get --id <id>` saves a read-only copy in `~/files/` and prints its path (`~/files/<id>-<name>`). Get it once; it stays for the chat.
- `~/work/` is yours: unpack, convert and save results there. Never change files in `~/files/`.
- `eos files add --file ~/work/<name>` gives a file back to the person as a chat file (a cleaned table, a contact sheet, a report).
- Python has pandas, openpyxl, xlrd, pdfplumber, pypdf and python-docx; there are also `pdftotext`, `pdftoppm`, ImageMagick (`convert`, `montage`), csvkit, `jq`, `unzip`. There's no internet to install anything else.
- Never print a whole large file. Print counts, columns, a few rows, the lines that match. You read everything you print; long output is trimmed (all of it is in `~/work/.last-output`).

## First look
- A PDF as text: `pdftotext -layout ~/files/12-Menu.pdf ~/work/menu.txt && wc -l ~/work/menu.txt && head -100 ~/work/menu.txt`.
- A PDF's pages:

```bash
python3 - <<'EOF'
import pdfplumber
with pdfplumber.open('/home/agent/files/12-Menu.pdf') as pdf:
    print(len(pdf.pages), 'pages')
    for number, page in enumerate(pdf.pages, 1):
        print(number, (page.extract_text() or '').replace('\n', ' ')[:90])
EOF
```

- A spreadsheet's sheets and columns:

```bash
python3 - <<'EOF'
import pandas as pd
for name, frame in pd.read_excel('/home/agent/files/7-catalog.xlsx', sheet_name=None).items():
    print(name, frame.shape, list(frame.columns))
    print(frame.head(5).to_string())
EOF
```

- A CSV: `csvstat ~/files/<id>-<name>.csv | head -60`, or `pd.read_csv`.
- A Word file: `python3 -c "import docx; print('\n'.join(p.text for p in docx.Document('/home/agent/files/9-story.docx').paragraphs))" | head -80`.

## Finding things
- In a PDF: loop over `pdf.pages`, and print the page numbers whose text contains what you need, in lowercase.
- In a table: filter with pandas and print the matching rows only.
- Across text: save it to `~/work/<name>.txt`, then `rg -n -i "word" ~/work/<name>.txt`.

## Looking at a page or picture
When the look matters (a menu's layout, a logo, a photo), look at it with `view`, the only way to see a picture:

```bash
eos files get --id 14 -q | view
pdftoppm -png -r 80 -f 12 -l 12 ~/files/12-Menu.pdf ~/work/menu && view ~/work/menu-12.png
```

Crop or resize a picture first when only part of it matters: `convert ~/files/14-logo.png -crop 600x300+0+0 ~/work/logo-top.png`.

## A zip of pictures (product photos)
1. Check before unpacking: `unzip -l ~/files/<id>-photos.zip | tail -1` (files and total size). Stop and say so if it unpacks to more than about 2 GB.
2. Unpack into `~/work/`: `unzip -q ~/files/<id>-photos.zip -d ~/work/photos && find ~/work/photos -type f | head`.
3. Match photos to products by file name, SKU or product name (`eos product-variants list --all --jsonl --fields "id sku name product { id name }" > ~/work/variants.jsonl`). Print what matched, and what didn't, in numbers.
4. Look at a few: a contact sheet shows many in one picture: `montage ~/work/photos/*.jpg -geometry 240x240+4+4 -tile 6x ~/work/sheet.jpg && view ~/work/sheet.jpg` (a few dozen at a time).
5. Prepare the ones to use: JPEG or WebP, at most about 2000 px across, with clear names (`<sku>.jpg`): `convert in.png -resize '2000x2000>' -quality 85 ~/work/ready/<sku>.jpg`.
6. Each becomes a chat file with `eos files add --file ~/work/ready/<sku>.jpg`, then goes on its product with `eos files promote --id <file id> --product-id <product id>` (or `--variant-id`), which asks the person. Many at once: work them out into `~/work/promote.jsonl` first; `eos files promote --help` says whether it takes them all from the file (`--from`), so the person is asked once.
- iPhone photos are often HEIC; try `convert photo.heic photo.jpg`, and if it can't read them, say which ones and ask for JPEGs.

## Checking and changing data
- Check before you trust: count rows, empty cells, duplicates, values that aren't numbers. Tell the person what you found, in numbers.
- Save the cleaned table to `~/work/`, then apply the store changes from it with eos (import-products-from-a-spreadsheet, work-in-your-computer), with the person's approval.

## Rules
- Files are the person's: don't share their contents outside this chat. Store changes need their approval, as always.
- Say where an answer came from ("page 12 of Menu.pdf", "rows 77 and 301").
- If a library or tool is missing, say so and use another; there's no internet to install anything.
- Pictures and documents never go in a storefront design's repository: they become store Assets with `eos files promote` (storefront-code-rules).
