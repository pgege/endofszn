---
name: storefront-code-rules
description: Use before writing or reviewing storefront code - the structure, the rules every design keeps, how routes load data and how to edit files safely with runStudioCommand.
metadata:
  title: Storefront code rules
  audiences: [merchant]
---

## The codebase
React Router 7 in framework mode, prerendered (`ssr: false`), with Tailwind 4 and shadcn components in `app/components/ui`. `app/root.tsx`, `react-router.config.ts`, `vite.config.ts`, `tsconfig.json`, `eslint.config.js`, `STOREFRONT.md` and `.studio/manifest.json` are protected: changes to them are put back. Everything else is the design's own code.

## References
The workspace has no internet. Before guessing an API, search the references that come with the kit: `rg -n "useSearchParams" node_modules/@endofszn/storefront-kit/docs`.
- `docs/react-router.md`: routes, route modules, hooks and prerendering.
- `docs/tailwind.md`: the theme tokens, writing classes, screens and states, and the Tailwind 3 names that changed.
- `docs/radix.md`: the components in `app/components/ui` and how to use them accessibly.
- `KIT.md`: store data, the cart and checkout, images, SEO, consent and analytics.

## Data
Routes with data define one `async function load(...)` and export it twice, as separate statements:

```ts
export const loader = load;
export const clientLoader = clientLoaderFor(load);
```

Store data comes from `shop.*` in the kit (KIT.md lists it). Throw `new Response('Not found', { status: 404 })` when a slug has nothing. Never fetch other sites.

## Components
- One block per file in `app/blocks`, one section per block, named for what it shows (`HeroSplit`, `ProductRow`).
- Real elements: `<button>` for actions, `<Link>` for navigation, labels for inputs, `aria-label` on icon buttons.
- Tailwind classes use the tokens (`bg-primary`, `text-muted-foreground`, `rounded-lg`), not raw colours.
- Keys come from ids or slugs, never array indexes when items can change.

## Not allowed
`eval`, `new Function`, `dangerouslySetInnerHTML`, `document.cookie`, `document.write`, `<script>`, `<iframe>`, imports from URLs, payment pages. The checkout is EndofSzn's (`useCheckout().start()`).

## Editing with runStudioCommand
- Read first: `cat -n app/blocks/Hero.tsx`, `rg -n "className" app/blocks/Hero.tsx`.
- Small changes: `sed -i 's/old/new/' file` or `perl -0pi -e 's/old/new/s' file` for multi-line.
- New or rewritten files: `cat > app/blocks/Banner.tsx <<'EOF' … EOF`.
- Several hunks: `git apply` with a unified diff.
- Renames across files: `ast-grep --pattern '…' --rewrite '…' -U app`.
- Tidy: `npx prettier --write app/blocks/Banner.tsx`.
Each result lists the files changed and the type and lint errors; fix them before the next change.
