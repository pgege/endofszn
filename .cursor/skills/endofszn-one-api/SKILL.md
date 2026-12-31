---
name: endofszn-one-api
description: EndofSzn's one-API rule and code structure - GraphQL as the single way the UI talks to the API, domain Vendure plugins layered as entities, repositories, exported services and thin resolvers, and every operation usable by the assistants on the person's behalf. Use when adding or changing any API, data model, service, resolver, controller, permission, dashboard page or assistant capability in EndofSzn.
---

# One API: GraphQL over clean, importable services

## Decision

- **One way for the UI to talk to the API: GraphQL.** That's Vendure's Admin API for merchants and its Shop API for shoppers, extended by our plugins. The dashboard and storefront use it directly.
- **Every query and mutation helps the agent.** The assistants work through the same GraphQL on the person's behalf (skill `endofszn-assistants`), so anything added for the UI is usable by them at once.
- **Assistant-specific additions are welcome, as GraphQL operations on the same services.** For example:
  - a `storeOverview` query that summarizes sales and stock for the agent;
  - a change preview used by approval cards.

  The dashboard can use them too. What we avoid is a second API or a second implementation of the same logic.
- **Outside GraphQL only for technical constraints** (table below).

**Why:** one place for business logic, auth and audit; clean, reusable code; and agents can always help with anything the product can do.

## Code structure

Each domain is its own Vendure plugin in `apps/commerce/src/plugins/<domain>/`:

```
<domain>/
  <domain>.plugin.ts   imports PluginCommonModule, exports its services
  entities/            TypeORM entities, store-scoped
  services/            @Injectable services: all logic, validation, events
  api/                 GraphQL schema (with descriptions) and thin resolvers
  controllers/         only when GraphQL can't work (webhooks); thin, same services
  dashboard/           the dashboard extension for this domain
```

- **Data access:** `TransactionalConnection.getRepository(ctx, Entity)` and `ListQueryBuilder`, always passing the `RequestContext`. Transactions and store filters then apply. Raw `rawConnection` is only for bootstrap or seed code.
- **Services:** take `ctx` first and publish a Vendure event for every change. They're exported, so other plugins, event subscribers, jobs, scripts and the seed import them rather than re-implementing logic.
- **Resolvers and controllers:** map input to a service call and nothing more. Use `@Allow(...)` with an existing or custom `PermissionDefinition`, and `@Transaction()` on mutations.
- **Schema:** put `"""descriptions"""` on every type, field and argument, because the assistants learn the API from them.
- **Migrations:** Vendure migrations in `apps/commerce/src/migrations/`.
- **Domains:**
  - `tenancy`: sign-in strategies, store isolation, the store-to-tax-category mapping (`StoreTaxCategory`).
  - `stores`: provisioning, store profile, `StoreDomain`, store tax (`StoreTaxService`, `StoreTaxZoneStrategy`).
  - `payments`: Stripe Connect accounts (`StorePaymentAccount`), platform fees, the `stripe-card` payment handler and readiness checker, card payments at checkout, Stripe's webhooks.
  - `checkout`: the platform-owned parts of buying: order status links and "Find my order", shop limits, and cleanup of abandoned carts and guest records.
  - `messaging`: the bridge to the messaging service (skill `endofszn-messaging`): the outbox commerce writes events to in the same transaction as the change, the producers (orders, invitations, store details), the messaging GraphQL mounted into the Admin API (`messaging-mount.ts`, the designs pattern; both mounts share `src/graphql-forwarding.ts`), the store details messaging reads (`/internal/messaging/stores/:code`), and the bell and Settings pages. Commerce sends no email itself.
  - `designs`: EndofSzn's side of storefront designs: kaboo-workspace's artifacts schema mounted into the Admin API (`designs-mount.ts`), the render triggers that ask the workspace service to render live pages again after catalog or store changes (`design-render-triggers.ts`, coalesced per store), preview carts (`preview-carts.ts`), design activity from computers (`/internal/designs/activity`) and `DesignEvent`, and the Designs dashboard pages. The designs themselves live in the workspace service (next section).
  - `brand`: Settings > Brand (`StoreBrand`): logo, colours, fonts and corner radius, used by checkout, emails, the standard storefront and new designs; "Import from a website" (`BrandKitService.fromWebsite`).
  - `analytics`: first-party storefront events (`StorefrontEvent`). The storefront sends them with the Shop API's `recordStorefrontEvents`, through `fetch` with `keepalive` so a batch survives the page closing. No beacon route outside GraphQL. The Admin API reads aggregates (`storefrontFunnel`, `storefrontWebVitals`). `experiment-maths.ts` is kept here for the routing splits planned later.
  - `team`: members, invitations.
  - `activity`: the audit log.
  - `assistant`: assistant sessions, approvals, files attached in chats, the record of recipes the assistants loaded, the shopper's GraphQL MCP, and the middleware that lets an agent's computer call the Admin API with its command token (`ComputerTokenMiddleware`).
  - `skills`: the recipes as GraphQL (`skills`, `skill`, `recordSkillUse`), forwarded to the skills service.
  - `pictures`: making and editing store pictures (`PictureService`, `generatePicture`, `editPicture`, `Asset.picture`, `pictureAbilities`), with the providers behind a port (below).
  - `live-events`: SSE.

