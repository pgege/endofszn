# @endofszn/storefront-kit

The kit connects a storefront design to the store: products and collections, the cart, the checkout hand-off, consent and analytics, SEO tags and responsive images. It draws almost nothing itself, so every visible part of the site is the design's own code.

Everything is imported from `@endofszn/storefront-kit`.

The workspace has no internet. References for the libraries designs use sit beside this file: `docs/react-router.md`, `docs/tailwind.md` and `docs/radix.md`. Search them with `rg -n "useSearchParams" node_modules/@endofszn/storefront-kit/docs` before guessing an API.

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

`Image` asks the asset server for the sizes each screen needs in WebP, sets width and height so nothing jumps, lazy-loads unless `priority` is set (use it for the hero only), and follows the image's focal point. Photos always come from the store's Assets (the media library) or the catalog, never from files in the code.

For a picture chosen from Assets, such as a hero photo, use `Picture` with the asset's preview path:

```tsx
<Picture src="/media/preview/4f/harbor-tote__preview.jpg" alt="Waxed canvas tote on a dock" aspect={4 / 5} sizes="100vw" priority />
```

With `src=""` it draws an empty box, so the owner can pick the picture on the preview. Image URLs are always same-origin `/media/...` paths, so they load on every host the site is served from.

## SEO

```tsx
<Seo title={product.name} description={summary} image={product.featuredAsset} />
<ProductJsonLd product={product} />
```

`Seo` adds the page's canonical URL on live sites, from the store's address; pass `canonical` only to point somewhere else. Live sites also get a `sitemap.xml` and `robots.txt` when they're deployed.

`react-router.config.ts` prerenders `prerenderPaths()`: the home page, the cart, every collection and every product. After a catalog change, only the pages it affects are rendered again: the studio names them in `ENDOFSZN_PRERENDER_PATHS` and `prerenderPaths()` keeps those, plus one page of every other route so the build stays valid. A store with no products yet gets `/products/example`, because React Router only builds a route with a `loader` that has a prerendered page; so a product page's loader returns a missing product as `null` and shows "not found", never throws a 404 (a thrown 404 stops the build). Always build the list with it.

## Copy

Words live in the code, as plain JSX text in the blocks and routes. There are no content fields: the owner edits text on the preview, which changes the code, or asks the assistant. Keep each piece of copy as static text inside its element (`<h1 className="…">Made in small runs</h1>`), so it can be edited in place.

## Consent and analytics

- `useConsent()` gives `asking`, `choose('granted' | 'denied')` and `reopen()`. The design draws the banner (`app/components/consent-banner.tsx`), which must offer Accept and Decline with equal weight.
- `usePrivacyChoices()` gives `reopen()` for the footer's "Privacy choices" link.
- Page views and Core Web Vitals are counted automatically once a shopper agrees. Previews are never counted.

## Sign-in

`useSignIn()` sends shoppers to EndofSzn's sign-in and back to the page they were on.
`useShopper()` is the signed-in shopper (`{ id, firstName }`), `null` for guests, and `undefined` while it's being asked. It's always `null` in a preview.

## Orders

Order pages are EndofSzn's, on the checkout host, like checkout; never build them. `useOrders().open()` takes a signed-in shopper to their orders, through a one-time link that carries their sign-in, and a guest to Find my order (an order's status from its code and email). `findOrderUrl()` is Find my order's address.

```tsx
const orders = useOrders();
const shopper = useShopper();
<button onClick={() => void orders.open()} disabled={orders.pending}>{shopper ? 'Your orders' : 'Find my order'}</button>
```

## Shopping assistant

The store's assistant for signed-in shoppers comes from `@endofszn/storefront-kit/assistant`. It finds products, checks stock and changes the cart, with only the shopper's permissions, and the cart refreshes after. Load it lazily, only once `useShopper()` returns a shopper, so guests and prerendered pages never download it. The template's `app/components/assistant-panel.tsx` and `assistant-chat.tsx` do this.

- `AssistantProvider({ shopper, renderProduct?, onError? })` holds the conversation. `renderProduct` shows a product the assistant found (`{ slug, href, name, price, image, inStock }`).
- `AssistantChat({ className?, placeholder?, welcome?, disclaimer? })` is the conversation itself; it fills the element it's in, so put it in a panel of the design's own.
- `useAssistant().newConversation()` starts a new conversation.
