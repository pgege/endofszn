import { vendureDashboardPlugin } from '@vendure/dashboard/vite';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import license, { type Dependency } from 'rollup-plugin-license';
import { defineConfig, type Plugin } from 'vite';

const BRAND = '#EA580C';
const BRAND_ON_DARK = '#F97316';
const OUT_DIR = join(import.meta.dirname, 'dist/dashboard');

function dashboardPatch(): string {
    const dir = join(import.meta.dirname, '../../.yarn/patches');
    const file = readdirSync(dir).find(name => name.startsWith('@vendure-dashboard-npm-'));
    if (!file) throw new Error('The @vendure/dashboard patch is missing from .yarn/patches');
    return join(dir, file);
}

function sourceUrl(dependency: Dependency): string | null {
    const raw = typeof dependency.repository === 'string' ? dependency.repository : dependency.repository?.url;
    const url = raw
        ?.replace(/^git\+/, '')
        .replace(/^git:\/\//, 'https://')
        .replace(/^git@github\.com:/, 'https://github.com/')
        .replace(/^github:/, 'https://github.com/')
        .replace(/\.git$/, '');
    if (url?.startsWith('http')) return url;
    if (url && /^[\w.-]+\/[\w.-]+$/.test(url)) return `https://github.com/${url}`;
    return dependency.homepage;
}

function licenceOf(dependency: Dependency): string | null {
    const vendure = /^@vendure(-io)?\//.test(dependency.name ?? '');
    return vendure && (!dependency.license || dependency.license.startsWith('SEE LICENSE')) ? 'GPL-3.0-or-later' : dependency.license;
}

function openSourceLicences(dependencies: Dependency[]): string {
    const packages = dependencies
        .filter(dependency => dependency.name)
        .map(dependency => ({ name: dependency.name, version: dependency.version, license: licenceOf(dependency), url: sourceUrl(dependency) }))
        .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return JSON.stringify(packages);
}

function endofsznAssets(): Plugin {
    return {
        name: 'endofszn-assets',
        generateBundle() {
            this.emitFile({ type: 'asset', fileName: 'endofszn-favicon.ico', source: readFileSync(join(import.meta.dirname, 'branding/favicon.ico')) });
            this.emitFile({ type: 'asset', fileName: 'open-source/vendure-dashboard-changes.patch', source: readFileSync(dashboardPatch()) });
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
        outDir: OUT_DIR,
        // Vendure's plugin builds from its own root, so Vite won't empty an outDir outside it by itself: old bundles
        // (a deleted page's included) then pile up and stay reachable. Every build replaces the output.
        emptyOutDir: true,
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
        endofsznAssets(),
        license({
            thirdParty: {
                multipleVersions: true,
                output: { file: join(OUT_DIR, 'open-source-licences.json'), template: openSourceLicences },
            },
        }),
    ],
    resolve: {
        alias: {
            '@/gql': resolve(import.meta.dirname, './src/gql/graphql.ts'),
        },
    },
});
