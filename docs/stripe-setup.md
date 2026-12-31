# Setting up Stripe for EndofSzn

This guide connects a Stripe account to EndofSzn so stores can take card payments. You set up Connect once in your main Stripe account, then create a sandbox for each environment that copies it: one for local development and one per AWS environment. Live mode comes last, before launch. It takes about 30 minutes the first time.

## How EndofSzn uses Stripe

- **EndofSzn is a Stripe Connect platform.** Each store gets its own connected account, created when an owner clicks "Set up payments" in Settings > Payments. Shoppers' payments go straight to the store's account (direct charges), and Stripe pays the store out to its bank.
- **Stripe manages risk.** Stripe verifies each store, covers losses from stores' negative balances and charges its own fees to the store (Stripe calls this Managed Risk). The accounts use Stripe's Accounts v2 API with no Stripe Dashboard: stores sign up and manage payouts, disputes and documents inside EndofSzn, through Stripe's embedded components.
- **EndofSzn can take a platform fee** on each payment. It's off by default; platform admins set it on the Platform fees page.
- **Commerce needs four values**, read when it starts:

| Variable | What it is | Where it comes from |
|---|---|---|
| `STRIPE_SECRET_KEY` | Server key: a secret key with custom permissions (`rk_…`) on AWS, the full-access one (`sk_test_…`) locally | Stripe: Developers > API keys |
| `STRIPE_PUBLISHABLE_KEY` | Browser key (`pk_test_…` or `pk_live_…`), used by the checkout and the dashboard | Stripe: Developers > API keys |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | Signing secret for events from stores' accounts | The Stripe CLI locally; the "stores" event destination on AWS |
| `STRIPE_EVENTS_WEBHOOK_SECRET` | Signing secret for account status events | The Stripe CLI locally; the "store accounts" event destination on AWS |

- **Stripe calls two routes on commerce:**
  - `/api/commerce/payments/stripe/connect-webhook` gets events from stores' accounts: payments, refunds, disputes and account updates.
  - `/api/commerce/payments/stripe/events` gets "thin" events about the stores' accounts (Stripe's v2 account events), which keep each store's status (In review, Action needed, Live) up to date.

Without the keys, everything still works locally with the test card, and Settings > Payments says card payments aren't available yet.

## Every environment at a glance

One Stripe account with live mode for production and a sandbox per other environment, so their stores, payments and settings never mix. Each environment's four values live in AWS Secrets Manager, never only on a laptop.

| | Local | Dev | Prod |
|---|---|---|---|
| Stripe account | Sandbox **EOS Local** | Sandbox **EOS Dev** | **EOS Prod** (the main account, live mode) |
| Values in | `endofszn-local` (with every local setting; `yarn setup:local` writes `.env`) | `endofszn-dev-stripe` | `endofszn-prod-stripe` |
| Server key | The full-access secret key `sk_test_…` (the forwarder needs it) | A secret key with custom permissions, `rk_test_…` | The same in live mode, `rk_live_…` |
| Events reach commerce through | `yarn dev`'s forwarder (`stripe listen`); signing secret: the CLI's | Two event destinations in EOS Dev (step 6) | Two event destinations in EOS Prod (step 6) |
| Connect branding | EndofSzn (set once in the account) | EndofSzn | EndofSzn |
| Site links | None (no public address) | `https://admin.dev.endofszn.com/dashboard/payments` | `https://admin.endofszn.com/dashboard/payments` |
| Applies after | `yarn setup:local`, restart `yarn dev` | Deploying `commerce-service` | Deploying `commerce-service` |

### The four values, by environment

Every environment has the same four variables under the same names; only where each value comes from differs. On AWS you create the server key, copy the publishable key, and copy the two signing secrets Stripe shows when you create the event destinations; then you put all four in the environment's AWS secret.

