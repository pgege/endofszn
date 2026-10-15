---
name: endofszn-dev-environment
description: EndofSzn local development facts - hosts, ports, yarn dev, environment loading, the test issuer, seeds, verification scripts, and known Docker, Nx and shell quirks. Use when running, debugging or testing EndofSzn locally, or when a local command or service misbehaves.
---

# Local development

## Running

- **Start:** `yarn dev` runs `docker compose up -d --wait` and then `nx run-many -t serve --parallel=8`.
- **Stop:** kill the whole process tree of `yarn dev` before restarting.
- **Env:** `.env` is generated from the `endofszn-local` secret (`yarn setup:local`). Nx loads `.env` for targets and refills variables that are set but empty, so overrides need explicit values. Scripts run with plain `node` don't load `.env`.

| Service | Port | Notes |
|---|---|---|
| api | 3100 | NestJS; `/api/*` |
| commerce | 3101 | Vendure server and worker; the dashboard rebuilds with `vite build --watch` |
| web | 4200 | Accounts hub on `localhost`, dashboard on `admin.localhost`, stores on `<code>.localhost` |
| gateway | 8091 | lcgw MCP gateway, local only: never built, pushed or deployed (AWS uses AgentCore Gateway; `build-push-images.sh` builds only the api, commerce and the agent) |
| agent | 8101 | Shopper agent (merchant agent planned on 8102) |
| test issuer | 8092 | Started in-process by the scripts |
| Postgres (api) | 5434 | Database `endofszn`; Prisma in schema `app` |
| Postgres (commerce) | 5433 | Database `vendure` |
| Redis | 6380 | Cache, jobs, live events |
| Keycloak | 8180 | `docker compose --profile idp-drill up -d keycloak` |

## Scripts

- **Test sign-ins:** `signInWithTestIssuer` in `scripts/test-issuer.mjs` mints test-issuer tokens and calls `authenticate`. Use it in checks instead of passwords.
- **Checks:**
  - `nx run commerce:verify-tenancy` (32 checks).
  - `nx run commerce:verify-tools` (16 checks).
  - `yarn bench`.
  - `nx run service-kit:test` (verifier unit tests).
- **Accounts:**
  - `yarn link-admin <store> <email>` points a seeded store's admin at your email.
  - `node apps/commerce/scripts/shopper-session.mjs <store> <email>` prints a shopper session.
- **Seeding a scratch database:** isolate Redis too (another port and container). The seed otherwise shares the cache and job queue with the running stack.

## Quirks

- **Dashboard showing another app:** Vendure's `DashboardPlugin` forwards `/dashboard` to a Vite dev server if one answers on `viteDevServerPort`. It's set to 3102, because another project's Vite server on 5173 was hijacking it.
- **Library changes:** commerce doesn't reload when `libs/service-kit/dist` changes. Rebuild it, then touch a commerce source file or restart.
- **Cognito sign-in in the browser:** managed login offers the email code first. Use "Try another way", and select the hidden password radio through the DOM.
- **Shell:**
  - macOS has no `timeout` command.
  - zsh runs a bare `=====` line as a command.
  - Run dependent shell steps in sequence, not in parallel.
- **Docker Desktop** crashed on parallel image builds, and registry pulls may hang. Cached images, such as `quay.io/keycloak/keycloak:26.0`, avoid pulls.
- **Test accounts:**
  - Cognito: create users with `aws cognito-idp admin-create-user` and `admin-set-user-password --permanent`, keeping passwords out of output.
  - Keycloak drill users are in `infrastructure/keycloak/endofszn-realm.json`.
