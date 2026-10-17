---
name: endofszn-tenancy-stores
description: EndofSzn multi-tenant store model - one Vendure channel per store, several stores per account, owner/staff/base roles, store-scoped data, store detail rules (address, currency, selling region), card payments through each store's Stripe Connect account and platform fees, per-store tax rates, the shared checkout and cart, store designs as data, storefront analytics and design tests, team invitations and isolation checks. Use when working on stores, channels, roles, permissions, provisioning, store settings, payments, Stripe, checkout, cart, store designs and the storefront renderer, analytics, the funnel, design tests, tax, team management, platform admins or tenant isolation.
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
  - **Guest checkout** (2026-10-17): accounts are optional. Carts work on the signed-out session cookie and merge into the account at sign-in (Vendure's merge strategy). `StoreGuestCheckoutStrategy` (`tenant-strategies.ts`) gives a guest's order a guest record of this store only, reusing one per email (lower-cased), never a registered customer's record and never another store's; a Postgres advisory lock per store and email stops two records being made at once. The storefront sends the email only when the shopper pays, since Vendure needs a customer before `ArrangingPayment`, so browsing and carts make no customer. Guest records have no login and carry `customFields.guestCheckout` (internal); Vendure's dashboard already badges customers without a login as "Guest".
  - **Accounts stay separate from guest records:** signing up makes a new record, and a signed-up shopper who checks out without signing in gets the guest record, so an account only lists orders placed while signed in.
  - **After paying** (`checkout` plugin): a thank-you page (Vendure lets the session read the order for 2 hours), a store-branded confirmation email (`email-templates/order-confirmation`, sent once when the order is placed) with a signed status link (HMAC from `VENDURE_COOKIE_SECRET`, store, code and a 30-day expiry; Shop API `orderStatus(code, token)`), and "Find my order" (`orderStatusLink(code, emailAddress)`). Links open placed orders only, and only in their store.
  - **Cleanup:** a nightly task (`endofszn-remove-abandoned-checkouts`) removes carts untouched for 30 days (with their declined payment attempts) and guest records left with no order; records the merchant added aren't touched.
  - **Limits:** `ShopLimitsService` counts attempts per session (or address before one exists) in Redis every 10 minutes: `setCustomerForOrder` 10, `createStripePaymentIntent`, `addPaymentToOrder` and `applyCouponCode` 20, `orderStatusLink` 10, `addItemToOrder` 300; per IP, the WAF's `/shop-api` rule. Checks: `nx run commerce:verify-guest-checkout`, plus cases in `verify-tenancy`.
- **Self-serve:** merchants do everything themselves (stores, store details, team). Never require a platform admin for normal work.

## Isolation rules

- **New data is store-scoped.** Vendure entities that aren't channel-aware are global, and must not be granted to merchants.
  - `CustomerGroup` and `Tag` are global: merchants could see or delete other stores' groups and tags.
  - Store roles don't include their permissions. Vendure's `@Allow` also admits them through `ReadCustomer` and `ReadCatalog`, so the tenancy interceptor refuses their root queries and mutations to anyone below SuperAdmin.
- **Role permissions are code:** `tenant-permissions.ts` defines the owner, staff and base permissions. Server startup aligns every store's owner and staff roles to them, so a change there reaches existing stores.
- **Channel listing:** the Admin API's `channels` and `channel` aren't filtered per user in Vendure. The tenancy interceptor narrows `channels` to the caller's stores and answers `channel` with null for other stores, for anyone below SuperAdmin. Merchants keep `ReadChannel` so the store picker works.
- **Tax:** tax categories and rates are global in Vendure. The interceptor narrows `taxCategories`, `taxCategory`, `taxRates` and `taxRate` to the store's own category for anyone below SuperAdmin (the dashboard's price field reads `taxRates`, so they're filtered, not refused), refuses Vendure's tax category and rate mutations, and gives `createProductVariants` / `updateProductVariants` the store's category when none or a shared one is named, refusing another store's.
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
| Prices include tax, selling region | The region is a country, US state or Canadian province (`taxRegions`), stored as the default shipping zone. The default tax zone is that region, or its country when the state or province has no rate of its own, kept in step on every region or rate change, so listings and prices that include tax match checkout. Both re-price carts in progress and rebuild search |

- **Run as the platform:** the changes run in one transaction as the platform, because `ChannelService.update` requires `UpdateChannel`, which store roles don't hold. Vendure's `@Allow(ManageStore)` has already checked the caller.
- **Events:** a `StoreEvent` (`updated`, with before and after values) after commit.
- **Checks:** `nx run commerce:verify-stores`.

## Provisioning

`StoreProvisioningService` (`apps/commerce/src/plugins/stores/services/store-provisioning.service.ts`) creates:

- the seller, channel, warehouse, default shipping methods and the card method (`<code>-card`), created in the default channel and assigned to the store, plus the test card (`<code>-card-test`) in local development only;
- the store's "Standard rate" tax category (no rates);
- the owner and staff roles, with the caller as owner;
- the store's address (a `StoreDomain` row), from `STOREFRONT_URL_TEMPLATE`.

- **Admin API `createStore(input: { name, locale })`:** for any signed-in administrator (`@Allow(Authenticated)`), with `MAX_STORES_PER_ACCOUNT` (default 10) owned stores per account. The locale picks the currency and the selling region, its country.
- **All-or-nothing:** one transaction, run as the platform (superadmin), because Vendure's `RoleService` only lets a user grant permissions they already hold.
- **Code collisions:** a code is free only if no channel, address or `<code>-admin` / `<code>-staff` role has it, and the transaction is retried on a unique violation. Role codes are unique in the database (`IDX_role_code`, declared on Vendure's `Role` in `tenancy.plugin.ts`), because store roles are found by code.
- **Checks:** `nx run commerce:verify-stores` includes a failure injected while the roles are created (a temporary trigger): no channel, seller, warehouse or address is left behind.
- **Sessions:** a `StoreEvent` after commit refreshes the owner's cached sessions, so the new store's permissions apply on their next request.

## Payments

The `payments` plugin. Every store takes cards through its own Stripe Connect account, set up inside EndofSzn.

- **Accounts:** one `StorePaymentAccount` per store (unique Stripe account ID, card payments and payouts status, requirements due, last sync). Accounts v2 with `dashboard: 'none'`, `losses_collector: 'stripe'` and `fees_collector: 'stripe'` (Stripe's Managed Risk), direct charges, API `2026-09-30.endive`, `stripe` 23. Status (`NOT_STARTED`, `IN_REVIEW`, `ACTION_NEEDED`, `LIVE`, `REJECTED`) is synced from Stripe's thin account events and on read when older than 60 seconds.
- **Settings > Payments (`/payments`, owners):** `storePayments`, "Set up payments" (`startStorePayments(businessType)`), then Stripe's embedded components on a short-lived account session (`createStripeAccountSession`, kept in memory): onboarding, notification banner, payouts (with the balance), payments (refunds off, disputes on), account management and documents. Without Stripe keys the page says card payments aren't available yet.
  - **Layout** (2026-10-17): the dashboard's detail-page layout. Status and Fees are side blocks; Stripe's onboarding sits alone in an untitled card, and afterwards each component has its own titled card. The notification banner is a bare block, hidden while Stripe reports nothing, since it draws its own box. The separate balances component is gone because payouts already shows the balance.
  - **Connect.js** comes from `@stripe/connect-js/pure`, so Stripe's script loads only on this page (the main entry injects it on import), and one `ConnectComponentsProvider` wraps the `PageLayout`, keyed by store so switching stores starts a new session. `PageLayout` drops children that aren't blocks, so the provider can't sit between it and the blocks.
  - **Theme:** every Connect appearance colour comes from the dashboard's tokens painted on a canvas over `--card`, because the components sit in cards and several tokens (`--border`, `--input`, `--muted`, `--secondary`) are semi-transparent `color-mix` values. Painting them over the page background, or dropping their alpha, gave a darker panel inside each card and near-white borders. Inputs and secondary buttons follow the dashboard's dark `--input` at 30%, badges its 10/20% tints, and the theme updates when `<html>`'s class or style changes.
- **A short sign-up, like Shopify's** (2026-10-16): the owner first says whether they sell as themselves (`INDIVIDUAL`) or as a registered business (`COMPANY`), which sets the account's entity type, so individuals skip the EIN and registered name. Their name and email come from their EndofSzn administrator (`identity.individual`, or a representative person for companies, which Stripe takes a minute or two to count). The store name becomes the trading name and, when it has 5 to 22 usable characters, the card statement descriptor; the storefront becomes the website only when it is a public `https://` address, so local stores still type one (Stripe also refuses `example.com`). A selling region that is a US state or Canadian province fills in the state of the owner's address (the company's, for businesses), and up to five of the store's enabled products make the product description, which Stripe asks for even with a website. Terms acceptance can't be prefilled: Stripe refuses it from the platform when Stripe owns requirement collection, as with Managed Risk. The onboarding component excludes `external_account`, so a store takes cards once its identity details are in and adds its bank under Payouts later; `requirementsDue` leaves the bank out, and `LIVE` means cards work even before payouts do. The rest (industry, support phone, street address, date of birth, SSN last four, phone, terms, the SMS code) is data EndofSzn doesn't hold and stays in Stripe's form.
- **The card method:** `stripe-card` handler and `stripe-account-ready` checker (eligible once card payments are active). Startup adds it to stores missing it and turns the test card off outside local development.
- **Checkout:** `createStripePaymentIntent` (Shop API): one PaymentIntent per order on the store's account, cards only, the fee as `application_fee_amount`, updated when the total changes; null when the store can't take cards. `addPaymentToOrder` with `metadata.paymentIntentId`: the handler fetches the PaymentIntent and checks it's the order's own, its order code, amount and currency, and locks the order row so the storefront and the webhook can't both add it.
- **Checkout is EndofSzn's own page** (`/checkout`, its own layout with the store's name, no assistant chat). Future store designs and agent-built sites link to it and only brand it.
  - **One page** (2026-10-17): express wallets (Stripe's Express Checkout Element, hidden when none apply), contact (Stripe's Link email element, a "Sign in" link, a typo suggestion), delivery (Stripe's Address Element with autocomplete, saved addresses as contacts for signed-in shoppers, with their phone only when the store requires one because Stripe refuses it otherwise, the country prefilled from the selling region), shipping method (cheapest chosen once the address is complete), payment (the Payment Element in a box, billing the same as delivery unless unticked), then notes and the marketing box, and Pay. The summary is a sticky column on desktop and a "Show order summary" bar on phones, with the totals repeated above Pay. Without Stripe keys the same page uses plain fields.
  - **Deferred payment intent:** Elements starts in `mode: 'payment'` with the order's total and the store's account, and the amount follows the cart. At Pay the storefront saves the address, shipping, notes, the guest record, moves the order to `ArrangingPayment`, calls `createStripePaymentIntent`, and confirms. Wallet address and rate changes reprice the order the same way. A failed payment leaves the order to be reopened (`AddingItems`) on the next edit.
  - **Kept as the shopper types:** the address is saved to the order once complete, and a guest's email, note and marketing choice are order custom fields (`checkoutEmail`, `shopperNote`, `marketingOptIn`), so a reload keeps them without making a customer.
  - **Settings** (`StoreCheckoutSettings`, Admin API `storeCheckoutSettings` / `updateStoreCheckoutSettings`, ManageStore; Settings > Checkout; Shop API `storefrontCheckout` with the settings, the selling country and how the store takes payment): phone and company (hidden, optional or required), the marketing box and its label, wallets, the payment form layout, the discount code field (collapsed, open or hidden), order notes, four policy links, a support email and phone, and a thank-you message. `StorefrontSettingsEvent` puts each change in the activity log; the assistant's approval kind is `storefront`. Address line 2 isn't a setting: Stripe's Address Element always offers it as optional.
  - **Link and wallets:** new accounts request `link_payments` with cards, startup requests it for older accounts, and payment intents allow `link` only once Stripe reports it active (`StorePaymentAccount.linkPayments`). Each store's https storefront host is registered as a payment method domain on its account when payments start, when the address changes and at startup (`walletDomain`); local `.localhost` hosts are skipped, so wallets only show on AWS.
  - **Checks:** `nx run commerce:verify-checkout`.
- **The cart is EndofSzn's own too** (2026-10-17): a drawer and a `/cart` page (`apps/web/src/features/cart`) built from the same parts. Store designs place the cart button and choose the settings, but never rebuild the cart.
  - **Settings** (`StoreCartSettings`, Admin API `storeCartSettings` / `updateStoreCartSettings`, ManageStore; Settings > Cart; Shop API `storefrontCart` with the settings, the free-shipping threshold for the cart's currency and the add-ons):
    - what the cart button opens (the drawer with a link to the page, the drawer only, or the page only);
    - what adding does (open the drawer, a short notice, or only the count; with the page only, the notice);
    - free-shipping thresholds per currency in minor units, which should match the store's free-shipping promotion;
    - add-ons: none, from the collections of what's in the cart, from one collection, or up to 3 chosen products; 1 to 3 shown, never anything already in the cart; one-variant products add in place, others link to the product;
    - wallets under the checkout button, the discount code field, order notes, a trust line, and up to 4 empty-cart links.
    - Same activity log event and approval kind as the checkout settings.
  - **Lines:** quantity steppers (minus stops at 1), remove with an 8-second Undo, the variant's options, and estimated totals ("Shipping and taxes are worked out at checkout"). The drawer takes focus itself when it opens.
- **Webhooks:** `connect-webhook` (payments the shopper never came back for, refund updates, dispute notes on the order, account updates) and `events` (thin v2 account events). Signatures checked, event IDs de-duplicated (`StripeEvent`, kept 30 days), and the verified PaymentIntent passed to the handler in memory, never through metadata. Outside AWS, with no webhook secret set, a fixed local secret applies, so checks can sign events.
- **Platform fee (`PlatformFee`):** off by default. Platform admins set a default (basis points plus a fixed amount in minor units, up to 30% and 10000) and each store's mode (`DEFAULT`, `OFF`, `CUSTOM`) on the Platform fees page (`/platform-fees`, SuperAdmin). Merchants see theirs read-only. Changes apply to new payments; refunds return the share (`refund_application_fee`).
- **Refunds** only from the order (`refundOrder`), so they're in its history, the activity log and assistant approvals.
- **Events:** `StorePaymentsEvent` (started, live, action-needed, rejected) and `PlatformFeeEvent` (per store), in the activity log.
- **Checks:** `nx run commerce:verify-payments`, without keys: permissions, fees, eligibility, signatures, de-duplication, a locally signed payment settling an order once, a refund update and a dispute note.
- **Setting up Stripe** (sandbox, Connect, keys, event destinations, site links, going live): `docs/stripe-setup.md`.

## Store designs

- **Who designs what** (2026-10-17): EndofSzn owns the checkout, the cart's workings, account and order pages. A store's design covers its brand tokens, header, footer, home page, the sections under product details, and content pages at `/pages/<slug>`. `/shop` (all products, search, collection filters) always exists.
- **Designs are data, never code:** one JSON document per revision, validated by the section library in `libs/storefront-design` (zod, shared by commerce and the web app):
  - `tokens` in the DTCG format: `color.primary`; `color.background` and `color.text`, set together with at least 4.5:1 contrast; `font.heading` and `font.body` from the fonts the storefront ships; `radius.base`.
  - `header`: logo, announcement, up to 6 links. `footer`: text and up to 12 links.
  - `templates.home` and `templates.product`, as ordered sections with stable ids. The sections are hero, featured collection, collection list, image with text, rich text and catalog.
  - `pages` and `notes`, the brief and the design decisions.
  - Settings are strict (unknown keys are refused). References such as `collection:7` or `asset:12` must belong to the store. Links are store paths starting with `/`, `https://` addresses, or `mailto:` with one email address (2026-10-17, for a footer's Contact link).
- **Revisions** (`StoreDesignRevision`) never change once written. Saving the draft adds one with its changes in words; a save on an older draft than the current one is refused (`baseRevisionId`). `StoreDesign` holds the draft, published and scheduled pointers. Publishing, scheduling (a task each minute) and reverting to an earlier revision only move pointers; reverting leaves the draft alone.
- **API** (owners only): `storeDesign`, `storeDesignRevisions`, `designSections` (JSON Schemas of the document and each section), `compareStoreDesignRevisions`, `updateStoreDesignDraft`, `createDesignPreviewLink`, `publishStoreDesign`, `scheduleStoreDesign`, `revertStoreDesign`, `storeDesignReviews`, `runStoreDesignReview`; Shop API `storefrontDesign(previewToken)`. `StoreDesignEvent` puts every step in the activity log, including the scheduled publish, which the worker records.
- **Preview links** carry a signed token for one revision in one store, valid 7 days. The storefront reads it from the link and keeps it in memory only, shows a "Previewing" bar with "Exit preview", and shoppers without the link see the live design.
- **Rendering** (`apps/web/src/features/design`): one React component per section, each exporting its schema. Each part of a stored design is checked again, so a section the library has since dropped is skipped rather than breaking the page. The brand applies to every storefront page, the checkout included. If the primary colour reads below 4.5:1 on the page (for example a dark brand colour in the shopper's dark mode), it's shifted toward white or black until it passes; text on it is black or white, whichever reads better. The confirmation email's button uses the live primary colour. Without a published design, the store keeps EndofSzn's default storefront.
- **The Design page** (Storefront > Design, `/design`, owners; the design plugin's dashboard extension):
  - a live preview of the draft, or any revision, at desktop or phone width on the home page, the shop, a product page or a content page;
  - "Before and after": what shoppers see now beside the draft;
  - Publish, Schedule, cancel and Revert;
  - the history, with each revision's changes, Preview, "Use as draft" (re-saves that revision's document as the newest draft) and "Revert to this".
- **Select to edit:** with a preview token and `select=1` inside a frame, the storefront outlines sections, the header, the footer and the announcement on hover. A click posts only the area and section id to the dashboard's origin. The page checks the message's origin and frame, moves to `/design/<area>/<section>`, and the assistant gets that part as context. The framed preview hides its own preview bar and the shopper chat.
- **Brand kit import:** `brandKitFromWebsite(url)` reads a public page and up to 4 stylesheets: name, colours by use, greys, fonts, the closest shipped fonts, a logo and pictures. `importDesignImage(url)` adds a PNG, JPEG, WebP or GIF to the media library. Only public http(s) addresses on the standard ports are read (see production-readiness).
- **Live:** `StoreDesignEvent` goes to the dashboard stream as `design.updated`, so the Design page and the assistant's context refresh when the assistant saves a draft.
- **Storefront checks** (2026-10-17): the fixed checks (accessibility on phones and desktops, lab speed, broken links) of a store's live home page, run by the review service. `runStoreDesignReview` runs them now, `storeDesignReviews(take)` lists the latest (`StoreDesignReview`: the live revision, the address, a summary and up to 8 findings), and every Monday at 07:00 UTC each store with a live design gets one, emailed to its owners ("Your weekly storefront check for …", `design-brief`). The Design page's Storefront checks block shows the latest with Check now and Fix with the assistant, and the activity log records each run. The first runs found a fault in the shared layout, not in any design: an icon-only store switcher on phones; fixed with the phone navigation row. The UI expert's reviews, with the rulebook and screenshots, are in the assistants skill.
- **The shared layout** draws, around every design, the logo or name, Shop, the design's header links (in a row under the header bar on phones), Orders or Find my order, the cart and Sign in, the footer when the design has footer text or links, and a Privacy choices link.
- **Storefront analytics** (2026-10-17, the `analytics` plugin): first-party events per store, recorded only with the visitor's consent where it's needed (production-readiness has the rules). The events are page view, product view, add to cart, checkout started, payment submitted, order placed, and Core Web Vitals (LCP, INP, CLS) from real visits. `storefrontFunnel(days)` gives distinct visitors per step and `storefrontWebVitals(days)` the 75th percentile per metric and device, both with `ReadOrder`. The Insights page shows them as two widgets, "Storefront funnel" and "Speed for real shoppers". Previews and the Design page's frame aren't counted. No session replay.
- **Design tests** (2026-10-17): `startStoreDesignExperiment(revisionId)` tests a revision against the live one. Each visitor with an analytics ID is assigned by a hash of the test and visitor, so they always see the same version; everyone else sees the live design, and preview links show their own revision. One running test per store (a partial unique index). While it runs, publish, schedule and revert are refused, and a scheduled publish blocks a start. `designExperimentReadiness` is the guard: at least 100 visits in 4 weeks, and enough traffic to tell a 20% change in orders apart (5% significance, 80% power) within 8 weeks; otherwise it says why and suggests before and after. `storeDesignExperiment` gives each version's visitors and orders and a verdict (`collecting` until both reach the needed visitors, then a two-proportion test). `stopStoreDesignExperiment(publishVariant)` keeps the live design or publishes the tested one. Owners only, in the activity log, and the Design page's Design test block.
- **Checks:** `nx run commerce:verify-design`, `nx run commerce:verify-analytics` and `nx run storefront-design:test`.

## Tax

Each store sets its own rates in Vendure's tax tables, so order totals, listing prices and search agree.

- **Regions:** a zone for every country, and for the US states and DC (51) and Canada's provinces and territories (13), which are Vendure provinces with their own zones. `StoreTaxService.alignRegions` creates them at startup and in the seed, and skips what exists. The continent zones stay for old data but can't be a selling region.
- **Per store:** a "Standard rate" tax category (`StoreTaxCategory` maps store to category). Startup creates missing ones, moves each store's variants onto its category, and moves stores still on a continent to their currency's country (USD, CAD, GBP, AUD; EUR stores choose).
- **Rates:** `storeTax`, `taxRegions`, `setStoreTaxRate(regionCode, percentage)` and `removeStoreTaxRate(regionCode)` (ManageStore), codes such as `US`, `US-NY`, `CA-ON`, 0 to 50% with three decimals (Vendure's `TaxRate.value` widened to `numeric(6,3)`: a metadata change in `stores.plugin.ts` and a migration). Changes run as the platform in one transaction under a lock on the channel row, re-price carts (each with its own context copy, because Vendure caches the tax zone per request context) and rebuild search once Vendure's 30-second rate cache has expired in the worker. `StoreTaxEvent` goes in the activity log.
- **Which rate applies** (`StoreTaxZoneStrategy`): with a shipping address, the state or province the store has a rate for, otherwise the country, at 0% when the store has no rate there; without an address, the store's default tax zone. Shipping isn't taxed.
- **Settings > Tax (`/tax`, owners);** the Shop API's `availableProvinces(countryCode)` fills the checkout's required state or province for the US and Canada.
- **Checks:** `nx run commerce:verify-tax`, plus cases in `verify-tenancy` and `verify-stores`.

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
- **Our own payment sign-up forms, as Shopify does:** EndofSzn would carry merchants' losses, pay Stripe's fees (so a store with no platform fee would cost us), keep every country's verification rules current and hold sensitive personal data. Stripe's embedded components inside EndofSzn instead.
- **Refunds in Stripe's payments list:** a refund there would skip the order's history, the activity log and assistant approvals.
- **Shared tax rates for all stores:** every merchant owes different taxes; per-store rates in Vendure's own tables keep totals, listings and search consistent.

## Superseded

- **The two-step checkout** (address and shipping, "Continue to payment", then a Payment Element on an intent created in between; 2026-10-16). Replaced (2026-10-17) by the one-page checkout with a deferred intent: two steps and a full form converted worse, it had no wallets, discount codes or guest email, and the summary had no images or phone layout.
- **Guest checkout refused** (`SignedInCheckoutOnlyStrategy`, 2026-10-13). Replaced (2026-10-17) by `StoreGuestCheckoutStrategy`. Vendure's default guest checkout finds the customer with the email in any store, overwrites their details and adds the current store to them, and a registered email anywhere blocks the guest, so guests were refused rather than given a strategy limited to one store. Requiring an account isn't industry practice: 18–19% of shoppers abandon when one is required (Baymard).
- **The selling region as both the default tax and shipping zone, chosen from Vendure's zones (the continents)** (2026-10-14). Replaced (2026-10-16): tax is set per country, US state and Canadian province, a continent can't carry a state's rate, and a province without its own rate must fall back to its country's for listings to match checkout. The region is now the shipping zone, and the tax zone follows the store's rates.
- **Stripe's components in one card, lazily loaded and themed from the page background** (2026-10-16). Replaced (2026-10-17) by the layout and theme under Payments. The page background is darker than the cards, and alpha was dropped from the semi-transparent tokens, so Stripe showed a darker box with near-white borders inside each card. Stacking every block in the main column also left the side column empty.
- **The test card on every store** (2026-10-13). Replaced (2026-10-16) by the Stripe card method; the test card stays in local development, so checks run without keys.

## Decision log

| Date | Decision | Status |
|---|---|---|
| 2026-10-13 | One channel per store; per-store shopper identities | Implemented |
| 2026-10-13 | Several stores per account; owner and staff roles; base merchant role | Implemented; the store picker shows store names, "All stores" for the default channel and "Add a store" (dashboard patch, 2026-10-14) |
| 2026-10-14 | Unique role codes in the database; provisioning skips codes whose roles exist | Implemented |
| 2026-10-13 | Remove `CustomerGroup` and `Tag` from merchants; filter channel listing | Implemented; store roles aligned at startup |
| 2026-10-13 | `StoreDomain` table; currency change copies prices | Implemented 2026-10-14, replacing the `storefrontDomains` custom field (migrated) |
| 2026-10-14 | Team: `StoreInvitation`, accepted at sign-in by verified email, last-owner guard under a store lock | Implemented |
| 2026-10-16 | Payments: a Stripe Connect account per store (Accounts v2, Managed Risk, direct charges) set up in Settings > Payments with Stripe's embedded components; a platform fee per store set by platform admins; refunds only from the order; checkout is EndofSzn's own page | Implemented and checked without keys; Stripe sign-up and real payments wait for keys |
| 2026-10-16 | Tax: per-store category and rates per country, US state and Canadian province; the state or province rate wins, then the country's, else none; the selling region is the shipping zone and the tax zone follows the rates | Implemented |
| 2026-10-17 | Guest checkout per store: one guest record per store and email made only at payment, accounts kept apart from guest records, signed status links and "Find my order", a store-branded confirmation email, nightly cleanup after 30 days, per-session limits in Redis and a WAF rule on the Shop API | Implemented |
| 2026-10-17 | One-page checkout on a deferred payment intent: wallets, Link, the Address Element, a collapsed discount code, the phone summary bar, and per-store checkout settings | Implemented |
| 2026-10-17 | The cart drawer and `/cart` page are EndofSzn's, configured per store (what the button opens, what adding does, the free-shipping bar, add-ons, wallets, notes, the empty cart) | Implemented |
| 2026-10-17 | Store designs as data: DTCG tokens and sections from a shared zod library, revisions that never change with draft, published and scheduled pointers, signed preview links, one renderer for every store | Implemented, with the Design page (live preview, before and after, select to edit, history), brand kit import and the site builder's recipes |
| 2026-10-17 | First-party storefront analytics per store with consent where needed, a funnel and real-visit Core Web Vitals on Insights; design tests with sticky variants and a minimum-traffic guard | Implemented (checked in the browser: consent, events through an order, the Insights widgets) |
