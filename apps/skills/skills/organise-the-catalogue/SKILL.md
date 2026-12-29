---
name: organise-the-catalogue
description: Use for collections (the groups of products the storefront shows) and facets (labels such as brand or material), and for putting products in them.
metadata:
  title: Organise the catalogue
  audiences: [merchant]
---

## Facets: labels on products

```bash
eos facets list --take 50 --fields "id code name values { id code name }"
```

Create a facet with its values:

```bash
eos facets create --input '{"code":"material","isPrivate":false,"translations":[{"languageCode":"en","name":"Material"}],"values":[{"code":"waxed-canvas","translations":[{"languageCode":"en","name":"Waxed canvas"}]}]}' --fields "id code values { id code name }"
```

- Add a value to a facet that exists with `eos facet-values create-many --input '[{"facetId":"3","code":"leather","translations":[{"languageCode":"en","name":"Leather"}]}]'`.
- Label a product with `eos products update --input '{"id":"4","facetValueIds":["7","12"]}'`. `facetValueIds` replaces the product's labels, so include the ones it has.

## Collections: what the storefront shows
Read the filters the store supports first:

```bash
eos collection-filters list --fields "code description args { name type list required }"
```

Then create the collection:

```bash
eos collections create --input '{"translations":[{"languageCode":"en","name":"Bags","slug":"bags","description":""}],"filters":[{"code":"facet-value-filter","arguments":[{"name":"facetValueIds","value":"[\"7\"]"},{"name":"containsAny","value":"false"}]}]}' --fields "id name slug"
```

- Argument values are strings, and lists are JSON inside the string.
- `product-id-filter` (productIds) picks products by hand.
- Collections fill in the background, so their products appear within a minute.

## Find them later

```bash
eos collections list --take 50 --fields "id name slug productVariantCount"
```
