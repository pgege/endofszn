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

Admin API `storeProfile` and `updateStoreProfile` (`StoreProfileService`, `@Allow(ManageStore)`), for the store in `vendure-token`, and the dashboard's Settings > Store page (`/store`), which warns before an address or currency change.

| Detail | Rule |
|---|---|
| Store code, channel token | Internal IDs, never shown. The code is inside shopper identifiers and role codes, so changing it breaks accounts |
| Store address (subdomain) | `StoreDomain` rows (`StoreDomainService`): unique hostname, one primary per store, lookups cached for 60 seconds in Vendure's Redis cache and cleared after a change. The old address redirects for 90 days (the storefront lookup returns `redirectTo`), then any store can claim it. 3 to 40 lowercase letters, numbers and hyphens, not reserved. Starts as the code, not tied to it |
| Currency | USD, CAD, GBP, EUR or AUD. Changing it copies prices into the new currency with the same amounts (old prices kept, so changing back restores them), switches the default and available currencies, and re-prices carts in progress, all in one transaction; the store's search index is rebuilt after commit. Placed orders keep theirs. Insights totals only count orders in the current currency (dashboard patch) |
| Name | The channel's `storefrontName` and the seller's name |
| Prices include tax, selling region | The region is the default tax and shipping zone. Both re-price carts in progress |

- **Run as the platform:** the changes run in one transaction as the platform, because `ChannelService.update` requires `UpdateChannel`, which store roles don't hold. Vendure's `@Allow(ManageStore)` has already checked the caller.
- **Events:** a `StoreEvent` (`updated`, with before and after values) after commit.
- **Checks:** `nx run commerce:verify-stores`.

## Provisioning

`StoreProvisioningService` (`apps/commerce/src/plugins/stores/services/store-provisioning.service.ts`) creates:

- the seller, channel, warehouse and default shipping and test-card methods, created in the default channel and assigned to the store;
- the owner and staff roles, with the caller as owner;
- the store's address (a `StoreDomain` row), from `STOREFRONT_URL_TEMPLATE`.

- **Admin API `createStore(input: { name, locale })`:** for any signed-in administrator (`@Allow(Authenticated)`), with `MAX_STORES_PER_ACCOUNT` (default 10) owned stores per account. The locale picks the currency and selling region.
- **All-or-nothing:** one transaction, run as the platform (superadmin), because Vendure's `RoleService` only lets a user grant permissions they already hold.
- **Code collisions:** a code is free only if no channel, address or `<code>-admin` / `<code>-staff` role has it, and the transaction is retried on a unique violation. Role codes are unique in the database (`IDX_role_code`, declared on Vendure's `Role` in `tenancy.plugin.ts`), because store roles are found by code.
- **Checks:** `nx run commerce:verify-stores` includes a failure injected while the roles are created (a temporary trigger): no channel, seller, warehouse or address is left behind.
- **Sessions:** a `StoreEvent` after commit refreshes the owner's cached sessions, so the new store's permissions apply on their next request.

## Team

The `team` plugin: Admin API `storeTeam`, `inviteStoreMember`, `revokeStoreInvitation`, `updateStoreMemberRole` and `removeStoreMember` (`StoreTeamService`, `@Allow(ManageStore)`), and the dashboard's Settings > Team page (`/team`).

- **`StoreInvitation` records:** email, store, role, who sent it, a 7-day expiry, revoked at and accepted at. At most one open invitation per store and email (a partial unique index); inviting again resends it with a new expiry. Up to 50 live invitations per store. No placeholder administrators.
- **Joining:** the admin sign-in strategy accepts open, unexpired invitations for the verified email before the session is created, so the first request already has the store. An invitation never demotes an owner.
- **Email:** `StoreInvitationEvent` (`sent`) through the commerce `EmailPlugin` (`store-invitation` template in `apps/commerce/email-templates/`, found before Vendure's own). The page also copies the sign-in link (`ADMIN_ORIGIN` + `/dashboard/`).
- **Last-owner guard:** the last owner can't be removed or demoted. Team changes lock the store's channel row, so two owners removing each other at once leave one.
- **Changes apply immediately:** a `StoreMemberEvent` after commit refreshes the member's cached sessions, assistant sessions included.
- **Leaving:** a removed member keeps their account and the base merchant role, so they can still create their own store.
- **The assistant:** listed on the page as acting for whoever is chatting, with their permissions and none of its own.
- **Checks:** `nx run commerce:verify-team`.

## Rejected alternatives

- **One store per account:** merchants need several stores.
- **Platform admins provisioning stores:** the platform is self-serve.
- **Read-only currency and store address:** they're constraints merchants shouldn't have; solved with price copying and `StoreDomain`.
- **Removing `ReadChannel` from merchants:** breaks the store names in the picker for merchants with several stores; superseded by filtering.

## Decision log

| Date | Decision | Status |
|---|---|---|
| 2026-10-13 | One channel per store; per-store shopper identities | Implemented |
| 2026-10-13 | Several stores per account; owner and staff roles; base merchant role | Implemented; the store picker shows store names, "All stores" for the default channel and "Add a store" (dashboard patch, 2026-10-14) |
| 2026-10-14 | Unique role codes in the database; provisioning skips codes whose roles exist | Implemented |
| 2026-10-13 | Remove `CustomerGroup` and `Tag` from merchants; filter channel listing | Implemented; store roles aligned at startup |
| 2026-10-13 | `StoreDomain` table; currency change copies prices | Implemented 2026-10-14, replacing the `storefrontDomains` custom field (migrated) |
| 2026-10-14 | Team: `StoreInvitation`, accepted at sign-in by verified email, last-owner guard under a store lock | Implemented |
