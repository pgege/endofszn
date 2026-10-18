import type { Config } from '@react-router/dev/config';
import { prerenderPaths } from '@endofszn/storefront-kit';
import { content } from './app/content';

export default {
  ssr: false,
  async prerender() {
    return prerenderPaths({ content, sample: process.env.STUDIO_PRERENDER === 'sample' });
  },
} satisfies Config;
