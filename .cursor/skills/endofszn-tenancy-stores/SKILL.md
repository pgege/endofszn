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
  - A base merchant role `merchant` (`Authenticated` on the default channel only), so someone with no store can create one. Sign-in gives it to every merchant administrator; it's created at server startup.
- **Platform admins:** the `platform-admins` Cognito group gives SuperAdmin over every store and the platform settings. Keep the group to one or two people; it's for emergencies, not daily work.
- **Shoppers:** separate customers per store, with identifier `<store>:<email>`.
  - `TenantScopeInterceptor` binds a shop session to the store its customer belongs to.
  - Guest checkout is refused today.
- **Self-serve:** merchants do everything themselves (stores, store details, team). Never require a platform admin for normal work.

## Isolation rules

- **New data is store-scoped.** Vendure entities that aren't channel-aware are global, and must not be granted to merchants.
  - `CustomerGroup` and `Tag` are global: merchants could see or delete other stores' groups and tags.
  - Store roles don't include their permissions. Vendure's `@Allow` also admits them through `ReadCustomer` and `ReadCatalog`, so the tenancy interceptor refuses their root queries and mutations to anyone below SuperAdmin.
- **Role permissions are code:** `tenant-permissions.ts` defines the owner, staff and base permissions. Server startup aligns every store's owner and staff roles to them, so a change there reaches existing stores.
- **Channel listing:** the Admin API's `channels` and `channel` aren't filtered per user in Vendure. The tenancy interceptor narrows `channels` to the caller's stores and answers `channel` with null for other stores, for anyone below SuperAdmin. Merchants keep `ReadChannel` so the store picker works.
- **Platform settings in the dashboard:** the channels, countries, zones, tax categories and tax rates pages need SuperAdmin.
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

`StoreProvisioningService` (`apps/commerce/src/plugins/stores/services/store-provisioning.service.ts`) creates:

- the seller, channel, warehouse and default shipping and test-card methods, created in the default channel and assigned to the store;
- the owner and staff roles, with the caller as owner;
- the storefront domain, from `STOREFRONT_URL_TEMPLATE`.

- **Admin API `createStore(input: { name, locale })`:** for any signed-in administrator (`@Allow(Authenticated)`), with `MAX_STORES_PER_ACCOUNT` (default 10) owned stores per account. The locale picks the currency and selling region.
- **All-or-nothing:** one transaction, run as the platform (superadmin), because Vendure's `RoleService` only lets a user grant permissions they already hold.
- **Code collisions:** codes are checked first, and the transaction is retried on a unique violation.
- **Sessions:** a `StoreEvent` after commit refreshes the owner's cached sessions, so the new store's permissions apply on their next request.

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
| 2026-10-13 | Several stores per account; owner and staff roles; base merchant role | `createStore`, roles and the base role implemented; store picker planned |
| 2026-10-13 | Remove `CustomerGroup` and `Tag` from merchants; filter channel listing | Implemented; store roles aligned at startup |
| 2026-10-13 | `StoreDomain` table; currency change copies prices | Planned, Increment 2 |
