# EndofSzn: notes for agents

Read the matching decision skill in `.cursor/skills/` before changing one of the areas below. When a decision changes, update that skill: record the new decision and why, and move the old one under "Superseded" with the reason.

- **API and code structure** (`endofszn-one-api`):
  - GraphQL is the only way the UI talks to the API: Vendure's Admin and Shop APIs, extended by our domain plugins.
  - Each plugin is layered as entities, repositories, exported services (all logic and events) and thin resolvers.
  - Every query and mutation is usable by the assistants on the person's behalf, and assistant-specific GraphQL operations on the same services are welcome.
  - Anything outside GraphQL (sign-in plumbing, streaming, webhooks, internal routes) exists only for technical reasons. A custom route that browsers call with their session cookie needs Vendure's cookie session mounted for it, as the live streams do.
  - Outside providers sit behind ports chosen by env, so any job can move to another provider with one adapter file: picture making and editing (`PictureProvider`, per job; Bedrock Stability for now) is the example.
 - Live updates use SSE (store-scoped events through Redis to `@Sse` routes). Use WebSockets only when two-way, low-latency messaging is truly needed, and record that decision in the skill.
  - The storefront studio (`apps/studio`) is EndofSzn's host for kaboo-studio (`@pgege/kaboo-studio`), an agent-agnostic engine that owns its GraphQL schema (re-exported by `libs/studio-contract`); commerce mounts the public fields into the Admin API with one forwarding resolver, so permissions, approvals and the activity log apply. Studio commands are the `runStudioCommand` mutation, so agents need only the GraphQL tools.
- **Identity** (`endofszn-identity-auth`): Cognito only signs people in, over OIDC, swappable by env. Permissions come only from Vendure roles per store, and no token carries permissions.
- **Tenancy** (`endofszn-tenancy-stores`):
  - Everything merchants touch is scoped to a store (a Vendure channel). Vendure's global entities, such as customer groups and tags, are not exposed to merchants.
  - An account can have many stores, with owners and staff; the platform is self-serve.
  - Each store takes cards through its own Stripe Connect account, set up in Settings > Payments with Stripe's embedded components, and sets its own tax rates per country, US state and Canadian province. Refunds happen only from the order, platform fees are set by platform admins, and checkout is EndofSzn's own page that store designs link to.
  - Storefront designs are code in the studio: copy lives in the code, pictures come from the store's Assets, the studio cuts the versions, and a version goes live only past its checks and the security scan. Settings > Brand is the store's brand for checkout, emails, the standard storefront and new designs.
- **Assistants** (`endofszn-assistants`):
  - They act on behalf of the person through short-lived Vendure assistant sessions, using only the GraphQL MCP tools.
  - In the dashboard the merchant assistant is one Rovo-style panel, the assistant plugin's dashboard extension, on every page including the studio; on storefronts the shopper assistant is the web app's chat.
  - One expert merchant assistant also builds storefronts, from recipes, lookups and platform checks. The experts it asks (the UI expert's review, variation builders on scratch copies) are kaboo delegates in its own workflow and runtime, shown as nested cards the person can drill into, and it checks their work before relying on it. Agents never make versions: the studio cuts one per design a run changed, and the panel shows them as turn cards. Prompt, recipe and tool changes go through the benchmark (`nx run studio:bench`).
  - Vendure enforces approval for mutations, and every change goes in the activity log.
  - Approvals cover one store: commerce's approval policy decides what each change needs and how far a decision reaches, asks through the agent (kaboo's tool-requested approvals), remembers the answer and enforces it. Questions are multiple choice; nothing waiting has a deadline, and a message sent instead skips it.
  - The merchant assistant always gets the store, the person and their page as context, looks things up before asking, and every tool call shows in the chat as a labelled step.
  - Files people attach stay with the chat in commerce; the assistant reads them with its assistant session and adds one to the store only when asked, with approval.
 - The assistant looks at, edits and makes store pictures, product pictures included; they stay in the chat until the person adds one, in one approved step that can also put it on a product, variant or collection. No watermark: the activity log is the provenance.
  - Recipes are skills in the Agent Skills format, `apps/skills/skills/<name>/SKILL.md`, served by the skills service (its own ECS service) through one `load_skill` tool and as GraphQL in the Admin API. Every change starts from one; the chat shows which, and the activity log names it.
- **Production bar** (`endofszn-production-readiness`):
  - No tokens in browser storage.
  - No Vendure branding in the UI; the open-source notices (Vendure's GPLv3 notice, our dashboard patch, every bundled package) live on Settings > Open-source licences.
  - Atomic multi-step writes, and unique values enforced by the database.
  - Limits that hold across tasks, audit, alarms, and `yarn aws:validate` passing.
  - Storefront sandboxes have no internet: packages come only from the registry (CodeArtifact on AWS, Verdaccio locally), and `@endofszn` packages only from CI.
  - On AWS, deploy only the stacks the user approves.
- **Local development** (`endofszn-dev-environment`): hosts, ports, the test issuer, scripts and known quirks. The gateway (lcgw, `apps/gateway`) is local only: AWS uses AgentCore Gateway, so never build, push or deploy it.