| Variable | Local (EOS Local) | Dev and prod |
|---|---|---|
| `STRIPE_SECRET_KEY` | The sandbox's full-access secret key `sk_test_…` | The secret key with custom permissions you create (`rk_…`) |
| `STRIPE_PUBLISHABLE_KEY` | `pk_test_…` (Developers > API keys) | `pk_…` (Developers > API keys) |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | The Stripe CLI's signing secret for the sandbox | The "stores" event destination's signing secret (step 6) |
| `STRIPE_EVENTS_WEBHOOK_SECRET` | The same CLI secret | The "store accounts" event destination's signing secret (step 6) |

### Checklist per environment

Do these once per environment; only keys and signing secrets are ever redone (see Rotating).

1. **The account.** Prod: the main account, with Connect set up (step 1) and activated for live payments (step 7). Others: a sandbox that copies the main account (step 2), named EOS Local, EOS Dev, and so on.
2. **Connect branding** (Settings > Connect > Branding, not Settings > Business > Branding): business name **EndofSzn**, icon, logo, brand color `#EA580C`, accent `#C2410C`. Without the name Stripe shows the account's own ("EOS Dev uses Stripe…").
3. **Site links** (Settings > Connect > Site links; AWS environments only): the environment's address from the table in every row, Save each, then Validate. Answer "Does this page have the … embedded component?" with **Yes** for Notification banner, Account management, Payouts, Payments and Documents, and **No** for Balances (our page uses the Payouts component, which shows the balance).
4. **Keys** (Developers > API keys): locally the full-access secret key; on AWS a secret key with custom permissions (below) plus the publishable key.
5. **Connect events and store the values.** Local: add them to `endofszn-local` ("The keys" in step 4) and run `yarn setup:local`. AWS: create the two event destinations, then the `endofszn-<env>-stripe` secret (step 6), by hand or with `./scripts/infra/stripe-setup.sh <env>`, which does both.
6. **Apply:** restart `yarn dev` locally; on AWS deploy `commerce-service` (with the platform owner's approval; a merge to `dev` deploys dev's stacks anyway).
7. **Check:** Settings > Payments shows **Set up payments**; on AWS the destinations' pages (Developers > Webhooks) show deliveries answered with 200; locally `commerce:stripe-listen` runs without an error.

### The server key on AWS (`commerce-<env>`, a secret key with custom permissions)

"Commerce" is EndofSzn's backend server, the program that calls Stripe (payments, refunds, stores' Stripe accounts). The server key is the key it calls Stripe with, and the value of `STRIPE_SECRET_KEY`. On AWS it's a key you create for it, named `commerce-<env>`, with only the permissions below.

**Why a second key.** Every account and sandbox comes with a full-access secret key (`sk_…`, named "Secret key") that can do everything: move money, refund, delete data, create webhooks, change settings. Commerce runs on servers all the time, so its key is the one most likely to leak someday. Stripe's secret keys can be limited to chosen permissions (Stripe calls this custom permissions; such keys start with `rk_`, and were called restricted keys until Stripe merged the two types), so a leak is contained. The full-access key stays in Stripe and is never stored anywhere else.

**Creating it:**

