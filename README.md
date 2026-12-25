# EndofSzn

Multi-tenant commerce on Vendure, with AI assistants and storefronts built as code in the studio.
Decisions and conventions live in `AGENTS.md` and the decision skills in `.cursor/skills/`.

## Prerequisites

- Node.js 24, Yarn 4 (`corepack enable`)
- Docker
- Python 3.13 and `uv` (the agents and the local gateway)
- AWS CLI with access to the account (Bedrock, Cognito, the `endofszn-local` secret)
- AWS Session Manager plugin, to reach dev's sandbox machine (`brew install --cask session-manager-plugin`; it asks for your Mac password)
- cloudflared, so dev's sandboxes can reach your local Shop API for production checks (`brew install cloudflared`)

## Local development

```bash
yarn install
yarn setup:local   # writes .env from the endofszn-local secret
yarn dev           # docker compose (Postgres, Redis, Verdaccio) + every service
```

Hosts and ports (from `.cursor/skills/endofszn-dev-environment/SKILL.md`):

| Service | Address |
|---|---|
| Accounts, dashboard, checkout | `localhost:4210`, `admin.localhost:4210`, `checkout.localhost:4210` |
| Standard storefront | `<store>.localhost:4210` |
| Live studio sites (local edge) | `<address>.localhost:4400` |
| Studio preview | `preview.localhost:4310` |
| api, commerce, skills, studio | 3100, 3101, 3103, 3105 |
| Agents, local MCP gateway | 8101 (shopper), 8102 (merchant), 8091 |

### Sandboxes (E2B on dev)

Sandboxes run on dev's E2B machine (it needs x86-64 Linux with KVM, so it can't run on a Mac). It sits in a
private subnet; your laptop reaches it through a Session Manager tunnel:

```bash
yarn aws:sandbox dev status     # running or stopped
yarn aws:sandbox dev start      # about 7 minutes to healthy; ~$12 a day while running
yarn aws:sandbox dev tunnel     # leave running: localhost:13000 (API) and :13002 (sandboxes)
cd tools/sandbox-smoke && npm install && npm run smoke   # checks it end to end, through the tunnel
yarn aws:sandbox dev check      # checks it from inside AWS, as dev's studio uses it (after any sandbox or studio deploy)
yarn aws:sandbox dev stop       # when nobody needs it; data, templates and the key are kept
```

`tunnel` writes `.env.sandbox.local` (git-ignored): E2B's address and key, dev's CodeArtifact, and the address
of a Cloudflare quick tunnel back to this laptop, which forwards only `/shop-api` (production checks pre-render
with your local store data) and the studio's `/_studio/sandbox/` route (the `studio` program inside sandboxes).
Leave it running. If Cloudflare drops the quick tunnel (after sleep or a network change), it opens a new one and
rewrites the file; the studio takes the new address in and replaces sandboxes made for the old one.

To run the local studio's design sandboxes on E2B, put `STUDIO_WORKSPACES=e2b` in `.env.local` and start the
studio after the tunnel. Without it, designs run in local Docker sandboxes (`endofszn/studio-sandbox:local`).

When `templates/storefront`'s lockfile changes, rebuild the E2B template so new sandboxes start with its packages
(`yarn aws:sandbox dev template` with no tunnel running; CI does this after a template release).

Checks: `nx run studio:verify`, `nx run commerce:verify-*`, `nx run api:verify-runs`, `nx run agent:test`,
and the assistant benchmark `nx run studio:bench`.

## Project structure

```
apps/
  api/        NestJS: sign-in hand-off, host-to-store lookup, the chat runtime (kaboo-runtime)
  commerce/   Vendure server, worker and dashboard, with the domain plugins
  web/        Accounts host, checkout host and the standard storefront
  studio/     Host for @pgege/kaboo-studio (designs as code, previews, checks, deployments)
  preview/    The studio's preview app, built from kaboo-studio
  agent/      Shopper and merchant agents (kaboo-workflows on Bedrock)
  skills/     The recipes the assistants load (load_skill)
  gateway/    Local MCP gateway only; AWS uses AgentCore Gateway
libs/         service-kit, store-brand, storefront-kit, studio-contract
templates/    The storefront template designs start from
infrastructure/cloudformation/   One template per stack
scripts/infra/                   Deploy, validate, images, web, destroy
```

## AWS

Everything is CloudFormation, deployed with the scripts in `scripts/infra/` (see
`.cursor/skills/endofszn-production-readiness/SKILL.md` for the order, parameters and policy):

| Script | Does |
|---|---|
| `yarn aws:validate` | cfn-lint and validate-template on every template |
| `yarn aws:deploy <env> [stacks]` | Deploys stacks in order, building missing images |
| `yarn aws:images <env>` | Builds and pushes the service images |
| `yarn aws:web <env>` | Uploads the web app and preview to the web bucket (keeps live sites) |
| `yarn aws:destroy <env>` | Removes an environment's stacks |

Environments are `dev` and `staging` (production-grade), in one account in us-east-1. Deploy only the
stacks that have been approved.
