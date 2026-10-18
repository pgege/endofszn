# React Router 7 in a storefront design

Designs use React Router 7.18 in framework mode as a single-page app: `ssr: false` in `react-router.config.ts`, with every page prerendered when the design is built. There is no server when shoppers visit, so data loads in the browser through the kit (KIT.md, Store data).

## Routes

`app/routes.ts` lists every route:

```ts
import { type RouteConfig, index, layout, prefix, route } from '@react-router/dev/routes';

export default [
  index('routes/home.tsx'),
  route('pages/our-story', 'routes/pages.our-story.tsx'),
  route('collections/:slug', 'routes/collections.$slug.tsx'),
  ...prefix('journal', [index('routes/journal.tsx'), route(':slug', 'routes/journal.$slug.tsx')]),
  layout('routes/help-layout.tsx', [route('help/shipping', 'routes/help.shipping.tsx')]),
  route('*', 'routes/not-found.tsx'),
] satisfies RouteConfig;
```

- `route(path, file, children?)`, `index(file)`, `layout(file, children)` for a shared wrapper with `<Outlet />` and no path of its own, `prefix(path, routes)`.
- `:slug` is a dynamic segment, `:lang?` an optional one, `*` the rest of the path (`params['*']`).
- Keep `route('*', 'routes/not-found.tsx')` last.
- Changing `routes.ts` or a route's exports reloads the preview, and the route types are generated again.

## Route modules

A route file can export:

- `default`: the page. It gets `{ loaderData, params, matches }`, typed by `Route.ComponentProps`.
- `loader` and `clientLoader`: export the same function as both, so prerendering and the browser load the same data:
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
- `ErrorBoundary`: shown when the loader or the page throws. Read the error with `useRouteError()` and tell a 404 apart with `isRouteErrorResponse(error) && error.status === 404`.
- `HydrateFallback`: shown while the first `clientLoader` runs.
- `links`: extra `<link>` tags for the page.
- Titles, descriptions and social cards come from the kit's `<Seo>` (KIT.md, SEO), not from `meta`.

`throw new Response('Not found', { status: 404 })` in a loader shows the error boundary; `throw redirect('/collections/all')` sends the shopper elsewhere.

## Components and hooks

- `<Link to="/collections/all">` for every link inside the store. `<NavLink>` adds `aria-current="page"` and takes `className={({ isActive }) => …}`.
- `useNavigate()`, `useLocation()`, `useParams()`.
- `useSearchParams()` keeps state in the address, such as `?sort=price`: `const [params, setParams] = useSearchParams(); setParams(next, { replace: true });`.
- `useNavigation().state` is `'loading'` while the next page loads.
- `useRouteLoaderData('root')` reads the root loader's data, which is only the kit's config; the store, its products and the cart come from the kit (KIT.md).
- `useRevalidator().revalidate()` runs the current loaders again.
- `<Form>`, `action` and `useFetcher().submit` need a server, which designs don't have: change the cart and track events with the kit's hooks instead.
- Keep `<ScrollRestoration />` and `<Scripts />` in `root.tsx`.

## Prerendering

- Every route without a dynamic segment is prerendered (`getStaticPaths()`), and the kit adds every product and collection page.
- `react-router.config.ts` is protected, so no other dynamic route is prerendered. Give such pages static paths instead: `route('journal/first-post', 'routes/journal.first-post.tsx')`.
- Prerendering has no browser: touch `window`, `document` or `localStorage` only in `useEffect` or event handlers, never while rendering.

## Types

`import type { Route } from './+types/<route file name>'` gives `Route.LoaderArgs`, `Route.ComponentProps` and `Route.ErrorBoundaryProps` for that route. The studio generates them when routes change; a type error naming `./+types/…` usually means the route isn't in `routes.ts` yet.
