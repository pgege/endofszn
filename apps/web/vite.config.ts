import { defineConfig, type Plugin, type ProxyOptions } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

const apiTarget = `http://localhost:${process.env.API_PORT ?? 3100}`
const commerceTarget = `http://localhost:${process.env.COMMERCE_PORT ?? 3101}`

const adminHostOnly: ProxyOptions = {
  target: commerceTarget,
  changeOrigin: true,
  bypass: req => (req.headers.host?.startsWith('admin.') ? undefined : req.url),
}

// Where the configured human check (commerce's HUMAN_CHECK_PROVIDER) loads from, as on AWS's checkout host.
const HUMAN_CHECK = process.env.HUMAN_CHECK_ORIGINS ? ` ${process.env.HUMAN_CHECK_ORIGINS}` : ''

const CHECKOUT_CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://js.stripe.com https://*.js.stripe.com https://maps.googleapis.com${HUMAN_CHECK}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: http://localhost:3101 http://*.localhost:4210 https://*.stripe.com",
  "font-src 'self' data:",
  "connect-src 'self' ws: https://api.stripe.com https://*.stripe.com https://maps.googleapis.com",
  `frame-src https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com${HUMAN_CHECK}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ')

function checkoutSecurityHeaders(): Plugin {
  return {
    name: 'endofszn-checkout-headers',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.headers.host?.startsWith('checkout.')) res.setHeader('Content-Security-Policy', CHECKOUT_CSP)
        next()
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), checkoutSecurityHeaders()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    port: 4210,
    strictPort: true,
    proxy: {
      '/dashboard': adminHostOnly,
      '/admin-api': adminHostOnly,
      '/shop-api': { target: commerceTarget, changeOrigin: true },
      '/api/commerce': { target: commerceTarget, changeOrigin: true },
      '/media': { target: commerceTarget, changeOrigin: true },
      '/api': { target: apiTarget, changeOrigin: true, xfwd: true },
    },
  },
  build: {
    outDir: 'dist',
  },
})
