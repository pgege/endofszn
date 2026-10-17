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
  - `checkout`: the platform-owned parts of buying: order status links and "Find my order", the order confirmation email, shop limits, and cleanup of abandoned carts and guest records.
  - `design`: store designs as data (`StoreDesign`, `StoreDesignRevision`), validated against the shared section library in `libs/storefront-design`, which the storefront's renderer uses too, plus storefront checks and design tests (`StoreDesignExperiment`).
  - `analytics`: first-party storefront events (`StorefrontEvent`). The storefront sends them with the Shop API's `recordStorefrontEvents`, through `fetch` with `keepalive` so a batch survives the page closing. No beacon route outside GraphQL. The Admin API reads aggregates (`storefrontFunnel`, `storefrontWebVitals`); the design plugin uses the exported `StorefrontAnalyticsService` for test traffic.
  - `team`: members, invitations.
  - `activity`: the audit log.
  - `assistant`: assistant sessions, approvals, files attached in chats, the record of recipes the assistants loaded, the GraphQL MCP.
  - `agent-tools`: being retired into `assistant`.
  - `live-events`: SSE.

## Checklist for every new capability

1. Entity or custom field (store-scoped), plus a migration.
2. Service: logic, validation and events, exported from the plugin.
3. GraphQL query or mutation: thin resolver, descriptions, `@Allow` with an existing or new custom permission.
4. A Vendure event for every change, so the activity log records it.
5. The job queue or scheduler for background work, never ad-hoc timers.
6. A dashboard extension for the UI.
7. If the assistant needs steps to use it, a recipe in `apps/skills/recipes` (`nx run skills:verify` checks its examples against the schema), or an agent-friendly query on the same service. The guides keep only the always-on rules.

## Live updates: SSE

- **Every server-to-browser live update uses Server-Sent Events.** That covers the storefront cart and orders, catalog changes, the dashboard, and assistant chat (AG-UI over SSE).
- **Dashboard stream:** `GET /api/commerce/events/admin?vendure-token=<store>` for anyone with a role in the store (assistant sessions refused), scope `<store>:admin`: `catalog.updated` (products, variants, prices, stock), `order.updated`, `customer.updated`, `store.updated`, `team.updated`, `design.updated`, each with `actor` (`person`, `assistant`, `shopper` or `system`, with the person's name). The `live-events` dashboard extension (`LiveUpdates` provider) invalidates matching queries by `queryHash` and toasts changes by the assistant or a teammate. Checks: `nx run commerce:verify-live`.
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
| `/internal/*`, health, `/media`, the MCP endpoint | Machine-to-machine and infrastructure |
| `GET /api/commerce/assistant-files/:id` (commerce) | Raw bytes of a file attached to an assistant chat, for the chat's thumbnails (admin cookie) and the agent's fetch (assistant session). Attaching is GraphQL (`uploadAssistantFile`, multipart), and so is adding one to the store (`saveAssistantFileAsAsset`) |
| `POST /api/agent/skills/mcp`, `GET /api/agent/skills/catalog/:audience` (skills) | The agents' recipes: instructions from the repo, not store data, read through an MCP tool and the prompt's catalogue. Each load is checked and recorded by commerce (`/internal/assistant-skill-uses`); which recipe led to a change is GraphQL (`storeActivity.recipes`) |
| `POST /api/agent/review/mcp`, `POST /internal/review/audit` (review) | A headless browser that opens storefront pages: the UI expert's read-only tools, and commerce's internal call for the fixed checks. It holds no store data; running the checks and reading their results are GraphQL (`runStoreDesignReview`, `storeDesignReviews`) |

The assistants can't reach these, so anything an assistant should be able to do must also exist as a GraphQL operation. The api service (NestJS) holds only plumbing: hand-off codes, chat threads and usage counters (Prisma, schema `app`).

## Rejected alternatives

- **A separate REST or OpenAPI tool API beside GraphQL:** two ways to reach the same logic, plus drift and a second auth path.
- **A catalog of named operations with generated OpenAPI:** upkeep for every capability. Superseded by the GraphQL MCP.
- **Business logic in resolvers or controllers:** it can't be reused by subscribers, jobs or other plugins.
- **First-store provisioning outside Vendure** (`POST /api/merchants`, `/internal/merchants`): replaced (2026-10-14) by the Admin API's `createStore`.

## Decision log

| Date | Decision | Status |
|---|---|---|
| 2026-10-13 | GraphQL is the single UI-to-API path; outside it only for technical constraints | Planned, Increment 2 |
| 2026-10-13 | Domain plugins layered as entities, services, api and dashboard, with exported services | Planned, Increment 2 |
| 2026-10-13 | Assistants use the same GraphQL through an MCP; assistant-specific GraphQL operations allowed | Planned, Increment 2 |
| 2026-10-13 | SSE for all live updates; WebSockets only when truly necessary | Shopper and dashboard streams implemented (2026-10-14) |
| 2026-10-15 | The assistants' recipes come from a separate skills service over MCP, outside GraphQL, because they're instructions for the agents rather than store data; commerce records every use, and the activity log shows it through GraphQL | Implemented |
| 2026-10-16 | A `payments` plugin for Stripe Connect; Stripe's webhooks are the only routes outside GraphQL, with the raw body on their path only | Implemented (no keys yet) |
| 2026-10-17 | Storefront checks run in a separate review service (Playwright), reached over MCP by the UI expert and over an internal route by commerce; the results live in commerce and are GraphQL | Implemented |
| 2026-10-17 | Storefront analytics events go through a Shop API mutation sent with keepalive, not a beacon route, so the one-API rule holds | Implemented |

### Superseded

- 2026-10-13, "Nothing is written specifically for assistants." Too strict. Assistant-specific GraphQL operations on shared services are welcome; only a separate API or duplicated logic is ruled out.