## Designs' graph: defined once (2026-12-29)

Storefront designs are git repositories kept by the workspace service (`apps/workspace`) with `@pgege/kaboo-workspace`'s artifacts module, which owns their GraphQL schema (`ARTIFACTS_SDL`: designs, change requests, versions, checks, previews, the live pointer, settings such as `autoPublish`). EndofSzn mounts that same schema into its one graph.

- **Served by the workspace service** at `POST /internal/designs/graphql` (the internal key), with `/internal/designs/rerender` and `/internal/designs/routing` for commerce's render triggers.
- **Commerce mounts every field** in `adminApiExtensions` (`designs/api/designs-mount.ts`, one forwarding resolver built from the SDL). Staff may read designs; changing, merging and publishing need `ManageStore`. Each call records a `DesignEvent` for the activity log and the dashboard's live stream. So the dashboard's Designs pages, the assistant (through `eos designs …`) and any other agent use one Admin API.
- **Work in git is outside GraphQL by nature:** computers clone and push over git's smart HTTP (`/api/agent/workspace/git`, the command token as the password). A push runs the push checks and builds a preview, and returns with both; the workspace service reports it to commerce (`POST /internal/designs/activity`), which logs it as the assistant's, in its run, and sends it as a live update.
- **Media stays Vendure assets in the same graph:** `assets`, `createAssets`, `importAssetFromUrl`, `saveAssistantFileAsAsset` (which also puts the picture on a product, variant or collection), and pictures made or edited (`generatePicture`, `editPicture`). Design repositories refuse picture files, so live sites always take pictures from the store's Assets.

## Outside providers behind a port (2026-10-19)

Picture making and editing goes to whichever provider the platform chooses, so no job is tied to one: providers change (Nova Canvas reached end of life on 2026-09-30) and prices fall (in October 2026 Bedrock charged $0.07 to remove a background that others did for $0.01 to $0.02).

