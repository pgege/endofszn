---
name: work-in-your-computer
description: Use when you work in your computer with sandbox_run - finding and running eos commands, turning a skill's GraphQL into eos, changing many items in one command, working with files and pictures.
metadata:
  title: Work in your computer
  audiences: [merchant]
---

## Find the command

- `eos search <words>` finds commands (✎ marks the ones that change something); `eos <group>` lists a group's commands.
- `eos <group> <verb> --help` gives the flags, their types and examples. Read it before the first use in a chat.
- A skill's GraphQL maps to a command named after the operation: `productVariants` is `eos product-variants list`,
  `updateProductVariants` is `eos product-variants update-many`, `createPromotion` is `eos promotions create`. The
  catalog search (`search`) is `eos catalog search`.
- Anything else, or a query that joins several things, runs as GraphQL:
  `eos api query 'query { activeChannel { code currencyCode } }'`, or `eos api mutation -f ~/work/change.graphql --vars '{"id":"3"}'`.

## Read

```bash
eos products list --take 50 --fields "id name slug enabled"
eos product-variants list --all --jsonl --fields "id sku name price stockOnHand" > ~/work/variants.jsonl
jq -s 'map(select(.stockOnHand == 0)) | length' ~/work/variants.jsonl
eos orders list --sort createdAt:desc --take 10 --fields "code state totalWithTax"
eos customers list --filter '{"emailAddress":{"contains":"@gmail.com"}}' -q | wc -l
```

- Lists: `--take`, `--skip`, `--sort field:asc|desc`, `--filter '<JSON>'` (Vendure's filter operators: `eq`, `contains`,
  `in`, `lt`, `gt`, `between`…), `--all` for every page.
- Answer with numbers you computed (jq, Python, `wc -l`), not by reading long tables.

## Change

- Work out every change first (into `~/work/<task>.jsonl`), check it (`head`, `wc -l`), then apply it in **one**
  command. The person is asked once for the whole command.
- Many items: a list command fed from the file, one call:

```bash
python3 - <<'PY'
import json
rows = [json.loads(l) for l in open('/home/agent/work/variants.jsonl')]
with open('/home/agent/work/prices.jsonl', 'w') as out:
    for r in rows:
        out.write(json.dumps({"id": r["id"], "price": round(r["price"] * 0.9)}) + "\n")
PY
eos product-variants update-many --from ~/work/prices.jsonl --fields "id sku price"
```

- One item: `eos products update --input '{"id":"4","enabled":false}' --fields "id enabled"`.
- Write every eos call literally (the command name typed out, not built from variables or inside a script that
  constructs it), so it can be checked before it runs; otherwise it's refused.
- If a change is declined, don't retry it another way: ask what the person wants instead.

## Files and pictures

- `eos files list` lists the chat's files; `eos files get --id <id>` saves a read-only copy in `~/files/` and prints the path.
- `view <path>` shows you a picture; `eos files get --id 12 -q | view` in one go. For a PDF page:
  `pdftoppm -png -r 80 -f 3 -l 3 ~/files/12-catalog.pdf ~/work/page && view ~/work/page-3.png`.
- Spreadsheets: `python3 -c "import pandas as pd; print(pd.read_excel('/home/agent/files/7-stock.xlsx').head())"`.
- To give the person a file: `eos files add --file ~/work/report.csv`. To put a chat picture in the store, on a product:
  `eos files promote --id 12 --product-id 4` (asks the person).

## When something fails

- Exit code 2 means the command was wrong (read the message and `--help`); 3 means it was refused (approval or
  permission); 1 means the store answered with an error.
- Long output is trimmed; the whole of it is in `~/work/.last-output`.
