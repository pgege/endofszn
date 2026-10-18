import type { Config } from '@react-router/dev/config';
import { prerenderPaths } from '@endofszn/storefront-kit';

export default {
  ssr: false,
  async prerender({ getStaticPaths }) {
    return prerenderPaths({ extra: getStaticPaths(), sample: process.env.STUDIO_PRERENDER === 'sample' });
  },
} satisfies Config;
