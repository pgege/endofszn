import type { Config } from '@react-router/dev/config';

export default {
  ssr: false,
  async prerender() {
    return ['/', '/products/washed-logo-tee'];
  },
} satisfies Config;
