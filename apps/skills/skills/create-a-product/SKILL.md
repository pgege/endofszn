---
name: create-a-product
description: Use when the person wants a new product, with its sizes or colours, prices, stock and pictures.
metadata:
  title: Create a product
  audiences: [merchant]
---

## Before you start
- Check the product doesn't exist yet: `products(options: { filter: { name: { contains: "tote" } } }) { items { id name } }`.
- You need a name, a description, the price, the starting stock and a SKU for each variant. Ask only for what the person hasn't given; offer a SKU built from the store's existing ones (read a few variants' SKUs first) or from the name.
- Prices are in minor units in the store's currency: $68.00 is 6800.

## A product with one variant
1. Create the product. The slug is the name in lowercase with hyphens.

```bash
eos products create --input '{"enabled":true,"translations":[{"languageCode":"en","name":"Waxed Canvas Harbor Tote","slug":"waxed-canvas-harbor-tote","description":"Our everyday carry..."}]}' --fields "id name slug enabled"
```

2. Create its variant, with the price and stock:

```bash
eos product-variants create --input '[{"productId":"<product id>","sku":"HG-TOTE-WAX-NAT","price":6800,"stockOnHand":24,"translations":[{"languageCode":"en","name":"Waxed Canvas Harbor Tote"}]}]' --fields "id name sku price priceWithTax stockOnHand"
```

## Sizes and colours
1. Create one option group per kind of choice, with its options:

```bash
eos product-option-groups create --input '{"code":"tote-size","translations":[{"languageCode":"en","name":"Size"}],"options":[{"code":"small","translations":[{"languageCode":"en","name":"Small"}]},{"code":"large","translations":[{"languageCode":"en","name":"Large"}]}]}' --fields "id code options { id code name }"
```

2. Add the group to the product:

```bash
eos option-groups add-to-product --product-id 4 --option-group-id 9 --fields "id optionGroups { id name }"
```

3. Create one variant per combination, each with its `optionIds`, its own SKU (HG-TOTE-WAX-NAT-S, HG-TOTE-WAX-NAT-L) and price, in one `eos product-variants create` command.

## Pictures
Pictures the person attached in this chat, or that you made for them (make-and-edit-pictures): put each one on the product as you save it:

```bash
eos files promote --id <file id> --product-id 4 --featured true
```

with `--featured true` for the main picture and `--featured false` for the others (see pictures-and-files).

## Finish
- Each step asks the person for approval. "Allow for this chat" on the first one covers the rest of this store's catalogue changes.
- Then give the product's name, price and stock, and its page: /products/<id>.
