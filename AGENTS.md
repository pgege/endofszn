# EndofSzn: notes for agents

Read the matching decision skill in `.cursor/skills/` before changing one of the areas below. When a decision changes, update that skill: record the new decision and why, and move the old one under "Superseded" with the reason.

When bumping a kaboo library (`@pgege/kaboo-*`, `kaboo-workflows`), or when something breaks after a bump, read that library's `docs/upgrading.md` and `CHANGELOG.md` first: breaking changes and what to change are listed there.

- **API and code structure** (`endofszn-one-api`):
  - GraphQL is the only way the UI talks to the API: Vendure's Admin and Shop APIs, extended by our domain plugins.
  - Each plugin is layered as entities, repositories, exported services (all logic and events) and thin resolvers.
  - Every query and mutation is usable by the assistants on the person's behalf, and assistant-specific GraphQL operations on the same services are welcome.
  - Anything outside GraphQL (sign-in plumbing, streaming, webhooks, internal routes) exists only for technical reasons. A custom route that browsers call with their session cookie needs Vendure's cookie session mounted for it, as the live streams do.
  - Outside providers sit behind ports chosen by env, so any job can move to another provider with one adapter file: picture making and editing (`PictureProvider`, per job; Bedrock Stability for now) is the example.
  - Live updates use SSE (store-scoped events through Redis to `@Sse` routes). Use WebSockets only when two-way, low-latency messaging is truly needed, and record that decision in the skill.
  - Every email and notification goes through the messaging service (`apps/messaging`): commerce writes events to an outbox in the change's transaction and mounts messaging's GraphQL with one forwarding resolver (the `messaging` plugin), like designs. Commerce never sends email. The GraphQL is schema-first in `libs/messaging-contract`.
  - Storefront designs are git repositories kept by the workspace service (`apps/workspace`, on `@pgege/kaboo-workspace`'s artifacts); commerce mounts the artifacts GraphQL into the Admin API with one forwarding resolver (the `designs` plugin), so the dashboard, the assistant and `eos` use one graph, with permissions and the activity log.
- **Identity** (`endofszn-identity-auth`): Cognito only signs people in, over OIDC, swappable by env. Permissions come only from Vendure roles per store, and no token carries permissions. Cognito's codes go through its custom email sender (`apps/auth-email`) to the messaging service.
- **Messaging** (`endofszn-messaging`):
  - One pipeline for every email (event, rule, template, delivery) and one provider, Mailgun, behind the `EmailProvider` port: a domain per store now, Enterprise subaccounts per store later.
  - Each store sends from its own domain (`<address>.mail.<env domain>`, made at store creation; the store's own domain later). EndofSzn's own mail comes from `mail.<env domain>`.
  - Alerts are rules (built-in ones can be switched off, never deleted); each person's preferences and quiet hours apply on top; the bell updates live.
  - Outside production, real email reaches only the test mailboxes (`MESSAGING_DELIVER_TO`); everything else is Mailgun's test mode.
- **Tenancy** (`endofszn-tenancy-stores`):
  - Everything merchants touch is scoped to a store (a Vendure channel). Vendure's global entities, such as customer groups and tags, are not exposed to merchants.
  - An account can have many stores, with owners and staff; the platform is self-serve.
  - Each store takes cards through its own Stripe Connect account, set up in Settings > Payments with Stripe's embedded components, and sets its own tax rates per country, US state and Canadian province. Refunds happen only from the order, platform fees are set by platform admins, and checkout is EndofSzn's own page that store designs link to.
  - Storefront designs are code in git: copy lives in the code, pictures always come from the store's Assets (never bundled), work happens on change requests, a squash merge makes a numbered version, and a version goes live only past its checks and the security scan. Settings > Brand is the store's brand for checkout, emails, the standard storefront and new designs.
  - One store per chat: the assistant never works across stores; products move between stores as a file the person carries.
- **Assistants** (`endofszn-assistants`):
  - They act on behalf of the person, with only the person's permissions, through short-lived Vendure assistant sessions.
  - In the dashboard the merchant assistant is one Rovo-style panel, the assistant plugin's dashboard extension, on every page including Designs; on storefronts the shopper assistant is the storefront kit's (`@endofszn/storefront-kit/assistant`), in every design for signed-in shoppers.
  - The merchant assistant is one computer-first agent (`apps/agent/merchant.yaml`) with two tools: `sandbox_run` on its chat's computer (the workspace service) and `ask_user`. In the computer it reaches the store only with `eos` (generated from the Admin API), works on designs with plain git, shows itself pictures with `view`, and reads recipes as files in `/skills`. No delegates, no UI expert or variation builders. Every command shows in the chat as one labelled step. Prompt, recipe and tool changes go through the benchmark (`nx run workspace:bench`).
  - A command that changes the store is approved as a whole before it runs (the script card); calls from an approved run go through with the person's permissions, and an unapproved run can't change the store. Commerce's approval policy still decides which operations are free and guards direct GraphQL calls made with an assistant session (the shopper assistant's tools). Every change goes in the activity log.
  - Approvals cover one store. Questions are multiple choice; nothing waiting has a deadline, and a message sent instead skips it.
  - The merchant assistant always gets the store, the person and their page as context, and looks things up before asking.
  - Every agent keeps its own memory of a chat in kaboo-runtime's store, written as it works and read fresh every run; what the chat shows is display only, and the two are never built from each other. Stop stops everything the chat started (the agent, its sessions, its tasks) before the chat is free.
  - Files people attach stay with the chat in commerce; the assistant works with them in its computer (`eos files list|get|add|promote`) and adds one to the store only when asked, with approval.
  - The assistant looks at, edits and makes store pictures, product pictures included; they stay in the chat until the person adds one, in one approved step that can also put it on a product, variant or collection. No watermark: the activity log is the provenance.
  - Recipes are skills in the Agent Skills format, `apps/skills/skills/<name>/SKILL.md`, served by the skills service (its own ECS service): as files in the merchant's computer, through one `load_skill` tool for the shopper assistant, and as GraphQL in the Admin API. Every change starts from one.
- **Production bar** (`endofszn-production-readiness`):
  - No tokens in browser storage.
  - No Vendure branding in the UI; the open-source notices (Vendure's GPLv3 notice, our dashboard patch, every bundled package) live on Settings > Open-source licences.
  - Atomic multi-step writes, and unique values enforced by the database.
  - Limits that hold across tasks, audit, alarms, and `yarn aws:validate` passing.
  - Storefront build sandboxes have no internet: packages come only from the registry (CodeArtifact on AWS, Verdaccio locally), and `@endofszn` packages only from CI. The agents' computers do reach the internet, for research.
  - On AWS, deploy only the stacks the user approves.
  - Email: only through the messaging service; suppressions honoured on every send; the dev allowlist never set in production.
- **Local development** (`endofszn-dev-environment`): hosts, ports, the test issuer, scripts and known quirks. Every email lands in Mailpit (http://localhost:8025). The gateway (lcgw, `apps/gateway`) is local only: AWS uses AgentCore Gateway, so never build, push or deploy it.
