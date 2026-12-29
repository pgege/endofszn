---
name: create-a-store-and-copy-products
description: Use when the person wants a new store, or wants products from this store in another of their stores. You work in one store per chat; products move as a file the person takes to the other store's chat.
metadata:
  title: Create a store and copy products into it
  audiences: [merchant]
---

## A new store

```graphql
mutation NewStore {
  createStore(input: { name: "Harbor Goods Outlet" }) { id code name storefrontUrl }
}
```

- The person owns it, with a warehouse and standard and express shipping. It takes card payments once the owner sets them up in Settings > Payments (see take-card-payments), and charges no tax until they add rates (see set-tax-rates). An account owns up to 10 stores.
- The GraphQL in this skill runs as the matching eos command (`eos search create store`) or as is with `eos api mutation` (work-in-your-computer).
- You work only in this chat's store. To set the new store up, the person switches to it in the dashboard and carries on in a chat there.

## Move products to another of the person's stores
You never work in two stores at once. Products move as a file:
1. In this store, export what to copy, one product per line, with its variants and picture addresses:

```bash
eos products list --all --jsonl --fields "name slug description enabled featuredAsset { source } assets { source } variants { name sku price stockOnHand }" > ~/work/products-to-copy.jsonl
wc -l ~/work/products-to-copy.jsonl
eos files add --file ~/work/products-to-copy.jsonl
```

2. Tell the person to download that file from the chat, switch to the other store in the dashboard, open the assistant there and attach it.
3. In that store's chat, import it with import-products-from-a-spreadsheet (pictures come in with `eos assets import-from-url` from their addresses).

## Pitfalls
- Copies are separate products: changing one store's price doesn't change the other.
- Prices copy as the same amounts. If the other store sells in another currency, say so and ask before copying.
- Each store's chat asks for its own approvals.
