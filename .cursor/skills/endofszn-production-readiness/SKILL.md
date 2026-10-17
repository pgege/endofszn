---
name: endofszn-production-readiness
description: EndofSzn production-readiness bar and audit checklist - browser storage and cookies, transport, rate limits, email, MFA, the activity log, observability, CI, migrations, secrets and the AWS deploy policy. Use when planning, reviewing or auditing any change for production, or when touching infrastructure/cloudformation, security, sessions or deployment.
---

# Production readiness

## Audit checklist for every change

- **Browser:** no session or ID token in localStorage or sessionStorage. Cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` on AWS. UI preferences go in the Vendure settings store.
- **Writes:** multi-step writes are atomic (one transaction, or cleanup on failure). Unique values, such as store addresses, are enforced by a database index, not by a check followed by an insert.
- **Isolation:** new data is store-scoped, and `verify-tenancy.mjs` gains a case.
- **Limits:**
  - Per IP: AWS WAF rate-based rules at CloudFront. In-memory limiters don't work across tasks.
  - Per account: caps stored in the database.
- **Audit:** every change publishes a Vendure event that the activity log records, with actor, on whose behalf and who approved.
  - The `activity` plugin: `StoreAuditEvent` rows written by one subscriber (`StoreActivityService`, the events in `RECORDED_EVENTS`) for Admin API changes, in the store the change ran in; source dashboard, assistant (with the `AssistantSession` actor and the `AssistantApproval` used: scope and expiry) or system (a context with no request).
  - Before and after values: prices from `PreviousPricesSubscriber` (a TypeORM subscriber that keeps the old price for a minute), stock from the adjustment and the new level, store details and roles from our events.
  - Request, run and tool-call IDs (`x-endofszn-run-id`, `x-endofszn-tool-call-id` from the MCP call's `_meta.toolCallId`), and the agent's turn ID (`x-endofszn-turn-id`, from `_meta['endofszn/turnId']`), which links a change to the recipes loaded in the same turn (`recipes`, "Followed: …").
  - Recipe loads: an `AssistantSkillUse` per load (recipe, title, turn, run, actor, person, store, conversation), written by commerce for the skills service and kept a year like the log, then removed by a daily task. No foreign keys, so the record outlives a store.
  - Append-only: a trigger refuses updates, and deletes younger than 365 days; a daily task removes older rows. No foreign key to the channel, so the log outlives a store.
  - Settings > Activity (`/activity`) and `storeActivity` for owners (`ManageStore`). Checks: `nx run commerce:verify-activity`.
  - A new kind of change needs its event in `RECORDED_EVENTS` and a line in `entriesOf`. Media library changes (`AssetEvent`) are recorded since 2026-10-15, so a picture the assistant adds to the store shows who did it and who approved.
  - Payments and tax (2026-10-16): `StorePaymentsEvent`, `PlatformFeeEvent` (per store, with before and after) and `StoreTaxEvent` (per region, before and after). Order notes record their text, which is how disputes show; until then every order history entry, state changes included, was logged as "Added a note to order" with no order code.
- **Secrets:**
  - Stored in Secrets Manager, never printed in output or logs.
  - Locally they come from the `endofszn-local` secret through `yarn setup:local`.
  - Service keys are rotated.
  - Stripe's keys (`STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_CONNECT_WEBHOOK_SECRET`, `STRIPE_EVENTS_WEBHOOK_SECRET`) live in an `endofszn-<env>-stripe` secret the user creates; `deploy.sh` passes its ARN to `commerce-service` (`StripeSecretArn`), and only the server reads them. Without it card payments stay off.
- **Observability:**
  - Structured JSON logs on AWS, one object per line (`time`, `level`, `service`, `requestId`, `context`, `message`): commerce (`src/logging.ts`, `APP_ENV=prod`: Vendure's logger plus one access line per request with method, path, status, duration, store, person, actor `person`/`assistant`/`shopper` and the agent run ID) and the api (`src/logging.ts`, `NODE_ENV=production`: Nest's logger plus access lines with the verified owner and store), and the skills service (the same logger as the api, plus `event: skill.loaded` per recipe served). All honour and return `x-request-id`. Locally the logs stay plain text.
  - Agent run failures (a `RUN_ERROR` event or a broken stream) log `event: agent.run.failed` from the api's `MonitoredAgent`.
  - CloudWatch alarms to the `endofszn-alarms-<env>` topic (edge stack, optional `AlarmEmail`): 10 or more 5xx in 5 minutes per service (ALB target metrics), and 3 or more failed agent runs in 5 minutes (a metric filter on the api's logs).
- **Migrations:**
  - Commerce: Vendure migrations. The dev server applies them on restart; on AWS the deploy runs them.
  - api: Prisma migrations in schema `app`, applied with `prisma migrate deploy`. The kaboo tables live in `public`, so never run `migrate dev` against it.
- **CI:**
  - Every workflow installs with `yarn install --immutable`, which fails if the `@vendure/dashboard` patch stops applying after an upgrade.
  - `commerce-ci.yml`: the server and dashboard type checks, `yarn build` (Vendure's build is stricter than the plain type check) and the dashboard build, then the image; `api-ci.yml` and `web-ci.yml` likewise for theirs; `skills-ci.yml`: type check, build, the recipe tests (a bad recipe fails them), then the image.
  - `infra-ci.yml`: `cfn-lint` on every template and `bash -n` on the deploy scripts. `yarn aws:validate` (which also calls `validate-template`) reports 0 errors before finishing.
  - Images for AWS build with `yarn aws:images`.

## Known gaps and decisions

| Gap | Decision |
|---|---|
| CloudFront reached the ALB over plain HTTP | Templates (2026-10-15, not deployed): with `DomainName` and `CertificateArn`, the ALB listener is HTTPS 443 with that us-east-1 certificate (TLS 1.3/1.2 policy) and CloudFront's origins are `https-only`. The certificate must cover every host viewers use, because CloudFront forwards the Host header. Without a custom domain it stays HTTP, since an `elb.amazonaws.com` name can't get a certificate |
| No per-client limits at the edge | Templates (2026-10-15, not deployed): a WAF web ACL on the distribution answers 429 above, per 5 minutes: `/api/auth/` 100 per IP, `/api/copilotkit` 300 per IP, `/api/agent/` 600 per `x-assistant-session` (the gateway calls from few addresses), `/admin-api` 3000 per IP, and `/shop-api` 3000 per IP (2026-10-17, for guest checkout) |
| Guest checkout opens checkout to anyone (2026-10-17) | Per IP, the WAF's `/shop-api` rule; per session, Redis counters every 10 minutes (`ShopLimitsService`: guest details 10, payment intents, payments and coupon codes 20, "Find my order" 10, cart additions 300), answered with `TOO_MANY_REQUESTS`; they fail open if Redis is down, so checkout keeps working. Stripe Radar screens card testing. Guest records hold only the email, name and phone from the form, and those with no order are deleted after 30 days with abandoned carts |
| Store emails (team invitations, order confirmations) went nowhere on AWS (`transport: none`) | Commerce sends through SES (v2) when `commerce-service` gets `SesSourceArn` and `SesFromAddress`, the same identity Cognito's codes use; `deploy.sh` passes them from `SES_SOURCE_ARN` / `SES_FROM_ADDRESS` or the identity stack |
| The dashboard copied the session token into localStorage | Patched (2026-10-14): the dashboard's API client sends the HttpOnly cookie only, and clears any old token |
| Vendure sessions defaulted to 1 year | 30 days (`sessionDuration: '30d'`); cookies `httpOnly`, `sameSite: 'lax'`, `secure` outside local development, and a 30-day `maxAge` so they outlive a browser restart like the session (checked 2026-10-15: no credential in localStorage, sessionStorage or script-readable cookies) |
| Browsers' live streams were refused (403): Vendure reads its per-API cookies only on the API paths | Fixed 2026-10-15: the stream routes get the matching cookie session; `verify-live` checks both streams with cookies only |
| Images could not install the patched dashboard: the Dockerfiles copied no `.yarn/patches` | Fixed 2026-10-15 in the api, commerce and web Dockerfiles; the commerce build gives the dashboard build 6 GB of heap |
| Sign-in state and chat threads in browser storage | oidc-client-ts keeps its state in sessionStorage and users in memory; the storefront chat picks its thread from the server's `threads/list` |
| The dashboard showed Vendure's branding, which its code calls a licensing requirement | Removed from the UI (2026-10-15): the user-menu footer, and the login and password pages, which now go to sign-in. Settings > Open-source licences (tenancy dashboard extension) carries Vendure's GPLv3 notice, with links to its source at the running version and to our dashboard patch, and lists every package bundled in the dashboard with its licence. The dashboard build generates the list (`rollup-plugin-license`, `dist/dashboard/open-source-licences.json`) and ships the patch (`open-source/vendure-dashboard-changes.patch`). The dashboard's code reaches merchants' browsers, so the GPL notice and the source stay available without Vendure-labelled screens |
| Files attached to assistant chats (2026-10-15) | Bytes in Vendure's asset storage (S3 on AWS) under `assistant-files/<random uuid>`, a key never handed out, so nothing new is public; read only through `/api/commerce/assistant-files/:id` by the person who attached them (with access to that store) and that chat's assistant session; `nosniff`, inline only for pictures and PDFs. Types by extension, with the first bytes checked for pictures, PDFs and Office files; 3.75 MB pictures and 4.5 MB documents (Bedrock's limits); 30 uploads per person per hour counted in the database. Gaps: the asset server would serve a key at `/media` if one ever leaked, files have no expiry yet (chats can't be deleted), and a deleted store leaves its files' bytes in storage |
| Vendure sent anonymous telemetry | Off (2026-10-15): `VENDURE_DISABLE_TELEMETRY=true` in both commerce containers on AWS, docker compose and commerce's Nx targets (not in the `endofszn-local` secret, which would need an AWS change) |
| SES sandbox | Production access and a verified domain with DKIM. The user's step |
| Docker image builds unverified | Build in CI. Docker Desktop crashed on parallel builds locally |
| The gateway specs bucket is unused since the MCP targets replaced the OpenAPI one | Kept with `DeletionPolicy: Retain`; empty and remove it after the next `agent-gateway` deploy |
| API-key outbound auth on AgentCore MCP server targets is unproven | Confirm on the first `agent-gateway` deploy; otherwise give commerce the gateway's OAuth or IAM identity instead |
| The skills service (2026-10-15) | Templates only: the `skills-service` stack (ECR, logs, a Fargate service behind the ALB's `/api/agent/skills/*` rule at priority 5, ahead of commerce's `/api/agent/*`), port 3103 open to the ALB's security group only, a 5xx alarm, `COMMERCE_URL` over Cloud Map with the internal key, and the gateway key on its MCP route. The WAF's `/api/agent/` rule covers it |
| Card payments have no Stripe keys yet (2026-10-16) | Code and templates done, checked without keys. The steps are in `docs/stripe-setup.md`: Connect setup (the platform profile) in the main account first, then sandboxes made with "Copy your account" (they copy Connect settings only when created), the keys (locally in `.env.local`, on AWS in `endofszn-<env>-stripe`), two event destinations on AWS (snapshot events from connected accounts, thin v2 account events from your own account) and the Connect site links before live mode. Radar, which Managed Risk requires, is on by default; its platform controls for direct charges are optional |
| Stripe webhooks without a signing secret | On AWS (`APP_ENV=prod`) they're refused with 503, so Stripe retries. Elsewhere a fixed local secret applies, so checks can sign events; it never applies on AWS |
| Store designs (2026-10-17) | Designs are data validated against the section library, so stores can't add scripts or markup; links are store paths or `https://` addresses opened with `noopener`. Preview links carry an HMAC token (from `VENDURE_COOKIE_SECRET`) for one revision in one store, valid 7 days, held in memory by the storefront and never stored. Hero and image sections serve sized WebP through the asset server (`srcset`), and the first hero loads with high priority for LCP |
| Reading the merchant's website for a brand kit (2026-10-17) | `brandKitFromWebsite` and `importDesignImage` fetch only public http(s) addresses on ports 80 and 443, with no credentials in the URL. Loopback, private, link-local (the cloud metadata address), CGNAT, multicast, reserved and IPv4-mapped addresses are refused, both as literals and as DNS answers. The check runs in the socket's own lookup, so a name can't resolve differently between check and connect. Each redirect (up to 3) is checked again. Pages are capped at 1.5 MB, stylesheets at 400 KB and pictures at 5 MB; pictures must be PNG, JPEG, WebP or GIF by type and by their first bytes, never SVG. Owners only, through the Admin API's WAF limit |
| The Design page frames the storefront (2026-10-17) | The SPA's CloudFront behaviour uses `WebResponseHeadersPolicy` (`edge.yaml`): the managed security headers with `frame-ancestors 'self' https://admin.<PlatformDomain>` instead of `X-Frame-Options: SAMEORIGIN`, so only the store itself and the dashboard can frame it. Pass `PLATFORM_DOMAIN` when deploying edge. Preview messages go only to the dashboard's origin and carry only a section id; the dashboard accepts them only from the preview frame's origin and window |
| A new store's first collections stayed empty (2026-10-17) | Vendure's worker caches channels for 30 seconds (`channelCacheTtl`), so the collection job for a store created moments ago failed with `error.channel-not-found`, and jobs ran once. `apply-collection-filters` now retries 4 times with exponential backoff from 5 seconds (`setRetries` / `setBackoff` in `vendure-config.ts`), past the cache's window; other jobs still run once |
| Tax rate changes reach other tasks within 30 seconds | Vendure caches active rates per process for 30 seconds (`taxRateCacheTtl`), so another task can price a cart with the old rate for that long; search is rebuilt after that window. Acceptable for rare rate changes |
| No Content-Security-Policy on the checkout | Next iteration: allow only EndofSzn's and Stripe's script, frame and connect hosts on `/checkout` (PCI script controls). The checkout already has its own layout without the assistant chat |
| Apple Pay, Google Pay and Link | Implemented (2026-10-17): each store's https storefront host is registered as a payment method domain on its connected account (when payments start, on an address change, at startup; recorded in `walletDomain`), and Link is requested on every account and allowed once active. Local `.localhost` hosts can't be registered, so wallets show only on AWS; confirm on the first deploy with a live store |
| Whether AgentCore Gateway relays each MCP call's `_meta` is unconfirmed | Without it the agents' turn ID doesn't reach the skills service or commerce on AWS, the run ID is used instead, and a change made after an approval isn't linked to its recipe. Confirm on the first `agent-gateway` deploy; otherwise send the turn ID as an allowed header, like the run ID |

## AWS policy

- Deploy only the stacks the user approves. So far that's `bedrock` and the dev `identity` stack; everything else is templates only.
- Validate templates with `yarn aws:validate` before finishing.
- Deploy through `./scripts/infra/deploy.sh <env> <stack>`. `api-service` and `commerce-service` need `PLATFORM_DOMAIN`. `skills-service` goes after `commerce-service` and before `agent-gateway`, whose `skills` target lists its tool.

## Decision log

| Date | Decision | Status |
|---|---|---|
| 2026-10-13 | Production audit folded into Increment 2 (browser storage, HTTPS origin, WAF, SES, MFA, audit log, CI) | Audit log implemented 2026-10-14; the rest planned |
| 2026-10-15 | The skills service is its own ECS service behind the same ALB, reaching commerce over Cloud Map; recipe loads are recorded in commerce and kept a year like the activity log | Templates only |
| 2026-10-16 | Stripe Connect with Managed Risk (Stripe carries losses and charges its fees to the merchant), keys in a user-created secret passed by ARN, webhooks verified and de-duplicated | Templates only; no keys yet |
