# EndofSzn

Multi-tenant commerce on Vendure, with AI assistants and storefront designs built as code in git.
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
| Live design sites (local edge, served by the workspace service) | `<address>.localhost:4400` |
| api, commerce, skills, workspace | 3100, 3101, 3103, 3106 |
| Agents, local MCP gateway | 8101 (shopper), 8102 (merchant), 8091 |

The workspace service runs the merchant agent's computers and keeps the designs. Build its images once:
`docker build -t endofszn/workspace-computer:local tools/workspace-computer` and
`docker build -t endofszn/studio-sandbox:local tools/storefront-toolchain` (the design build sandbox).

### Sandboxes (E2B on dev)

Sandboxes run on dev's E2B machine (it needs x86-64 Linux with KVM, so it can't run on a Mac). It sits in a
private subnet; your laptop reaches it through a Session Manager tunnel:

```bash
yarn aws:sandbox dev status     # running or stopped
yarn aws:sandbox dev start      # about 7 minutes to healthy; ~$12 a day while running
yarn aws:sandbox dev tunnel     # leave running: localhost:13000 (API) and :13002 (sandboxes)
cd tools/sandbox-smoke && npm install && npm run smoke   # checks it end to end, through the tunnel
yarn aws:sandbox dev stop       # when nobody needs it; data, templates and the key are kept
```

`tunnel` writes `.env.sandbox.local` (git-ignored): E2B's address and key, dev's CodeArtifact (`STOREFRONT_*`),
and the address of a Cloudflare quick tunnel back to this laptop, which forwards only `/shop-api`, so design builds
pre-render with your local store data. Leave it running. If Cloudflare drops the quick tunnel (after sleep or a
network change), it opens a new one and rewrites the file.

To run the local workspace service's computers and design builds on E2B, start it with `WORKSPACE_PROVIDER=e2b`
and the tunnel's settings loaded (`set -a; . .env.sandbox.local`). Without them, both run in local Docker.

When `templates/storefront`'s lockfile changes, rebuild the E2B build template so new sandboxes start with its
packages (`yarn aws:sandbox dev template` with no tunnel running; CI does this after a template release).
`yarn aws:sandbox dev computer-template` builds the agents' computer template from `tools/workspace-computer`.

Checks: `nx run workspace:verify`, `nx run workspace:verify-designs`, `nx run commerce:verify-*`,
`nx run api:verify-runs`, `nx run agent:test`, and the assistant benchmark `nx run workspace:bench`.

## Project structure

```
apps/
  api/        NestJS: sign-in hand-off, host-to-store lookup, the chat runtime (kaboo-runtime)
  commerce/   Vendure server, worker and dashboard, with the domain plugins
  web/        Accounts host, checkout host and the standard storefront
  workspace/  The agents' computers (sandbox_run, eos) and storefront designs as git (@pgege/kaboo-workspace):
              change requests, versions, checks, previews, publishing and the local edge
  agent/      Shopper and merchant agents (kaboo-workflows on Bedrock)
  skills/     The recipes (Agent Skills): files in the merchant's computer, load_skill for the shopper
  gateway/    Local MCP gateway only; AWS uses AgentCore Gateway
libs/         service-kit, store-brand, storefront-kit
templates/    The storefront template designs start from
tools/        workspace-computer (the computer image), storefront-toolchain (design builds, kit release)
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
| `yarn aws:web <env>` | Uploads the web app to the web bucket (keeps live sites and previews) |
| `yarn aws:destroy <env>` | Removes an environment's stacks |

Environments are `dev` and `staging` (production-grade), in one account in us-east-1. Deploy only the
stacks that have been approved.
