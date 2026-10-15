import { vendureDashboardPlugin } from '@vendure/dashboard/vite';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const BRAND = '#EA580C';
const BRAND_ON_DARK = '#F97316';

function endofsznIndexHtml(): Plugin {
    return {
        name: 'endofszn-index-html',
        generateBundle() {
            this.emitFile({ type: 'asset', fileName: 'endofszn-favicon.ico', source: readFileSync(join(import.meta.dirname, 'branding/favicon.ico')) });
        },
        transformIndexHtml: {
            order: 'post',
            handler: html =>
                html
                    .replace(/<link rel="icon"[^>]*>/, '<link rel="icon" type="image/x-icon" href="endofszn-favicon.ico">')
                    .replace(/<meta name="description"[^>]*>/, '<meta name="description" content="EndofSzn merchant console">')
                    .replace(/\s*<meta name="author"[^>]*>/, ''),
        },
    };
}

export default defineConfig({
    base: '/dashboard',
    build: {
        outDir: join(import.meta.dirname, 'dist/dashboard'),
        watch: process.argv.includes('--watch') ? { exclude: ['src/gql/**'] } : null,
    },
    plugins: [
        vendureDashboardPlugin({
            vendureConfigPath: pathToFileURL('./src/vendure-config.ts'),
            api: { host: 'auto', port: 'auto' },
            gqlOutputPath: './src/gql',
            theme: {
                light: {
                    primary: BRAND,
                    'primary-foreground': '#ffffff',
                    brand: BRAND,
                    'brand-foreground': '#ffffff',
                    ring: BRAND,
                    'sidebar-primary': BRAND,
                    'sidebar-primary-foreground': '#ffffff',
                    'chart-1': BRAND,
                },
                dark: {
                    primary: BRAND_ON_DARK,
                    'primary-foreground': '#ffffff',
                    brand: BRAND_ON_DARK,
                    'brand-foreground': '#ffffff',
                    ring: BRAND_ON_DARK,
                    'sidebar-primary': BRAND_ON_DARK,
                    'sidebar-primary-foreground': '#ffffff',
                    'chart-1': BRAND_ON_DARK,
                },
            },
        }),
        endofsznIndexHtml(),
    ],
    resolve: {
        alias: {
            '@/gql': resolve(import.meta.dirname, './src/gql/graphql.ts'),
        },
    },
});