- **The port** (`pictures/providers/picture-provider.ts`): a provider names the jobs it does (`generate`, `remove-background`, `new-background`, `extend`, `upscale`, `replace`, `recolor`) and its limits per job (sides, megapixels, shape, formats), runs one job, and reports failures as `PictureError` kinds: refused, busy, unavailable, failed. A provider may do a job natively or by chaining its own calls.
- **Written once:** the schema and resolvers, `PictureService` (sources, checks, preparing inputs to the chosen provider's limits, chat files, the cap, the activity log), the router, the shared helpers (`picture-tools.ts`: time limits, one retry when busy, image preparation with sharp), approvals, the panel and the recipes. None of them name a provider.
- **Per provider:** one adapter class in `pictures/providers/`, one line in `PICTURE_PROVIDERS`, its credentials, and a pass of the contract check (`nx run commerce:check-picture-providers`, `CHECK_PICTURE_PROVIDERS=<name>`). No new service or deployment. The adapters now: `bedrock-stability` (generation with Stable Image Ultra in `us-west-2`, `BEDROCK_PICTURE_MODEL` and `BEDROCK_PICTURE_REGION`; edits through `us.stability.*` profiles) and `local` (pictures drawn with sharp, free, for checks and offline work).
- **Choosing:** `PICTURES_PROVIDER` (default `bedrock-stability`), `PICTURES_PROVIDER_<JOB>` for one job (`PICTURES_PROVIDER_REMOVE_BACKGROUND=photoroom`), `none` to turn a job off. Switching is a restart; the activity log records which provider and model made each picture.

- **Chat file transfers** have their own small port in `assistant/services/file-transfer.ts`: S3 presigned URLs when `COMMERCE_ASSET_BUCKET` is set, commerce's signed upload route otherwise (at `ASSISTANT_FILES_URL`, as computers reach it).
- **Web research** (2026-12-15) has two ports in `web/providers/`: `WebSearchProvider` (`tavily`, `local`; `WEB_SEARCH_PROVIDER`) and `BrowserProvider` (`agentcore`, `local`; `WEB_BROWSER_PROVIDER`). Everything above the browser port (outline, actions, reading, screenshots) runs on any Playwright CDP browser, so another vendor is one adapter.
- **Computers and design builds** (2026-12-29): the workspace service starts both through kaboo-workspace's sandbox providers, chosen by `WORKSPACE_PROVIDER` (`docker` locally, `e2b` on AWS).
- **Email** (2026-12-30): the messaging service's `EmailProvider` port (`apps/messaging/src/providers`): `mailgun` on AWS, `local` (Mailpit) for development and tests, `none`; `EMAIL_PROVIDER`. One provider in production; the port keeps tests off Mailgun and a move to another provider to one adapter.

## eos: the graph as a command-line tool (2026-12-29)

The merchant agent works in a computer, so it reaches the graph through `eos`, a command-line tool generated when the computer starts from the live Admin API schema plus `apps/commerce/graphql-overlay.yaml` (descriptions, groups and file markers for Vendure's operations). Every query and mutation becomes a command (`eos <group> <verb>`, `eos search <words>`, `eos api query|mutation` for anything else), so a capability added as GraphQL is usable by the agent at once, with no tool to write. It is not a second API: each command is one GraphQL call to the normal Admin API, with the person's permissions, the approval rules and the activity log. Add descriptions for new operations to the schema (or the overlay for Vendure's own).

## Checklist for every new capability

1. Entity or custom field (store-scoped), plus a migration.
2. Service: logic, validation and events, exported from the plugin.
3. GraphQL query or mutation: thin resolver, descriptions, `@Allow` with an existing or new custom permission.
4. A Vendure event for every change, so the activity log records it.
5. The job queue or scheduler for background work, never ad-hoc timers.
6. A dashboard extension for the UI.
7. If the assistant needs steps to use it, a skill in `apps/skills/skills/<name>/SKILL.md` (`nx run skills:verify` checks its examples against the schema), or an agent-friendly query on the same service. `eos` picks the operation up when the next computer starts.

## Live updates: SSE

- **Every server-to-browser live update uses Server-Sent Events.** That covers the storefront cart and orders, catalog changes, the dashboard, and assistant chat (AG-UI over SSE).
- **Dashboard stream:** `GET /api/commerce/events/admin?vendure-token=<store>` for anyone with a role in the store (assistant sessions refused), scope `<store>:admin`: `catalog.updated` (products, variants, prices, stock), `order.updated`, `customer.updated`, `store.updated`, `team.updated`, `design.updated` (design changes, pushes from computers included; an open design page follows the assistant's change request); each with `actor` (`person`, `assistant`, `shopper` or `system`, with the person's name). The `live-events` dashboard extension (`LiveUpdates` provider) invalidates matching queries by `queryHash` and toasts changes by the assistant or a teammate. Checks: `nx run commerce:verify-live`.
- **Session cookies on stream routes:** Vendure mounts its per-API session cookies (`endofszn-shop-session`, `endofszn-admin-session`) only on `/shop-api` and `/admin-api`, so `LiveEventsPlugin` adds the matching cookie session to `/api/commerce/events` and `/api/commerce/events/admin`. Until 2026-10-15 browsers were refused there (checks used bearer tokens); `verify-live` now opens both streams with cookies only. Any new custom route a browser calls with its cookie needs the same, as `/api/commerce/assistant-files/:id` has (the assistant plugin mounts the admin cookie for it).
- **Payloads:** the SSE `data` is the service-kit envelope (`{ id, type, service, data, ts }`); our fields are in `data.data`.
- **RxJS copies:** service-kit has its own RxJS, so a controller returns its stream through `from(...)` (or another local operator); returned as is, Nest's SSE writes one empty message and closes.
- **Pattern** (`apps/commerce/src/plugins/live-events/`, `libs/service-kit/src/live-events.ts`):
  - Vendure events go to `CommerceEventPublisher`, which publishes store-scoped messages (`<store>:customer:<id>`, `<store>:catalog`, `<store>:admin`).
  - Redis pub/sub fans them out to every task, and an `@Sse` route streams them.
  - Catalog bursts are settled for 1.5 seconds, so the search index catches up first.
- **Clients:**
  - One `EventSource` per tab, which invalidates the matching queries.
  - A 35-second stale-stream watchdog, and a refetch on reconnect instead of trusting missed events.
  - Servers send heartbeats every 15 seconds.
- **Edge:** `/api/commerce/events*` and `/api/copilotkit*` use CloudFront's long-timeout `alb-stream` origin; the ALB idle timeout is 3600 seconds. HTTP/2 at CloudFront avoids the per-host connection limit.
- **WebSockets only when two-way, low-latency messaging is truly needed,** such as live co-editing or voice. That's an explicit decision, recorded here with the reason.
- **GraphQL subscriptions,** if ever needed, use the SSE transport.

## Outside GraphQL (technical constraints only)

| Route | Constraint |
|---|---|
| `/api/auth/*` and the accounts hub (api, web) | Runs before a Vendure session exists, with browser redirects |
| `/api/copilotkit*` (api), `/api/commerce/events` (commerce) | Streaming |
| `POST /api/commerce/payments/stripe/connect-webhook` and `/events` (commerce) | Stripe calls plain HTTP and signs the exact bytes, so a raw-body middleware (`apiOptions.middleware`, `beforeListen`) runs on `/api/commerce/payments/stripe` only. A thin controller over `StripeWebhookService`. Setting up payments, account sessions for Stripe's components, fees, card payments and refunds are all GraphQL |
| Webhooks from shipping providers (future) | Providers call plain HTTP; thin controllers over the plugin's services |
| `/internal/*`, health, `/media`, the shopper MCP endpoint | Machine-to-machine and infrastructure |
| `GET /api/commerce/assistant-files/:id` (commerce) | Raw bytes of a file attached to an assistant chat, for the chat's thumbnails (admin cookie) and the agent's fetch (assistant session); `?max=<px>` returns a picture at most that many pixels across (64 to 2048, as JPEG, or WebP when it has transparency), which the agents use for pictures in tool results. `?for=assistant` is what the model is given (the file, or a note to get it in the computer with `eos files get --id N`). Attaching is GraphQL (`startAssistantFileUpload`, `completeAssistantFileUpload`) around the browser's PUTs straight to storage, and so is adding one to the store (`saveAssistantFileAsAsset`) |
| `PUT/GET /api/commerce/assistant-uploads/:token` (commerce, local only) | Local development's stand-in for S3 presigned URLs: signed, expiring tokens for the browser's upload parts and the computers' copies; on AWS these go to S3 directly |
| `POST /api/agent/skills/mcp`, `GET /api/agent/skills/catalog/:audience`, `/internal/skills/bundle/:audience` (skills) | The agents' recipes: instructions from the repo, not store data, read through the shopper's MCP tool, the prompts' catalogues and the computers' bundles. Each load is checked and recorded by commerce (`/internal/assistant-skill-uses`); which recipe led to a change is GraphQL (`storeActivity.recipes`) |
| `/api/agent/workspace/mcp` (workspace) | The merchant agent's one tool, `sandbox_run`, behind the gateway |
| `/api/agent/workspace/git` (workspace) | Git's smart HTTP for design repositories; the command token is the password |
| `/api/agent/workspace/previews/<store>/<commit>/<key>/` (workspace; `preview.<domain>` on AWS) | A commit's preview build, under a signed path |
| `POST /api/messaging/providers/mailgun/events` (messaging) | Mailgun calls plain HTTP and signs each webhook (HMAC); a thin controller over `WebhooksService`. Unsigned ones get 406 |
| `POST /internal/events`, `/internal/messaging/graphql` (messaging); `GET /internal/messaging/stores/:code` (commerce) | Events from commerce's outbox, the api and the Cognito Lambda; the messaging graph, reached only by commerce's mount; the store details messaging sends with. Everything people and the assistant do with messaging is GraphQL |
| `POST /internal/designs/graphql`, `/rerender`, `/routing` (workspace); `POST /internal/designs/activity` (commerce) | The designs' own graph, reached only by commerce's mount (the internal key), render and routing requests, and pushes reported back for the activity log. Everything request-driven on designs is GraphQL |
| `/internal/workspace/tokens/resolve`, `/internal/workspace/approvals/:id/decision` (workspace) | Commerce asking whose a command token is, and the api forwarding decisions on script runs |
| `/d/*` (the local edge in the workspace service, CloudFront on AWS) | Live-site files |

The assistants reach the store only through GraphQL (the shopper's MCP tools, the merchant's `eos`), so anything an assistant should be able to do must exist as a GraphQL operation. The api service (NestJS) holds only plumbing: hand-off codes, chat threads and usage counters (Prisma, schema `app`).

## Rejected alternatives

- **A separate REST or OpenAPI tool API beside GraphQL:** two ways to reach the same logic, plus drift and a second auth path.
- **A catalog of named operations with generated OpenAPI:** upkeep for every capability. Superseded by the GraphQL MCP.
- **Business logic in resolvers or controllers:** it can't be reused by subscribers, jobs or other plugins.
- **First-store provisioning outside Vendure** (`POST /api/merchants`, `/internal/merchants`): replaced (2026-10-14) by the Admin API's `createStore`.

## Decision log

| Date | Decision | Status |
|---|---|---|
| 2026-10-13 | GraphQL is the single UI-to-API path; outside it only for technical constraints | Planned, Increment 2 |
| 2026-12-15 | Preset GraphQL tools: an MCP tool may run one fixed GraphQL operation for agent ergonomics (the web tools) | Superseded 2026-12-29 (below) |
| 2026-12-29 | The merchant agent reaches the graph through `eos`, generated from the Admin API schema and the overlay; designs' graph is kaboo-workspace's artifacts schema, served by the workspace service and mounted by commerce's `designs` plugin | Implemented |
| 2026-10-13 | Domain plugins layered as entities, services, api and dashboard, with exported services | Planned, Increment 2 |
| 2026-10-13 | Assistants use the same GraphQL through an MCP; assistant-specific GraphQL operations allowed | Planned, Increment 2 |
| 2026-10-13 | SSE for all live updates; WebSockets only when truly necessary | Shopper and dashboard streams implemented (2026-10-14) |
| 2026-10-15 | The assistants' recipes come from a separate skills service over MCP, outside GraphQL, because they're instructions for the agents rather than store data; commerce records every use, and the activity log shows it through GraphQL | Implemented |
| 2026-10-16 | A `payments` plugin for Stripe Connect; Stripe's webhooks are the only routes outside GraphQL, with the raw body on their path only | Implemented (no keys yet) |
| 2026-10-17 | Storefront checks run in a separate review service (Playwright), reached over MCP by the UI expert and over an internal route by commerce; the results live in commerce and are GraphQL | Superseded 2026-10-18 (below) |
| 2026-10-18 | The studio owns its GraphQL schema and serves it; commerce mounts the public fields into the Admin API with one generic forwarding resolver, where permissions, approvals and the activity log apply; one naming rule; IDs as `String` | Superseded 2026-12-29 (the pattern holds for designs) |
| 2026-10-18 | Studio commands are one mutation, `runStudioCommand`; preview shots, outlines and audits are queries; the terminal and review MCP endpoints are retired, so agents use only the GraphQL tools | Superseded 2026-12-29 (below) |
| 2026-10-18 | No special handling for long calls: the only long wait, for a free workspace, gives up after about 45 s with a plain "busy" answer | Superseded 2026-12-29 (the studio is gone) |
| 2026-10-18 | The studio as an agent-agnostic engine behind ports (`HostAccess`, `SiteDirectory`, `EventSink`, `CheckPack`), with EndofSzn as its host | Superseded 2026-12-29 (below) |
| 2026-10-17 | Storefront analytics events go through a Shop API mutation sent with keepalive, not a beacon route, so the one-API rule holds | Implemented |
| 2026-10-19 | Picture making and editing is a commerce plugin in the one graph, with its providers behind a port chosen by env per job, so any job can move to another provider with one adapter file and no other change | Implemented (Bedrock Stability and local adapters, both passing the contract) |
| 2026-10-25 | The studio's builder (engine, contract, toolchain, preview) moves into kaboo-studio, a public Kaboo library on npm, consumed by EndofSzn through its host and by Kaboo for dashboards as code, so one engine serves both products | Implemented 2026-12-14; superseded 2026-12-29 (EndofSzn no longer uses kaboo-studio) |

### Superseded

- **The storefront studio and its graph** (2026-10-18 to 2026-12-29: `apps/studio` hosting `@pgege/kaboo-studio`, its schema re-exported by `libs/studio-contract` and served at `/internal/studio/graphql`, commerce's `studio` plugin and `studio-mount.ts`, `runStudioCommand`, the preview app `apps/preview` and its `/_studio/*` routes, `StudioDesignEvent` and the `studio.*` live events). Replaced (2026-12-29) by designs as git repositories in the workspace service, mounted the same way by the `designs` plugin. The merchant agent now works in a computer with plain git and `eos`, so a mutation for shell commands and an engine owning drafts were no longer needed, and one engine fewer means one service, one preview app and one schema fewer to run.
- **Preset GraphQL tools** (2026-12-15: the web tools and `files_run` on the merchant MCP endpoint, `assistant/mcp/preset-tools.ts`). Replaced (2026-12-29) with the merchant MCP endpoint itself: the merchant agent uses `eos` in its computer, where each command is already one GraphQL operation with plain arguments.
- **The chat's files sandbox port** (2026-12-16: `SandboxProvider` in `files/providers/`, `FILES_SANDBOX_PROVIDER`, `agentcore` and `local`). Replaced (2026-12-29) by the agent's computer, which works with chat files through `eos files`; the files plugin and its tables are gone (migration `1798500000000-drop-files-sandbox`).

- **Every studio operation defined three times** (a REST route in the studio, a zod schema in `libs/studio-contract` and hand-written GraphQL types, resolvers and client methods in commerce) (until 2026-10-18). Replaced by the studio's one schema, mounted by commerce: three copies drifted, and the studio couldn't stand alone.
- **The studio's terminal MCP and the review service's MCP** (2026-10-17). Replaced (2026-10-18) by `runStudioCommand` and the studio's preview queries in the one graph, so permissions, approvals and the activity log apply to them like everything else.
- 2026-10-13, "Nothing is written specifically for assistants." Too strict. Assistant-specific GraphQL operations on shared services are welcome; only a separate API or duplicated logic is ruled out.
