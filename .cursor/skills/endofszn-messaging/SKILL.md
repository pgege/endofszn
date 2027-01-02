---
name: endofszn-messaging
description: EndofSzn messaging - every email and notification goes through the messaging service (apps/messaging) - the event catalogue and GraphQL contract (libs/messaging-contract), the email document and renderer (libs/email), commerce's outbox and mount (plugins/messaging), rules, preferences, quiet hours, the bell, digests, Mailgun behind the EmailProvider port, platform and store sending domains, Cognito's custom email sender (apps/auth-email), webhooks, suppressions, the dev delivery allowlist, and the phases still to come (forms, the email editor, campaigns). Use when working on emails, notifications, alerts, the bell, Settings > Notifications or Email sending, Mailgun, sending domains, sign-in code emails, order or invitation emails, forms, campaigns or the messaging stack.
---

# Messaging: notifications and email

Explained end to end, for people new to email, in the debrief artifact: https://claude.ai/artifact/SWTcK3xgARiMAJhT9mr8X1

## Decisions

- **One pipeline for every email** (2026-12-30): event, rule, template, delivery. Commerce never sends email: it writes events to an outbox (`messaging_outbox`) in the same transaction as the change, through blocking event handlers (`plugins/messaging/producers`), and a Vendure job (`messaging-outbox`, 11 retries with backoff, plus a minutely sweep) delivers them to messaging's `/internal/events`. Messaging stores each event once (its id is the key), finds the rules, and creates inbox items, deliveries and digest items. Vendure's EmailPlugin, its templates and SES sending are gone.
- **One provider: Mailgun** (2026-12-30), behind the `EmailProvider` port (`apps/messaging/src/providers`: `mailgun`, `local` for Mailpit, `none`; `EMAIL_PROVIDER`). Postmark was ruled out (it bans cart-abandonment email and suspends the whole account for one customer); Resend has no isolation between tenants; SendGrid caps subaccounts at 15 by default. Now: Scale, a domain per store (each with its own suppressions, stats, webhooks and tracking). Later: Enterprise subaccounts per store (`MAILGUN_SUBACCOUNTS=true`; every call adds `X-Mailgun-On-Behalf-Of`).
- **The GraphQL is schema-first and shared** (2026-12-30): `libs/messaging-contract/src/schema.graphql` is written by hand; `yarn codegen` makes `src/generated` (the text and TypeScript types; CI fails when out of date). Messaging serves it at `/internal/messaging/graphql` (`makeExecutableSchema` + `graphql()`); commerce mounts the same text in the Admin API (`plugins/messaging/api/messaging-mount.ts`, the designs pattern; both use `src/graphql-forwarding.ts`). Commerce checks `ManageMarketing` (owners and staff) or SuperAdmin for platform fields, and passes the store, the person and the assistant's run in headers the internal key vouches for. Messaging filters every query by the store and person in those headers, never by arguments.
- **Rules** (`msg_rule`): built-in ones come from the catalogue (`libs/messaging-contract/src/catalogue.ts`) and can be changed or switched off where allowed, never deleted (order confirmation, shipped and delivered emails, invitation, sign-in codes, new orders to owners, card payments that need a person, the assistant waiting or finished). `order.shipped` and `order.delivered` (2027-01-01) come from commerce's fulfilment transitions through the outbox (the payload is built after the commit: the shipment's carrier, tracking number and http(s)-only tracking link, its items, and whether the whole order has got that far) and email the shopper from the store's sender with the `shipment` data block and the order link; the store can switch them off. Why: shoppers otherwise only learned their order shipped by going back to Find my order. `payment.attention` (2026-12-31: a card payment was charged but couldn't be placed, so a person decides to fulfil or refund) goes to owners in the bell and by email, and the rule can't be switched off. Store alerts reach roles, team members by user id, or outside addresses (email only). Each person's preferences (event × in-app / email, instant / hourly / daily) decide how the built-in team alerts reach them; for store alerts someone set up, the rule's channels and frequency stand and a person can only switch a channel off for themselves (so an owner's in-app-only alert never emails staff). Quiet hours apply to every notification email.
- **Senders and domains:** EndofSzn's own mail (merchant codes, invitations, alerts) from `noreply@mail.<env domain>`; each store from `hello@<address>.mail.<env domain>`, created at store creation (Mailgun domain, records published in our Route 53 zone, verified automatically; the service may only change records under `mail.<env domain>`). A store's address change moves its platform domain; the old one works 90 more days. Custom domains (the store's own) are phase 4.
- **The bell:** inbox items live in messaging and reach the open dashboard over commerce's admin stream, on the person's own scope (`<store>:person:<userId>`, `notification.created` / `notification.read`). A `?chat=<id>` dashboard link opens that chat in the assistant panel.
- **Assistant alerts:** the api tells messaging when a merchant run ends waiting for the person (an interrupt: a question or an approval), in the bell by default, and when a run longer than 2 minutes finishes.
- **Cognito's codes** (2026-12-30): both pools use a custom email sender, `apps/auth-email` (a Lambda container image), which decrypts each code with the KMS key and posts an `auth.code` event. Every code, merchants' and shoppers' alike, is platform email from EndofSzn (`auth.code` events must have `store: null`; one built-in platform rule, `auth-code`), so no store's sent-email list ever shows one. The code is never in the subject, and messaging blanks it in the stored event once the email is sent or given up on. The pools keep their SES `EmailConfiguration` only because AWS documents it as required for email OTP; with the sender set, nothing is sent through SES. The identity stack gets the Lambda and key as parameters from deploy.sh (never imports), so the two stacks never lock each other; it wires them on the deploy after messaging-service exists.
- **Safety:** outside production, real email reaches only `MESSAGING_DELIVER_TO` (the test mailboxes, a GitHub variable on dev); everything else goes in Mailgun's test mode. Production refuses the local provider or an allowlist at startup. Hard bounces, complaints and unsubscribes add a suppression (per store; `''` for platform mail) that every later send checks. Webhooks are HMAC-checked (406 to an unsigned one, so Mailgun doesn't retry) and deduplicated.
- **Approvals:** store alerts and the sender ask every time; the person's own notifications and settings can be allowed for the chat; reading is free; platform settings are never the assistant's (`DENIED_MUTATIONS`).
- **Retention:** event snapshots, deliveries and engagement history a year; submissions and contacts until the merchant deletes them; consent proof while the contact exists plus 3 years after unsubscribing; a paused store's campaigns are resumed by platform admins only.

