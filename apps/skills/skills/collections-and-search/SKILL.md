---
name: collections-and-search
description: Use when designing collection pages, navigation between collections, sorting, filtering or search on the storefront.
metadata:
  title: Collections and search
  audiences: [merchant]
---

## Collection pages
- The collection's name as the `h1`, a sentence from its description, then the products.
- Grid: two columns on phones, three or four on desktop, with picture, name and price on every card.
- Show how many products there are; paginate or "Load more" past 24, with real links so pages are crawlable.
- Empty collections say so and link to the rest of the shop.

## Getting around
- The header lists the main collections (up to six); more go in the menu.
- A collection showcase on the home page links to each.
- Breadcrumbs on product pages back to the collection help on large catalogs.

## Sorting and filtering
Add them only when a collection has enough products to need them (over about 20). Use the kit's `shop.search({ collectionSlug, term, take, skip })`; keep the state in the URL (`?sort=price`) so links and back work. Options go in a sheet on phones.

## Search
For catalogs over about 50 products, a search field in the header that opens results using `shop.search({ term })`. Results show products as cards; no results suggest collections.

## Check
`studio open /collections/<slug> --phone --desktop --screenshot`, then `--phone` again for `studio scroll bottom`, and click into a product. `studio audit /collections/<slug>` for speed with many pictures.
