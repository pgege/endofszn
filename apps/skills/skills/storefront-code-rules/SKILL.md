---
name: storefront-code-rules
description: Use before writing or reviewing storefront code - getting a design into your computer, working on a change request, the rules every design keeps, how routes load data, editing files safely, and checking and pushing your work.
metadata:
  title: Storefront code rules
  audiences: [merchant]
---

## Get the design
Every storefront design is a git repository. Work happens on a change request (its own branch), merged into main as the next version.

```bash
eos designs list --fields "id name gitUrl"
eos change-requests open --artifact-id <id> --title "New hero and colours"   # prints its number, its branch cr/<n>-<slug> and the version it starts from
git clone <gitUrl> ~/work/<name> && cd ~/work/<name>
git checkout cr/<n>-<slug>
npm ci                                                                      # once per clone; packages come from the store's registry
```

- Start from the latest version. Only when the person asks to go back to an older one, add `--from-version <n>`; if your context shows them looking at an older version, ask which version to start from first.
- One change request per piece of work the person would name ("new hero", "size guide page"). Keep working on the same one until it's merged; open a new one for the next piece. Never check out one change request's branch to start another.
- Merging makes the next version exactly the change request, as its preview shows. If newer versions were merged after it started, they aren't included: bring them in first (`git fetch && git merge origin/main`, then push) when the person wants both, and say in your reply when it leaves them out. `eos change-requests list --artifact-id <id> --status open` lists the open ones with the version each started from and whether it has work yet (`eos change-requests get --artifact-id <id> --number <n>` for one).
- Already cloned: `git fetch && git checkout <branch>`.
- The computer has no other internet. `npm ci` and `npm install` reach the store's registry only.

## The codebase
React Router 7 in framework mode, prerendered (`ssr: false`), with Tailwind 4 and shadcn components in `app/components/ui`. Start every piece of work with `cat STOREFRONT.md DESIGN.md`. Leave `app/root.tsx`, `react-router.config.ts`, `vite.config.ts`, `tsconfig.json`, `eslint.config.js`, `STOREFRONT.md` and `.studio/` as they are: they hold the kit, the security policy and the build. Everything else is the design's own code. (STOREFRONT.md still mentions `studio` commands and editing on the preview; those are gone: use this skill instead.)

## References
Before guessing an API, search the references that come with the kit: `rg -n "useSearchParams" node_modules/@endofszn/storefront-kit/docs`.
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

Store data comes from `shop.*` in the kit (KIT.md lists it). Throw `new Response('Not found', { status: 404 })` when a slug has nothing. Never fetch other sites. To see what a route will get, ask the store the same thing with eos (`eos products list --filter '{"slug":{"eq":"tote"}}' --fields "id name variants { name price }"`).

## Components
- One block per file in `app/blocks`, one section per block, named for what it shows (`HeroSplit`, `ProductRow`).
- Real elements: `<button>` for actions, `<Link>` for navigation, labels for inputs, `aria-label` on icon buttons.
- Tailwind classes use the tokens (`bg-primary`, `text-muted-foreground`, `rounded-lg`), not raw colours.
- Keys come from ids or slugs, never array indexes when items can change.
- Copy is plain text inside its elements, so the person can find and change it in the code view.

## Pictures and media
Never commit pictures, video, PDFs or archives: pushes with png, jpg, webp, gif, pdf, zip and the like are refused. Pictures are the store's Assets, drawn with the kit's `Image` (catalog pictures) or `Picture` with the asset's `/media/...` preview path. A chat picture becomes an Asset with `eos files promote --id <file id>` (it asks the person), which prints its `preview`. Small inline SVG icons are fine.

## Not allowed
`eval`, `new Function`, `dangerouslySetInnerHTML`, `innerHTML`, `document.cookie`, `document.write`, `<script>`, `<iframe>`, imports from URLs, payment pages. The checkout is EndofSzn's (`useCheckout().start()`). The security scan refuses these before going live and nobody can override it.

## Editing
- Read first: `cat -n app/blocks/Hero.tsx`, `rg -n "className" app/blocks/Hero.tsx`, `rg -n "Made in small runs" app` to find where a piece of copy lives.
- Small changes: `sed -i 's/old/new/' file` or `perl -0pi -e 's/old/new/s' file` for multi-line.
- New or rewritten files: `cat > app/blocks/Banner.tsx <<'EOF' … EOF`.
- Several hunks: `git apply` with a unified diff.
- Renames across files: `npx ast-grep --pattern '…' --rewrite '…' -U app`.
- Tidy: `npx prettier --write app/blocks/Banner.tsx`.
- `git diff --stat` and `git diff` before committing show exactly what you changed.

## Check, commit, push
```bash
npm run typecheck && npm run lint && npm run build
git add -A && git commit -m "Hero: split layout with the spring collection" && git push
```

- Push only to the change request's branch; main moves only by merging.
- Fix type errors from the first one down; later ones often follow from it. Lint covers hooks, accessibility (`jsx-a11y`) and banned APIs, and runs only here, so don't skip it.
- Every push is type checked and built again on the server and gets a preview; `git push` returns when that's done and prints the results and the preview's address (or why the preview didn't build). That usually takes over 45 seconds, so the command answers "Still running: job <n>": run `job <n>` to get the push's result. Never push again, sleep or poll instead.
- Look at the result (mobile-first): `eos designs screenshot --artifact-id <id> --revision cr/<n> --path / --device phone -q | view`.
- Merge when the person is happy: `eos change-requests merge --artifact-id <id> --number <n>`. It becomes the next version; nothing goes live (publish-a-design).
