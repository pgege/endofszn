---
name: set-tax-rates
description: Use when the person wants to add, change or remove a tax rate for a country, US state or Canadian province, or asks how much tax shoppers pay. Owners only.
metadata:
  title: Set tax rates
  audiences: [merchant]
---

## How tax works here
- Each store sets its own rates. A new store has none, so shoppers pay no tax until rates are added.
- At checkout a shopper pays their state or province's rate when the store has one, otherwise their country's. Where the store has no rate, there's no tax. Shipping isn't taxed.
- Listings, and carts without an address, use the rate of where the store sells from (its selling region; see store-details), or that region's country when the state or province has none.
- EndofSzn doesn't tell anyone which rates to charge: use the rates the person gives you.

## Read the rates

```graphql
query StoreTax {
  storeTax {
    homeRegion { code name }
    homeRate
    pricesIncludeTax
    rates { region { code name } percentage }
  }
}
```

## Find a region's code

```graphql
query TaxRegions {
  taxRegions { code name kind }
}
```

- Codes are a country (`GB`, `US`, `CA`) or a country and state or province (`US-NY`, `CA-ON`). Match the person's words to a `name`, and ask with options when it's unclear.

## Set or change a rate

```graphql
mutation SetTaxRate($regionCode: String!, $percentage: Float!) {
  setStoreTaxRate(regionCode: $regionCode, percentage: $percentage) {
    homeRate
    rates { region { name } percentage }
  }
}
```

with `{ "regionCode": "US-NY", "percentage": 8.875 }`.

- `percentage` is 0 to 50, up to three decimals: 8.875 is 8.875%.
- Setting a region that already has a rate changes it.

## Remove a rate

```graphql
mutation RemoveTaxRate($regionCode: String!) {
  removeStoreTaxRate(regionCode: $regionCode) {
    rates { region { name } percentage }
  }
}
```

with `{ "regionCode": "US-NY" }`. Shoppers there then pay their country's rate, or no tax.

- Rate changes re-price carts in progress and listings, so say so before you change them. Placed orders keep their tax.
