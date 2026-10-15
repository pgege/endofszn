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
- **Secrets:**
  - Stored in Secrets Manager, never printed in output or logs.
  - Locally they come from the `endofszn-local` secret through `yarn setup:local`.
  - Service keys are rotated.
- **Observability:** structured JSON logs with request ID, person, actor and store. CloudWatch alarms for 5xx rates and failed agent runs.
- **Migrations:**
  - Commerce: Vendure migrations. The dev server applies them on restart; on AWS the deploy runs them.
  - api: Prisma migrations in schema `app`, applied with `prisma migrate deploy`. The kaboo tables live in `public`, so never run `migrate dev` against it.
- **CI:**
  - `yarn install --immutable` fails if the `@vendure/dashboard` patch stops applying after an upgrade.
  - Images build with `yarn aws:images`.
  - `yarn aws:validate` reports 0 errors.

## Known gaps and decisions

| Gap | Decision |
|---|---|
| CloudFront reaches the ALB over plain HTTP | HTTPS listener with an ACM certificate; origins `https-only` (planned) |
| The dashboard copies the session token into localStorage | Patch it to rely on the cookie (planned) |
| Vendure sessions default to 1 year | 30 days (planned) |
| Vendure sends anonymous telemetry | `VENDURE_DISABLE_TELEMETRY=true` (planned) |
| SES sandbox | Production access and a verified domain with DKIM. The user's step |
| Docker image builds unverified | Build in CI. Docker Desktop crashed on parallel builds locally |
| The gateway specs bucket is unused since the MCP targets replaced the OpenAPI one | Kept with `DeletionPolicy: Retain`; empty and remove it after the next `agent-gateway` deploy |
| API-key outbound auth on AgentCore MCP server targets is unproven | Confirm on the first `agent-gateway` deploy; otherwise give commerce the gateway's OAuth or IAM identity instead |

## AWS policy

- Deploy only the stacks the user approves. So far that's `bedrock` and the dev `identity` stack; everything else is templates only.
- Validate templates with `yarn aws:validate` before finishing.
- Deploy through `./scripts/infra/deploy.sh <env> <stack>`. `api-service` and `commerce-service` need `PLATFORM_DOMAIN`.

## Decision log

| Date | Decision | Status |
|---|---|---|
| 2026-10-13 | Production audit folded into Increment 2 (browser storage, HTTPS origin, WAF, SES, MFA, audit log, CI) | Planned |
