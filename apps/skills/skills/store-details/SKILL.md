---
name: store-details
description: Use to change the store's name, web address, currency, whether prices include tax, or the region it sells to. Owners only.
metadata:
  title: Store details
  audiences: [merchant]
---

## Read them

```graphql
query StoreDetails {
  storeProfile { name address storefrontUrl currencyCode currencyCodes pricesIncludeTax sellingRegion { id name } }
}
```

Only owners can read or change the store's details; for staff it's refused.

## Change them

```graphql
mutation UpdateStore($input: UpdateStoreProfileInput!) {
  updateStoreProfile(input: $input) { name address storefrontUrl currencyCode pricesIncludeTax sellingRegion { name } }
}
```

with only what changes, such as `{ "input": { "name": "Harbor Goods Co." } }`.

- `address` is the storefront's web address: 3 to 40 lowercase letters, numbers and hyphens. The old address redirects to the new one for 90 days.
- `currencyCode` must be one of `currencyCodes`. Prices keep their amounts in the new currency, and switching back restores the old ones.
- The selling region is the country, US state or Canadian province the store sells from: `taxRegions { code name zoneId }`. Pass the chosen one's `zoneId` as `sellingRegionId`. Listings show its tax rate (see set-tax-rates).
- These change carts in progress, so say so before you change them.
