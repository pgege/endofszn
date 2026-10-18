import type { IncomingMessage } from 'node:http';
import { defineConfig, type Plugin } from 'vite';

const studio = process.env.STUDIO_URL ?? 'http://localhost:3105';
const commerce = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const OWN = /^\/(d\/|_studio\/|shop-api|media\/|assets\/|src\/|@|node_modules\/|_runtime\/|favicon)/;

function designFiles(): Plugin {
  return {
    name: 'studio-design-files',
    configureServer(server) {
      server.middlewares.use((req: IncomingMessage, _res, next) => {
        const url = req.url ?? '/';
        const referer = req.headers.referer ? new URL(req.headers.referer).pathname : '';
        const preview = referer.match(/^\/d\/([^/]+)\/([^/]+)\//);
        if (preview && url !== '/' && !OWN.test(url)) req.url = `/_studio/preview/${preview[2]}/files/public${url.split('?')[0]}`;
        next();
      });
    },
  };
}

export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/_preview/' : '/',
  plugins: [designFiles()],
  appType: 'spa',
  server: {
    port: Number(process.env.PREVIEW_PORT ?? 4300),
    strictPort: true,
    host: '127.0.0.1',
    allowedHosts: ['preview.localhost', '.localhost'],
    proxy: {
      '/_studio': { target: studio },
      '/shop-api': { target: commerce, changeOrigin: true },
      '/media': { target: commerce, changeOrigin: true },
      '/assets': { target: commerce, changeOrigin: true },
    },
  },
  build: { outDir: 'dist', assetsDir: '_runtime', target: 'es2022' },
}));
