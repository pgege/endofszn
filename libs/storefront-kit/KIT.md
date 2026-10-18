# @endofszn/storefront-kit

The kit connects a storefront design to the store: products and collections, the cart, the checkout hand-off, consent and analytics, SEO tags, responsive images and the content merchants edit. It draws almost nothing itself, so every visible part of the site is the design's own code.

Everything is imported from `@endofszn/storefront-kit`.

## Store data

```ts
import { clientLoaderFor, shop } from '@endofszn/storefront-kit';
import type { Route } from './+types/products.$slug';

async function load({ params }: Route.LoaderArgs) {
  const product = await shop.product(params.slug);
  if (!product) throw new Response('Not found', { status: 404 });
  return { product };
}

export const loader = load;
export const clientLoader = clientLoaderFor(load);
```

- `shop.product(slug)`, `shop.collection(slug)`, `shop.collections()`, `shop.collectionProducts(slug, { take })`, `shop.search({ term, collectionSlug, take, skip })`, `shop.store()`.
- `ProductSummary` has `name`, `slug`, `image`, `price` (a `Price`: a single price or a range) and `inStock`. `Product` has `variants` with `price`, `priceWithTax`, `stockLevel` and `options`.
- Always export both `loader` and `clientLoader = clientLoaderFor(load)`, as two separate exports: live pages are prerendered with the loader, and pages added since the last render load in the browser.
- `formatMoney(minorUnits, currencyCode)` and `priceLabel(price, currencyCode)` format prices. Amounts are in minor units (cents).

## Cart and checkout

```tsx
const { add, pending } = useAddToCart();
const cart = useCart();
const checkout = useCheckout();

<button onClick={() => add(variant.id, 1, product.id)} disabled={pending}>Add to cart</button>
<button onClick={() => cart.open()}>Cart ({cart.totalQuantity})</button>
<button onClick={() => checkout.start()}>Checkout</button>
```

- `useCart()` gives `lines`, `totalQuantity`, `subTotal`, `currencyCode`, `isOpen`, `open()` and `close()`. `useCartActions()` gives `adjust(lineId, quantity)` and `remove(lineId)`.
- `<CartDrawer classNames={{ ... }} />` is a ready drawer you can style with `classNames`, or build your own from the hooks.
- `useCheckout().start()` hands the cart to EndofSzn's checkout. Never build checkout or payment pages: they live on their own origin.

## Images

```tsx
<Image asset={product.featuredAsset} alt={product.name} sizes="(min-width: 768px) 50vw, 100vw" priority />
```

`Image` asks the asset server for the sizes each screen needs in WebP, sets width and height so nothing jumps, lazy-loads unless `priority` is set (use it for the hero only), and follows the image's focal point. Photos always come from the store's media library or the catalog, never from files in the code.

## SEO

```tsx
<Seo title={product.name} description={summary} image={product.featuredAsset} />
<ProductJsonLd product={product} />
```

`Seo` adds the page's canonical URL on live sites, from the store's address; pass `canonical` only to point somewhere else. Live sites also get a `sitemap.xml` and `robots.txt` when they're deployed.

`react-router.config.ts` prerenders `prerenderPaths()`: the home page, the cart, every collection and every product. After a catalog or content change, only the pages it affects are rendered again: the studio names them in `ENDOFSZN_PRERENDER_PATHS` and `prerenderPaths()` keeps those, plus one page of every other route so the build stays valid. Always build the list with it.

## Content merchants edit

Words, pictures and links a merchant might change are declared in `app/content.ts` and read with the kit:

```tsx
<Text field="hero.headline" as="h1" className="text-5xl" />
<ContentImage field="hero.image" className="aspect-[4/5] w-full object-cover" sizes="100vw" priority />
<ContentLink field="hero.button" className="btn" />
const { announcement } = useContent();
```

- Field types: `text`, `longText`, `image`, `link`, `toggle` and `list`. Every field has a default.
- Use the components for anything a merchant edits, so they can click it on the preview and change it.

## Consent and analytics

- `useConsent()` gives `asking`, `choose('granted' | 'denied')` and `reopen()`. The design draws the banner (`app/components/consent-banner.tsx`), which must offer Accept and Decline with equal weight.
- `usePrivacyChoices()` gives `reopen()` for the footer's "Privacy choices" link.
- Page views and Core Web Vitals are counted automatically once a shopper agrees. Previews are never counted.

## Sign-in

`useSignIn()` sends shoppers to EndofSzn's sign-in and back to the page they were on.