## Running pieces

| Piece | Where | Notes |
|---|---|---|
| Messaging service | `apps/messaging`, port 3104 | NestJS; Prisma in schema `messaging` of the `endofszn` database (`migrate.sh <env> messaging` on AWS); BullMQ queues on Redis (`notify`, `send`, `digest`, `domains`) |
| Contract | `libs/messaging-contract` | Event catalogue (zod payloads) and the GraphQL schema |
| Email | `libs/email` | The email document (sections, columns, blocks; brand tokens; plain-text spans), React Email blocks, the wrapper and footer, `render`, `lint`, built-in templates |
| Commerce bridge | `apps/commerce/src/plugins/messaging` | Outbox, producers, mount, `/internal/messaging/stores/:code` (name, addresses, brand, team), dashboard: the bell, Settings > Notifications, Email sending, Platform email |
| Cognito sender | `apps/auth-email` | Lambda image in `endofszn-auth-email` |
| AWS | `messaging-service.yaml` | ECS service, Cloud Map `messaging`, ALB rule 8 for `/api/messaging/*` (health and webhooks only), alarms (5xx, send failures, Lambda errors), the Lambda and its KMS key |
| Local | Mailpit (docker compose), http://localhost:8025 | Every email locally; `scripts/mailpit.mjs` reads it for checks |

Checks: `nx test messaging` (unit, and the pipeline against real Postgres, Redis and Mailpit; CI runs them as job services), `nx run messaging:verify` (the stack end to end), `nx test auth-email`, `libs/email` and `libs/messaging-contract` tests, commerce's `verify-team` and `verify-guest-checkout` (invitation and order emails through the outbox).

## Phases

1. Backbone and sending (2026-12-30, this): everything above.
2. Forms: storefront forms and submissions, spam protection, the kit's `form` module and template blocks, submission alerts and replies.
3. Design: the full block editor, custom email blocks in code (a per-store Email blocks repository in the workspace service), Settings > Emails, the store's business address, the assistant's preview, check and test commands.
4. Audience, domains and campaigns: contacts and consent, double opt-in, one-click unsubscribe, custom sending domains, campaigns, reports, warm-up, caps and auto-pause.
5. Later: automations, purchase-based segments, replies in the dashboard, browser push and Slack, Enterprise subaccounts, one-click DNS.

## Decision log

| Date | Decision | Status |
|---|---|---|
| 2026-12-30 | Messaging service with one pipeline for every email; Mailgun as the one provider, staged (Scale with a domain per store, then Enterprise subaccounts); schema-first GraphQL shared by messaging and commerce; Vendure's EmailPlugin and SES sending removed; Cognito's codes through a custom email sender | Phase 1 implemented |
| 2027-01-01 | `order.shipped` and `order.delivered` events with built-in, switchable shopper emails (`order-shipped`, `order-delivered` templates and the `shipment` data block) | Implemented; `verify-guest-checkout` |

## Superseded

- **Store emails through Vendure's EmailPlugin and SES** (2026-10-16: `SesSourceArn` and `SesFromAddress` on `commerce-service`, two Handlebars templates, `transport: none` without SES, `devMode` writing to `static/email/test-emails`). Replaced (2026-12-30) by the messaging service: one template system and editor, every email in one sent-mail record, retries through the outbox, and no SES production access needed.
- **Shopper codes in the store's brand** (planned 2026-12-30, dropped the same day): the web app was to name the store in Cognito's `clientMetadata`. Shoppers sign in on Cognito's own pages, which have no way to carry it, and anyone calling Cognito's public API could set it; the phase 1 security review found store staff could then read shoppers' codes from their sent emails and take over the account. A shopper account is one EndofSzn account for every store, so its codes come from EndofSzn.
