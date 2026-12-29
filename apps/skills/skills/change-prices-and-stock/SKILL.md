---
name: change-prices-and-stock
description: Use for changing prices, marking products up or down by a percentage, restocking or correcting stock counts, for one variant or many.
metadata:
  title: Change prices and stock
  audiences: [merchant]
---

## Find the variants

```bash
eos product-variants list --filter '{"name":{"contains":"tote"}}' --take 50 --fields "id name sku price priceWithTax currencyCode stockOnHand product { id name }"
```

Search by SKU with `--filter '{"sku":{"contains":"HG-"}}'`. All of one product's variants: `eos product-variants list --product-id 4 --fields "id name sku price stockOnHand"`.

## Change them

```bash
eos product-variants update-many --input '[{"id":"12","price":2900},{"id":"13","stockOnHand":40}]' --fields "id name sku price priceWithTax stockOnHand"
```

For many variants, write one line per change to `~/work/prices.jsonl` and pass `--from ~/work/prices.jsonl` instead of `--input`.

- Prices are in minor units in the store's currency. They're before tax unless the store's prices include tax (`eos store-profile --fields pricesIncludeTax`).
- `stockOnHand` sets the count: to add 10 to 30, send 40.
- For a percentage, work out each new price, round to the cent, and give old and new prices in the change's description, such as "Lower all 5 Washed Logo Tee variants from $42.00 to $37.80".
- Change up to 50 variants in one call.

## Pitfalls
- Carts in progress pick up a new price at checkout.
- For a sale that ends on a date, or a coupon code, use the run-a-sale recipe instead of changing prices.
