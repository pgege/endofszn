---
name: endofszn-tenancy-stores
description: EndofSzn multi-tenant store model - one Vendure channel per store, several stores per account, owner/staff/base roles, store-scoped data, store detail rules (address, currency), team invitations and isolation checks. Use when working on stores, channels, roles, permissions, provisioning, store settings, team management, platform admins or tenant isolation.
---

# Stores, roles and tenancy

## Model

- **Stores:** one Vendure channel per store. `__default_channel__` holds every store's catalog and is for platform admins only. The Shop API refuses it.
- **Accounts and roles:**
  - An account is one Vendure administrator, who may hold roles in any number of stores.
  - Per store: owner `<code>-admin` (everything for the store, plus `ManageStore`) and staff `<code>-staff` (operations; shipping and payment methods read-only).
  - Planned: a base merchant role (`Authenticated` on the default channel only), so someone with no store can create one.
- **Platform admins:** the `platform-admins` Cognito group gives SuperAdmin over every store and the platform settings. Keep the group to one or two people; it's for emergencies, not daily work.
- **Shoppers:** separate customers per store, with identifier `<store>:<email>`.
  - `TenantScopeInterceptor` binds a shop session to the store its customer belongs to.
  - Guest checkout is refused today.
- **Self-serve:** merchants do everything themselves (stores, store details, team). Never require a platform admin for normal work.

## Isolation rules

- **New data is store-scoped.** Vendure entities that aren't channel-aware are global, and must not be granted to merchants. `CustomerGroup` and `Tag` are global: merchants could see or delete other stores' groups and tags, so their permissions are being removed.
- **Channel listing:** the Admin API's `channels` and `channel` aren't filtered per user in Vendure. The tenancy interceptor filters them to the caller's stores for non-superadmins (planned). Merchants keep `ReadChannel` so the store picker works.
- **Applying role changes:** changing who holds a role doesn't clear Vendure's 5-minute session cache. Refresh the member's cached sessions after any team change.
- **Checks:** `apps/commerce/scripts/verify-tenancy.mjs` (`nx run commerce:verify-tenancy`) must keep passing. Add a case for every new isolation rule.

## Store details

| Detail | Rule |
|---|---|
| Store code, channel token | Internal IDs, never shown. The code is inside shopper identifiers and role codes, so changing it breaks accounts |
| Store address (subdomain) | `StoreDomain` table, unique hostname, cached lookup; the old address redirects for 90 days, then is released. Not tied to the code |
| Currency | Changing it copies prices into the new currency (old prices kept), switches defaults, re-prices carts and reindexes search. Placed orders keep theirs |
| Name, prices include tax, selling region | Editable by owners (`ManageStore`) |

## Provisioning

`MerchantProvisioningService` (`apps/commerce/src/plugins/tenancy/merchant-provisioning.service.ts`) creates:

- the seller, channel, warehouse and default shipping and test-card methods;
- the roles;
- the storefront domain, from `STOREFRONT_URL_TEMPLATE`.

Planned:

- **All-or-nothing:** one transaction, or cleanup on failure.
- **Admin API `createStore`:** for any signed-in administrator, with `MAX_STORES_PER_ACCOUNT` (default 10).
- **Code collisions:** retried.

## Team (planned)

- **`StoreInvitation` records:** 7-day expiry, revocable, emailed, and accepted at sign-in with the verified email. No placeholder administrators.
- **Last-owner guard:** the last owner can't be removed or demoted.

## Rejected alternatives

- **One store per account:** merchants need several stores.
- **Platform admins provisioning stores:** the platform is self-serve.
- **Read-only currency and store address:** they're constraints merchants shouldn't have; solved with price copying and `StoreDomain`.
- **Removing `ReadChannel` from merchants:** breaks the store names in the picker for merchants with several stores; superseded by filtering.

## Decision log

| Date | Decision | Status |
|---|---|---|
| 2026-10-13 | One channel per store; per-store shopper identities | Implemented |
| 2026-10-13 | Several stores per account; owner and staff roles; base merchant role | Planned, Increment 2 |
| 2026-10-13 | Remove `CustomerGroup` and `Tag` from merchants; filter channel listing | Planned, Increment 2 |
| 2026-10-13 | `StoreDomain` table; currency change copies prices | Planned, Increment 2 |
