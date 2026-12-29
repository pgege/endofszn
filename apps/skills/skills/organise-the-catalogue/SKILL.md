---
name: organise-the-catalogue
description: Use for collections (the groups of products the storefront shows) and facets (labels such as brand or material), and for putting products in them.
metadata:
  title: Organise the catalogue
  audiences: [merchant]
---

## Facets: labels on products

```graphql
query Facets {
  facets(options: { take: 50 }) { items { id code name values { id code name } } }
}
```

Create a facet with its values:

```graphql
mutation CreateFacet($input: CreateFacetInput!) {
  createFacet(input: $input) { id code values { id code name } }
}
```

with `{ "input": { "code": "material", "isPrivate": false, "translations": [{ "languageCode": "en", "name": "Material" }], "values": [{ "code": "waxed-canvas", "translations": [{ "languageCode": "en", "name": "Waxed canvas" }] }] } }`.

- Add a value to a facet that exists with `createFacetValues`.
- Label a product with `updateProduct(input: { id, facetValueIds })`. `facetValueIds` replaces the product's labels, so include the ones it has.

## Collections: what the storefront shows
Read the filters the store supports first:

```graphql
query CollectionFilters {
  collectionFilters { code description args { name type list required } }
}
```

Then create the collection:

```graphql
mutation CreateCollection($input: CreateCollectionInput!) {
  createCollection(input: $input) { id name slug }
}
```

with `{ "input": { "translations": [{ "languageCode": "en", "name": "Bags", "slug": "bags", "description": "" }], "filters": [{ "code": "facet-value-filter", "arguments": [{ "name": "facetValueIds", "value": "[\"7\"]" }, { "name": "containsAny", "value": "false" }] }] } }`.

- Argument values are strings, and lists are JSON inside the string.
- `product-id-filter` (productIds) picks products by hand.
- Collections fill in the background, so their products appear within a minute.

## Find them later

```graphql
query Collections {
  collections(options: { take: 50 }) { items { id name slug productVariants(options: { take: 5 }) { totalItems } } }
}
```
