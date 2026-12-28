---
name: deploy-a-studio-design
description: Use when the person wants the design on their live site, asks to deploy, publish, go live, set live or roll back, or asks why a deployment failed.
metadata:
  title: Deploy a studio design and set it live
  audiences: [merchant]
---

## Before deploying
- Run `studio check` on the draft and fix what it finds. A version deploys only once its checks pass.
- Make sure the version you deploy is saved: the latest version is what the chat turn made. Say its number.

## Deploy
- Call `deployStudioDesign(design, version)` with `run_mutation`. The person approves every deployment.
- It returns at once with status `queued`. A fresh workspace builds every page, so it takes a few minutes. Check `studioDeployments(design: ...)` every 30 seconds or so, not more often, until the status is `ready` or `failed`.
- On `failed`, read `summary` and `problems`: the version's checks, the security scan (no `eval`, raw HTML, cookies or added scripts in the design's code), the production build, or the SEO checks (a title and a canonical URL on every page, product JSON-LD). Fix the cause in the code, run `studio check`, and deploy the new version.
- `warnings`, such as pages without a description, don't stop it. Mention them, and fix the ones that come from the code.

## Go live
- Deploying doesn't change what shoppers see. Ask the person before setting it live, with `ask_user`: "Set version 12 live now" or "Not yet".
- Call `setLiveStudioDeployment(deployment)` with `run_mutation`; the person approves it again. Then give them the address from `studioRouting { url }`.
- Catalog and content changes reach the live site by themselves: changed pages are rendered again within minutes.

## Roll back
- `rollBackStudioDeployment` returns to what was live before: the previous deployment, or the standard storefront. `studioRouting { previous canRollBack }` says which. It needs approval too.
