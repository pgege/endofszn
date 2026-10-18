import { type RouteConfig, index, route } from '@react-router/dev/routes';

const studioBlocks = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.STUDIO_BLOCKS === '1';

export default [
  index('routes/home.tsx'),
  route('collections/:slug', 'routes/collections.$slug.tsx'),
  route('products/:slug', 'routes/products.$slug.tsx'),
  route('pages/:slug', 'routes/pages.$slug.tsx'),
  route('cart', 'routes/cart.tsx'),
  ...(studioBlocks ? [route('studio/blocks', 'routes/studio.blocks.tsx')] : []),
  route('*', 'routes/not-found.tsx'),
] satisfies RouteConfig;