1. Open the environment's account: the account name at the top left, then **Switch to sandbox > EOS Dev** (or the main account, EOS Prod, for live). A sandbox shows a dark "Sandbox" banner across the top.
2. Click **Developers** (bottom left), then the **API keys** tab (or search "API keys"). The publishable key (`pk_…`) is at the top right with a copy button; the list below holds the secret keys, starting with the full-access "Secret key" (`sk_…`).
3. Click **+ Create secret key** (top right).
4. **Choose how you'll use this key:** **Building your own integration**, then Continue.
5. **Start with a template:** tick nothing and click **Customize permissions** (the **Facilitate payments as a SaaS platform** template also works, with more permissions than commerce needs).
6. **Select permissions:** find each permission below with **Search by resource or endpoint** and click **Write** in the column the table says. **In your account** is what EndofSzn does as the platform; **In connected accounts** is what it does inside a store's own Stripe account (payments are direct charges there). Leave everything else at None, including Connect's **Accounts** (the older v1 API, which commerce doesn't use) and the Customer and Recipient configurations. Account Sessions shows "Elevated risk": expected, since it opens a store's Stripe pages.
7. **Name and review your key:** check the summary is exactly the six rows of the table below (Stripe flags Account Sessions and Merchant Configuration as elevated risk; expected). Name it `commerce-<env>` and give it the note "Used by EndofSzn commerce on AWS <env>. Stored in Secrets Manager endofszn-<env>-stripe as STRIPE_SECRET_KEY. Permissions are listed in docs/stripe-setup.md.", then click **Create key** (Stripe may ask for a code from your email or authenticator).
8. Click the key to copy it (`rk_…`). In live mode Stripe shows it only once.

The permissions are every Stripe call commerce makes:

| Permission (search for) | Write in | Why |
|---|---|---|
| PaymentIntents | In connected accounts | Card payments: create, update, capture when the order is placed, cancel a hold |
| Charges and Refunds | In connected accounts | Refunds from the order, and looking one up before sending it again |
| Payment Method Domains | In connected accounts | Registering storefront and checkout domains for Apple Pay and Google Pay on each store's account |
| Accounts v2 (the row named Accounts v2; it offers only Read) | **Read** in your account | Reading each store's account and its requirements |
| Merchant Configuration (Accounts v2 section) | In your account (Stripe sets "In connected accounts" to match; leave it) | Creating and updating a store's account, its owner (representative) included: card payments and Link are its merchant configuration. Stripe doesn't list persons separately |
| Account Sessions | In your account | Stripe's embedded components in Settings > Payments |

If commerce makes a call its key doesn't allow, Stripe's error names the missing permission: add it to the same key in Developers > API keys (no redeploy needed).

### Rotating

- **A key:** create a new one, replace `STRIPE_SECRET_KEY` in the environment's secret (Secrets Manager > the secret > **Retrieve secret value** > **Edit**), apply (step 6), then delete the old key in Stripe (its **⋯** menu on the API keys page).
- **A signing secret:** on the destination's page in Developers > Webhooks, **Roll secret** (or create the destination again), then replace the value in the secret and apply. Or run `./scripts/infra/stripe-setup.sh <env>` again, which replaces both destinations and the secret's values.
- **A key, with the script:** create the new key, run the script with it, apply, then delete the old key.
- **Locally:** the CLI's signing secret for a sandbox doesn't change; after a new sandbox or key, follow "The keys" in step 4.

## Finding things in Stripe's Dashboard

- **Check which account you're in** before each step: the account picker (top left) shows your business name for your main account, and a sandbox has a "Sandbox" banner across the top.
- **Links in this guide** go to Stripe's page for each setting. If one opens in the wrong account, switch with the account picker and find the page through the menu or the search box.
- **In a narrow window** Stripe hides its left menu behind **☰**, next to the account name. The **Search** box at the top finds settings pages by name, such as "Platform profile".

## 1. Set up Connect in your main account

Do this in your main account, not in a sandbox. A sandbox copies your account's Connect settings once, when it's created, so a sandbox made from scratch, or made before this step, isn't a Connect platform.

If the Connect page already shows **Connect overview** (with Connected accounts and Compliance in the menu) instead of **Get started with Connect**, the account is already a platform: skip to step 5 below (branding). Stripe's own setup guide (payments, products, invoices, Tax) isn't for EndofSzn: products live in EndofSzn and stores set their own tax rates.

1. Select your main account in the account picker.
2. Open [Connect](https://dashboard.stripe.com/connect) (in the left menu, or search for "Connect") and click **Get started with Connect**.
3. Choose **Complete your platform profile** and click **Start**. Stripe asks about your business and how you'll use Connect, then shows a summary. The answers that match EndofSzn:
   - **Your users** are businesses selling to their own customers (EndofSzn is software for online stores), not a marketplace selling on their behalf.
   - **Payments** go directly to your users' accounts (direct charges).
   - **Losses** from your users' negative balances are Stripe's responsibility, and Stripe collects its fees from your users.
   - **Your users** get no Stripe Dashboard: you embed Stripe's components, onboarding included, in your own site.

   If a question doesn't fit these, take a screenshot and ask before answering: some answers can't be changed later. The [platform profile](https://dashboard.stripe.com/connect/settings/profile) page shows your answers afterwards.
4. Skip **Add business details to activate your account** for now. That activates live payments, and it's only needed for going live.
5. Set the [Connect branding](https://dashboard.stripe.com/settings/connect/stripe-dashboard/branding) (Settings > Connect > Branding, not Settings > Business > Branding, which is for Stripe's own Checkout and receipts that EndofSzn doesn't use): click **Customize**, then set the **Business name** to **EndofSzn** (Stripe's form says "EndofSzn uses Stripe…"), the icon and logo, the **Brand color** `#EA580C` and the **Accent color** `#C2410C`, and save. Stripe shows them in onboarding and in its emails to stores, and new sandboxes copy them. Without a business name here Stripe shows the account's own name (such as "EOS Prod uses Stripe…"); set it in each sandbox made before this step too.

## 2. Create a sandbox that copies it

A sandbox is an isolated test copy of your account. Nothing in it moves real money.

1. In the account picker, choose **Switch to sandbox > Create sandbox**.
2. Name it **EOS Local** and choose **Copy your account**, so it's a Connect platform with the settings from step 1.
3. Open the sandbox, then its **Connect** page from the left menu. It should show your connected accounts (none yet). If it offers **Get started with Connect** instead, the sandbox was made before step 1: create a new one the same way. You can delete the old one under **Switch to sandbox > Manage sandboxes**.
4. A sandbox copies the branding only when it's created. If Stripe's form in EndofSzn names your company (for example "Geeg Ltd sandbox uses Stripe…") instead of EndofSzn, set the [Connect branding](https://dashboard.stripe.com/settings/connect/stripe-dashboard/branding) again while in the sandbox.

A Stripe account can have up to five sandboxes. Create one per AWS environment you test against (**EOS Dev**; the main account itself is named **EOS Prod**, since live mode is production), the same way, so their test data stays apart.

Two settings can wait:

- **Radar** (fraud screening) is already on for every payment, stores' payments included. Managed Risk requires that, and nothing needs changing. The [Radar settings](https://dashboard.stripe.com/settings/radar) page has a **Platform controls for direct charges** option for applying your own rules to stores' payments; it only appears on a Connect platform, and its default is fine.
- **Site links** ([Connect settings > Site links](https://dashboard.stripe.com/settings/connect/site-links)) tell Stripe which page of your site hosts each embedded component, so its emails to stores can link there. They're required before live mode and optional in a sandbox, and they need your public address, so fill them in with an AWS environment (step 6).

## 3. Get the sandbox's API keys

In the sandbox, open **Developers** (bottom left), then **API keys**. You need the **Publishable key** (`pk_test_…`) and the **Secret key** (`sk_test_…`, click **Reveal**). Treat the secret key like a password: never commit it, paste it into chat or put it in a ticket.

## 4. Local development

### Install the Stripe CLI

The CLI forwards the sandbox's events to your laptop, because Stripe can't reach `localhost`: `brew install stripe/stripe-cli/stripe`. No `stripe login` is needed; the forwarder uses the sandbox key.

### The keys (2026-12-31: kept in AWS, not on one laptop)

The local sandbox's four values live in the `endofszn-local` secret with every other local setting, so `yarn setup:local` writes them into `.env` and a new laptop needs nothing else. To add or change them:

1. **Get the values.** In EOS Local: Developers > **API keys**: the publishable key (`pk_test_…`, top right) and the full-access **Secret key** (`sk_test_…`, in the list). The webhook signing secret is the Stripe CLI's for this sandbox; print it in your own terminal (never in a chat) with `STRIPE_API_KEY=<the sk_test_ key> stripe listen --print-secret`. It's the same for both webhook variables and doesn't change.
2. **Put them in the secret.** AWS console, region **us-east-1** > **Secrets Manager** > **endofszn-local** > **Retrieve secret value** > **Edit**. In the key/value view, add or change these four rows, then **Save**:

   | Key | Value |
   |---|---|
   | `STRIPE_SECRET_KEY` | the `sk_test_…` key |
   | `STRIPE_PUBLISHABLE_KEY` | the `pk_test_…` key |
   | `STRIPE_CONNECT_WEBHOOK_SECRET` | the CLI's signing secret |
   | `STRIPE_EVENTS_WEBHOOK_SECRET` | the same signing secret |
3. **Apply.** Run `yarn setup:local` (it rewrites `.env` from the secret), then restart `yarn dev`.

`.env.local` (gitignored, loaded before `.env`, never overwritten by `yarn setup:local`) is only for a developer who uses their own sandbox: their `STRIPE_*` lines there win.

### Run it

1. Restart the stack so commerce reads the keys: stop `yarn dev`, then start it again. `yarn dev` also forwards Stripe's events to commerce (`nx run commerce:stripe-listen`, or `yarn stripe:listen` on its own), as Stripe does on AWS: card payments are placed by these events when the shopper's browser doesn't report back, so keep it running. It uses your sandbox key, so no `stripe login` is needed, and it stops with an explanation if commerce's webhook secrets aren't the CLI's. It runs two `stripe listen` processes, because Stripe can't send snapshot events (payments, refunds, disputes) and thin events (account status) to one destination.
2. Open the dashboard, select a store you own, and go to **Settings > Payments**. You should see **Set up payments**. If it still says card payments aren't available, commerce didn't get the keys: run `yarn setup:local` and restart.

## 5. Try it end to end

### Sign a store up

In **Settings > Payments**, choose how the store sells (**As myself** is the quickest) and click **Set up payments**. EndofSzn fills in the owner's name and email, the state from the store's selling region (Settings > Store), and a product description from the store's products, uses the store name on card statements, and leaves the bank account for later, so Stripe's form asks only for what EndofSzn doesn't know. Locally it also asks for a website, because `localhost` addresses don't count; any `https://` address works. Use these test values; a sandbox never checks real identities.

| Field | Test value |
|---|---|
| Mobile number | `000 000 0000` |
| SMS code | `000-000` |
| Date of birth | `01/01/1901` |
| Home address, line 1 | `address_full_match`, with a real city, state and ZIP (such as New York, NY 10001) |
| Social Security number | `000-00-0000` (or last four `0000`) |
| Website | Any address, such as the store's storefront |

When you finish, the status moves to **In review**, then **Live**, usually within a minute: the store can take cards. Each change arrives as an event through the forwarder in `yarn dev`; reloading the page also asks Stripe for the latest status.

Then add the bank account under **Payouts** on the same page, so Stripe can pay the store out. Until then, sales wait in the store's Stripe balance.

| Bank account | Test value |
|---|---|
| US | Routing `110000000`, account `000123456789` |
| Canada | Transit and institution `11000-000`, account `000123456789` |

### Pay at the storefront

Open the store's storefront, add something to the cart and check out. At the payment step, Stripe's card form appears. Use any future expiry date, any CVC and any postal code:

| Card | What happens |
|---|---|
| `4242 4242 4242 4242` | Pays at once |
| `4000 0025 0000 3155` | Asks for 3D Secure in a pop-up; choose **Complete** |
| `4000 0000 0000 9995` | Declined (insufficient funds): the checkout shows the error |
| `4000 0000 0000 0259` | Pays, then a dispute opens a few seconds later |

After paying, the order page says **Paid**.

### Check the rest

- **Refund:** in the dashboard, open the order and refund it. The refund is **Settled** when Stripe completes it: usually at once in a sandbox, otherwise when Stripe's `refund.updated` event arrives. It also appears in Settings > Payments > Card payments.
- **Dispute:** pay with `4000 0000 0000 0259`. The order gets a note ("The shopper's bank opened a dispute…"), and the store answers it in Settings > Payments > Card payments.
- **Platform fee:** as a platform admin, open **Settings > Platform fees**, give the store a fee, and pay again. EndofSzn's share appears on the sandbox's [collected fees](https://dashboard.stripe.com/connect/application_fees) page.
- **Activity log:** Settings > Activity shows the payment setup, the store going live, fee changes and the dispute note.
- **Checks:** `npx nx run commerce:verify-payments` still passes with keys; it signs its test events with your CLI secret.

## 6. An AWS environment (dev, staging or prod)

Do this when the environment's stacks exist; deploying any stack needs the platform owner's approval. Use its own sandbox for dev and staging (steps 2 and 3) and live mode for prod.

**Two ways, same result.** Steps 3 and 5 (the event destinations and the AWS secret) can be done by hand in Stripe and the AWS console, as written below, or with the script, which does exactly those steps:

```bash
./scripts/infra/stripe-setup.sh dev     # or: yarn aws:stripe dev (prod: live keys)
```

It reads the site address (step 1), asks for the server key and the publishable key without showing them, registers the two destinations from step 3's table (replacing this environment's earlier ones, since Stripe shows a signing secret only when a destination is created), and creates or updates `endofszn-<env>-stripe` with the four values from step 5. Registering destinations needs the Event destinations permission, which the server key doesn't have, so it also asks once for the account's full-access secret key, uses it only to register, and never stores it. It never prints a secret. You still do steps 2 (the key), 4 (site links), 6 (deploy) and 7 (check) yourself.

1. **Find the site address.** AWS console > **CloudFormation** > **Exports** (left menu), search `site-url`: the value of `endofszn-<env>-site-url`. For dev it's `https://accounts.dev.endofszn.com`. It isn't a page to open (it shows the sign-in page); it's only the start of the two webhook addresses Stripe calls in step 3.

2. **Create the server key** (`commerce-<env>`) in the environment's account: "The server key on AWS" above. Also copy the publishable key (Developers > API keys, top right).

3. **Create the two event destinations** (the script does this) in the environment's account: Developers > **Webhooks** (or search "Webhooks") > **Create an event destination**. Go through Stripe's screens once per destination with these values:

   | Screen | "stores" | "store accounts" |
   |---|---|---|
   | Events from | **Connected accounts** | **Your account** |
   | Payload style | **Snapshot** | **Thin** |
   | API version | **2026-09-30.endive** | (not asked) |
   | Events (search each) | `payment_intent.amount_capturable_updated`, `payment_intent.succeeded`, `payment_intent.processing`, `payment_intent.payment_failed`, `payment_intent.canceled`, `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.closed`, `account.updated` | `v2.core.account.updated`, `v2.core.account.closed`, `v2.core.account[requirements].updated`, `v2.core.account[configuration.merchant].updated`, `v2.core.account[configuration.merchant].capability_status_updated` |
   | Destination type | **Webhook endpoint** | **Webhook endpoint** |
   | Name | `EndofSzn <env>: stores` | `EndofSzn <env>: store accounts` |
   | Endpoint URL | `<site>/api/commerce/payments/stripe/connect-webhook` | `<site>/api/commerce/payments/stripe/events` |

   After creating each, open it and click **Reveal** next to **Signing secret** (`whsec_…`); keep each with its name. Stripe's v2 account events come from "Your account" even though they're about stores, which is why the two differ.

4. **Fill in the site links:** the checklist above (item 3).

5. **Create the AWS secret** (the script does this). AWS console, region **us-east-1** > **Secrets Manager** > **Store a new secret** > **Other type of secret**, with these four key/value rows (names exactly as written):

   | Key | Value |
   |---|---|
   | `STRIPE_SECRET_KEY` | the server key (`rk_…`) |
   | `STRIPE_PUBLISHABLE_KEY` | the publishable key (`pk_…`) |
   | `STRIPE_CONNECT_WEBHOOK_SECRET` | the "stores" signing secret |
   | `STRIPE_EVENTS_WEBHOOK_SECRET` | the "store accounts" signing secret |

   **Next** > secret name **`endofszn-<env>-stripe`** (exactly; the deploy finds it by name) > **Next** > rotation off > **Store**. To change a value later: the secret > **Retrieve secret value** > **Edit**.

6. **Deploy commerce** with `./scripts/infra/deploy.sh dev commerce-service`. The script finds the secret by name and passes it to the commerce server; if it can't find it, it says card payments stay off. Containers read secrets when they start, so after changing a value, deploy again.
7. **Check it:** Settings > Payments shows **Set up payments**, and each event destination's page in Workbench shows deliveries answered with 200.

## 7. Going live

1. **Activate the Stripe account** in live mode with EndofSzn's real business, bank and identity details.
2. **Finish the platform in live mode.** Connect is already set up there (step 1), but sandboxes never copy settings back, so fill in the live [site links](https://dashboard.stripe.com/settings/connect/site-links) (required before live account sessions) and anything else you changed only in a sandbox.
3. **Branding and site links in EOS Prod**, then commerce's live key (custom permissions), the two live event destinations and `endofszn-prod-stripe` (step 6), then deploy.
4. **Test once with a real card** and refund it.

Code storefronts send shoppers to checkout on its own host, `checkout.<platform domain>` (`CHECKOUT_ORIGIN`), with a one-time link that carries the cart and sign-in across. That host has a strict Content-Security-Policy that allows only our app, Stripe and the platform's images, and it is registered as a wallet domain on every connected account along with the store's own addresses.

## Troubleshooting

| What you see | Likely cause |
|---|---|
| Settings > Payments says card payments aren't available | Commerce has no keys: locally run `yarn setup:local` and restart; on AWS check `endofszn-<env>-stripe` exists, then deploy `commerce-service` |
| A menu item or setting in this guide seems missing | The left menu is collapsed (open **☰** next to the account name), the wrong account is selected, or the sandbox isn't a Connect platform: its Connect page shows **Get started** (step 2) |
| "Set up payments" fails with a message about Connect, the platform or losses | The sandbox isn't a Connect platform or the platform profile isn't finished: redo step 1, then create a new sandbox that copies the account (step 2) |
| The status stays In review or Action needed after onboarding | Account events aren't arriving: is `yarn dev`'s `commerce:stripe-listen` task running without an error? Reloading Settings > Payments also asks Stripe |
| Commerce logs "The signature does not match" | The webhook secret doesn't match: locally the forwarder stops with the fix (store the CLI's secret in `endofszn-local`); on AWS copy the destination's signing secret again (Developers > Webhooks > the destination > **Reveal**) into `endofszn-<env>-stripe`, then deploy |
| Settings > Payments shows a Stripe permission error on AWS | The server key lacks a permission: add it to the key in Developers > API keys (no redeploy needed) |
| A payment succeeded in Stripe but the order isn't paid | The shopper didn't return to the order page and the payment event didn't arrive. Check the stores destination's deliveries on AWS, or `commerce:stripe-listen`'s output locally. Stripe retries for three days, so it places the order as soon as an event gets through |
| An order page shows **Card payment problems** | A payment was charged but couldn't be added to the order (it was cancelled or already paid), or a refund wasn't confirmed by Stripe. Nothing was refunded automatically: refund the payment or send the refund again from that block, or fulfil the order |
| Stripe's forms in Settings > Payments stay blank | Something blocks Stripe's scripts (`js.stripe.com`, `connect-js.stripe.com`), such as an ad blocker |

Known limitation: Stripe's emails link stores to Settings > Payments, which opens on the store currently selected. Someone with several stores must pick the store the email names.

## Where it is in the code

- `apps/commerce/src/plugins/payments/`: the Stripe client, stores' accounts, platform fees, the card payment handler, the webhook routes and the dashboard pages.
- `apps/web/src/features/checkout/`: the checkout's card form.
- `scripts/infra/stripe-setup.sh` (`yarn aws:stripe <env>`): step 6's destinations and secret, the same as doing them by hand.
- `scripts/stripe-listen.sh` (`commerce:stripe-listen`, part of `yarn dev`; `yarn stripe:listen` alone): local event forwarding.
- `infrastructure/cloudformation/commerce-service.yaml` and `scripts/infra/deploy.sh`: the `endofszn-<env>-stripe` secret on AWS.
- Decisions and rules: `.cursor/skills/endofszn-tenancy-stores/SKILL.md` (Payments).
