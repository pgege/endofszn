---
name: endofszn-dev-environment
description: EndofSzn local development facts - hosts, ports, yarn dev, environment loading, the test issuer, seeds, verification scripts, and known Docker, Nx and shell quirks. Use when running, debugging or testing EndofSzn locally, or when a local command or service misbehaves.
---

# Local development

## Running

- **Start:** `yarn dev` runs `docker compose up -d --wait` and then `nx run-many -t serve --parallel=8`.
- **Stop:** kill the whole process tree of `yarn dev` before restarting.
- **Env:** `.env` is generated from the `endofszn-local` secret (`yarn setup:local`). Nx loads `.env` for targets and refills variables that are set but empty, so overrides need explicit values. Scripts run with plain `node` don't load `.env`. Commerce's Nx targets also set `TZ=UTC` and `VENDURE_DISABLE_TELEMETRY=true` themselves.
- **Signing out** ends all of that person's sessions, so a check suite that signs out a seeded admin (such as `admin@northside.test`) also signs that admin out of an open dashboard tab.

| Service | Port | Notes |
|---|---|---|
| api | 3100 | NestJS; `/api/*` |
| commerce | 3101 | Vendure server and worker; the dashboard rebuilds with `vite build --watch` |
| skills | 3103 | The recipe service (`apps/skills`): the `load_skill` MCP and the catalogues, from `apps/skills/recipes`, read at startup |
| review | 3104 | The storefront review service (`apps/review`): Playwright and axe, the `audit_page` and `capture_page` MCP, and commerce's internal audit route. Locally it uses Playwright's cached Chromium (`~/Library/Caches/ms-playwright`, from `npx playwright install chromium` at the `playwright-core` version) or `CHROMIUM_PATH`, unthrottled unless `REVIEW_THROTTLE=true` |
| web | 4200 | Accounts hub on `localhost`, dashboard on `admin.localhost`, stores on `<code>.localhost` |
| gateway | 8091 | lcgw MCP gateway, local only: never built, pushed or deployed (AWS uses AgentCore Gateway; `build-push-images.sh` builds only the api, commerce, skills, review and the agent). MCP targets `shopper` and `merchant` on commerce, `skills` and `review`; it waits for commerce, skills and review before starting |
| agent | 8101, 8102, 8103 | Shopper agent (`config.yaml`), merchant agent (`merchant.yaml`) and UI expert (`ui-expert.yaml`, called by the merchant agent's `review_storefront`), all from `nx run agent:serve` |
| test issuer | 8092 | Started in-process by the scripts |
| Postgres (api) | 5434 | Database `endofszn`; Prisma in schema `app` |
| Postgres (commerce) | 5433 | Database `vendure` |
| Redis | 6380 | Cache, jobs, live events |
| Keycloak | 8180 | `docker compose --profile idp-drill up -d keycloak` |

## Scripts

- **Test sign-ins:** `signInWithTestIssuer` in `scripts/test-issuer.mjs` mints test-issuer tokens and calls `authenticate`. Use it in checks instead of passwords.
- **Checks:**
  - `nx run commerce:verify-tenancy` (51 checks, including files attached to chats: only their owner opens them, and nobody else can add them to a store).
  - `nx run commerce:verify-stores` (store details: name, address and redirects, currency, tax, region).
  - `nx run commerce:verify-team` (invitations, joining, roles, the last-owner guard).
  - `nx run commerce:verify-assistant` (assistant sessions: the exchange, reuse, one API, expiry, sign-out).
  - `nx run commerce:verify-merchant-tools` (the GraphQL MCP endpoints with the SDK's client: tools, annotations, guides, limits, the deny-list, permissions).
  - `nx run commerce:verify-approvals` (asking, deciding, single-use and chat approvals, per-order subjects, the decision route's checks, the cart).
  - `nx run commerce:verify-activity` (the activity log: wording, before and after, append-only, who can read it).
  - `nx run commerce:verify-live` (the dashboard's live stream: access, events and their actor).
  - `nx run commerce:verify-payments` (38 checks, no Stripe keys needed: who can see payments and change fees, card eligibility, webhook signatures and de-duplication, a locally signed `payment_intent.succeeded` settling an order once, a refund update, a dispute note). It marks a store's Stripe account active and the order's PaymentIntent with SQL, and signs events with `STRIPE_CONNECT_WEBHOOK_SECRET`, or the fixed local secret when that's unset.
  - `nx run commerce:verify-guest-checkout` (37 checks: signed-out carts with no customer, one guest record per store and email, accounts kept separate, paying with the test card, status links and "Find my order", the confirmation email and its link, the per-session limit, and the 30-day cleanup run with `runScheduledTask`). It backdates rows with SQL, so it needs `COMMERCE_DATABASE_URL` like `verify-payments`.
  - `nx run commerce:verify-checkout` (42 checks: checkout and cart settings and their validation, the activity log, staff refused, the storefront's checkout and cart payloads, add-ons from a collection, chosen products or the cart's collections and never what's in the cart, fields kept on the cart without a customer, discount codes, and what the merchant sees on the order). It waits for the worker to fill a new store's collection, which can take about 35 seconds (see Quirks).
  - `nx run commerce:verify-design` (69 checks: the starting design and the library, validation with readable errors, references only to the store's own images and collections, revisions and stale drafts refused, preview links bound to one store, publish, schedule run with `runScheduledTask`, cancel, revert, compare, a document checked before saving, the storefront checks on demand and weekly with the owner's email, brand kit reads refused for non-public addresses, the activity log, staff refused). It backdates the schedule with SQL, so it needs `COMMERCE_DATABASE_URL`, and the weekly run queues every store with a live design, so it can wait a few minutes.
  - `nx run commerce:verify-analytics` (40 checks: consent by country, event validation, the funnel and real-visit vitals, another store's numbers, the 90-day cleanup run with `runScheduledTask`, the test guard on thin and on simulated traffic, sticky assignment, preview links outside tests, publishing blocked during a test, results, stopping with publish, the activity log, staff refused). It inserts traffic with SQL, so it needs `COMMERCE_DATABASE_URL`.
  - `nx run review:verify` (11 checks: the review tools through the SDK's client, a live page and a draft on both screens, a broken link and a missing page, screenshots, other addresses refused, the internal key).
  - `nx run storefront-design:test` (the section library's own tests, after its build).
  - `nx run commerce:verify-tax` (29 checks: rates per region, the state rate winning, listings and search, carts re-priced, isolation, staff refused). Search follows a rate change only after Vendure's 30-second rate cache in the worker, so it takes about 40 seconds.
  - Assistant session records are cached per process, since they never change; to test expiry with SQL, use a session the process hasn't seen yet. Emails land in `apps/commerce/static/email/test-emails/` (and `http://localhost:3101/mailbox`).
  - `nx run commerce:verify-tools` (17 checks: the shopper's tasks through the shopper MCP, and identity through the gateway).
  - `nx run skills:test` (recipe parsing, no stack needed) and `nx run skills:verify` (13 checks: the catalogues, every recipe example against the live schema, sessions and audiences, close names, the gateway, and the activity log naming the recipe after an approval).
  - `uv run python smoke_test.py` in `apps/gateway`, with `ASSISTANT_SESSION` set: a tool call through the gateway.
  - `yarn bench`.
  - `nx run service-kit:test` (verifier unit tests).
  - Dashboard extensions: `tsc --noEmit -p tsconfig.dashboard.json --skipLibCheck --target ES2022` in `apps/commerce`, reading only the errors outside `node_modules`. The Vendure dashboard ships `.tsx` sources that don't typecheck on their own.
- **Accounts:**
  - `yarn link-admin <store> <email>` points a seeded store's admin at your email.
  - `node apps/commerce/scripts/shopper-session.mjs <store> <email>` prints a shopper session.
- **Seeding a scratch database:** isolate Redis too (another port and container). The seed otherwise shares the cache and job queue with the running stack.

## Quirks

- **Dashboard showing another app:** Vendure's `DashboardPlugin` forwards `/dashboard` to a Vite dev server if one answers on `viteDevServerPort`. It's set to 3102, because another project's Vite server on 5173 was hijacking it.
- **Library changes:** commerce doesn't reload when `libs/service-kit/dist` or `libs/storefront-design/dist` changes. Rebuild the library, then touch a commerce source file or restart. The web app and the dashboard read `libs/storefront-design/src` directly (its package's `import` condition), so they pick up changes at once.
- **Recipe changes:** the skills service reads `apps/skills/recipes` at startup, and the agents read its catalogue when they start, so restart `yarn dev` after adding or renaming a recipe; touching a source file without changing it doesn't restart the watcher. `skills:verify` validates the examples from the files, but its catalogue check needs the restart.
- **New stores in the worker:** the worker caches channels for 30 seconds, so a job for a store made moments ago fails with `error.channel-not-found`; collection jobs retry past that window (`attempt 3 of 5` in the log is expected). Failed job reasons are in Redis: `HGET bull:vendure-job-queue:<id> failedReason` in `endofszn-redis`.
- **"Product not found for variant!" from the search indexer:** Vendure re-applies every store's collections after any product change, in the changing store's context. Collection contents stay right; only the index update for the other stores' variants fails, and those were indexed by their own store's events.
- **Dashboard rebuilds:** every dashboard build rewrites `src/gql/graphql.ts`, so `vite.config.mts` keeps `src/gql` out of the build watcher (otherwise each build triggers the next), and commerce's dev server restarts once per dashboard edit. After adding a plugin or changing the GraphQL schema, restart `yarn dev`: a running dashboard watcher keeps the plugin list and the schema types it started with.
- **lcgw and identity:** lcgw's MCP targets keep one upstream connection and send the first caller's `Authorization` on it, so anything that calls commerce's MCP through the gateway must put the assistant session in the call's `_meta` (`endofszn/assistantSession`), as the agents and `yarn bench` do. Calling commerce's MCP endpoints directly, `Authorization` works.
- **Agent start:** the agent loads its MCP tools when it starts, so `serve.py` loads its guide from commerce (`ASSISTANT_GUIDE_URL`) and its recipe catalogue from the skills service (`SKILLS_CATALOG_URL`), and waits up to 2 minutes for the gateway's port. lcgw in turn lists commerce's MCP tools when it starts, so after a commerce schema change that adds no tool, nothing needs restarting. A change to `guides.ts` reaches the agents only after they restart.
- **Recipe edits:** the skills service reads the recipes when it starts (its watcher covers only `src`), and the agents read the catalogue when they start, so restart `yarn dev` after adding or editing a recipe, then run `nx run skills:verify`.
- **Storefront analytics locally:** there's no CloudFront country header, so the consent banner always shows. Remove `endofszn:analytics-consent` from the store's localStorage to be asked again. Events arrive in batches about 2 seconds apart, and INP and CLS only when the tab is hidden. React's development StrictMode runs effects twice, so the tracker drops an identical event repeated within a second.
- **Time zone:** commerce's Nx targets run with `TZ=UTC`, like the containers on AWS. Its `timestamp` columns hold the Node process's wall time, so in SQL against them, shift stored values (`"expiresAt" - interval '8 days'`) rather than comparing with `now()`.
- **Dashboard build memory:** with the assistant panel (CopilotKit and kaboo-react in the bundle), a dashboard build peaks around 4 GB, Node's default heap. The serve target gives the watcher 8 GB and the commerce image's build 6 GB; a watcher that runs out stops the whole `yarn dev`.
- **Browser automation on the dashboard:** sign in from the page itself: mint a test-issuer ID token with a small local CORS helper (the issuer sends no CORS headers) and call `authenticate` from a static admin-host URL such as `/dashboard/open-source-licences.json` (the dashboard itself redirects to the accounts hub, where `/admin-api` is a 404), so the HttpOnly cookie is set and no token passes through the tools. To attach a file in the assistant chat, draw it on a canvas in the page and set it on the chat's hidden file input with a `DataTransfer`; CDP's file-input commands are refused. The api's health check is `/api/health`. Base UI menus (store picker, user menu) don't open while the automated tab has no focus; select a store by setting `activeChannelId` in `vendure-user-settings` and `vendure-selected-channel-token` in localStorage, then reload. A full page load (navigating by URL) can put the default store back, which shows as empty lists or "not authorized"; select the store again on that page. In the assistant chat, Enter sends and the send button turns into Stop while the run lasts, so clicking it after Enter stops the run (the api logs `Agent run failed: This operation was aborted`). "New conversation" remounts the chat, which drops anything typed before it settles.
- **The dashboard patch** (`.yarn/patches/@vendure-dashboard-npm-3.8.0-*.patch`): it changes the page title, the store picker, the user menu (no Vendure footer), the API client (no token in localStorage), the layout's dock spacers, the profile page, the login and password pages (all go to sign-in) and the Insights totals. The dashboard build ships the patch at `/dashboard/open-source/vendure-dashboard-changes.patch` for the open-source licences page. `yarn patch @vendure/dashboard@npm:3.8.0` hands out the unpatched package, and `yarn patch-commit -s` writes the folder's whole difference over the patch file: copy every file the patch already changes (`rg '^diff --git' <patch>`) from the installed `apps/commerce/node_modules/@vendure/dashboard` into the folder, make the new change, commit, then `yarn install` and check the installed files.
- **Migrations:** commerce runs pending migrations at startup, and the dev server restarts as soon as a file appears in `src/migrations`. Stop `yarn dev` before `nx run commerce:migration-generate`, and finish editing the migration (data copies, for example) before starting it again.
- **Startup alignment:** the server adds missing store payment methods, tax regions (a zone per country, US state and Canadian province) and store tax categories when it starts. The first start after a reset takes a few seconds longer; the zones show in Vendure's caches within 30 seconds.
- **Starting `yarn dev` from an agent:** run it as its own long-running process. Started inside a subshell that then exits (`( yarn dev & )`), the commerce server and the dashboard watcher stop with it while the worker keeps running, so commerce never answers.
- **Stripe locally** (step by step in `docs/stripe-setup.md`): the four `STRIPE_*` values go in the repo root's `.env.local`, which Nx loads before `.env` and `yarn setup:local` never overwrites; the webhook secrets are the developer's own Stripe CLI secret (`stripe listen --print-secret`, the same for both routes). `yarn stripe:listen` forwards the sandbox's events: two `stripe listen` processes, because CLI 1.54 can't send snapshot and thin events to one destination (`--thin-events` and `--forward-thin-to` are deprecated). Without keys the storefront offers the test card and Settings > Payments says card payments aren't available.
- **Cognito sign-in in the browser:** managed login offers the email code first. Use "Try another way", and select the hidden password radio through the DOM.
- **Shell:**
  - macOS has no `timeout` command.
  - zsh runs a bare `=====` line as a command.
  - Run dependent shell steps in sequence, not in parallel.
- **Docker Desktop** crashed on parallel image builds, and registry pulls may hang. Cached images, such as `quay.io/keycloak/keycloak:26.0`, avoid pulls.
- **Test accounts:**
  - Cognito: create users with `aws cognito-idp admin-create-user` and `admin-set-user-password --permanent`, keeping passwords out of output.
  - Keycloak drill users are in `infrastructure/keycloak/endofszn-realm.json`.
