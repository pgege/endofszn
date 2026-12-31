# Setting up Stripe for EndofSzn

This guide connects a Stripe account to EndofSzn so stores can take card payments. You set up Connect once in your main Stripe account, then create a sandbox for each environment that copies it: one for local development and one per AWS environment. Live mode comes last, before launch. It takes about 30 minutes the first time.

## How EndofSzn uses Stripe

- **EndofSzn is a Stripe Connect platform.** Each store gets its own connected account, created when an owner clicks "Set up payments" in Settings > Payments. Shoppers' payments go straight to the store's account (direct charges), and Stripe pays the store out to its bank.
- **Stripe manages risk.** Stripe verifies each store, covers losses from stores' negative balances and charges its own fees to the store (Stripe calls this Managed Risk). The accounts use Stripe's Accounts v2 API with no Stripe Dashboard: stores sign up and manage payouts, disputes and documents inside EndofSzn, through Stripe's embedded components.
- **EndofSzn can take a platform fee** on each payment. It's off by default; platform admins set it on the Platform fees page.
- **Commerce needs four values**, read when it starts:

| Variable | What it is | Where it comes from |
|---|---|---|
| `STRIPE_SECRET_KEY` | Server key: a restricted key (`rk_…`) on AWS, the secret key (`sk_test_…`) locally | Stripe: Developers > API keys |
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
| Server key | Secret key `sk_test_…` (the forwarder needs it) | Restricted key `rk_test_…` | Restricted key `rk_live_…` |
| Events reach commerce through | `yarn dev`'s forwarder (`stripe listen`); signing secret: the CLI's | Two registered destinations (`yarn aws:stripe dev`) | Two registered destinations (`yarn aws:stripe prod`) |
| Connect branding | EndofSzn (set once in the account) | EndofSzn | EndofSzn |
| Site links | None (no public address) | `https://admin.dev.endofszn.com/dashboard/payments` | `https://admin.endofszn.com/dashboard/payments` |
| Applies after | `yarn setup:local`, restart `yarn dev` | Deploying `commerce-service` | Deploying `commerce-service` |

### Checklist per environment

Do these once per environment; only keys and signing secrets are ever redone (see Rotating).

1. **The account.** Prod: the main account, with Connect set up (step 1) and activated for live payments (step 7). Others: a sandbox that copies the main account (step 2), named EOS Local, EOS Dev, and so on.
2. **Connect branding** (Settings > Connect > Branding, not Settings > Business > Branding): business name **EndofSzn**, icon, logo, brand color `#EA580C`, accent `#C2410C`. Without the name Stripe shows the account's own ("EOS Dev uses Stripe…").
3. **Site links** (Settings > Connect > Site links; AWS environments only): the environment's address from the table in every row, Save each, then Validate. Answer "Does this page have the … embedded component?" with **Yes** for Notification banner, Account management, Payouts, Payments and Documents, and **No** for Balances (our page uses the Payouts component, which shows the balance).
4. **Keys** (Developers > API keys): locally the secret key; on AWS a restricted key (below) plus the publishable key.
5. **Store them and connect events.** Local: merge into `endofszn-local` ("The keys" in step 4) and run `yarn setup:local`. AWS: `./scripts/infra/stripe-setup.sh <env>`, which registers the two destinations and writes `endofszn-<env>-stripe`.
6. **Apply:** restart `yarn dev` locally; on AWS deploy `commerce-service` (with the platform owner's approval; a merge to `dev` deploys dev's stacks anyway).
7. **Check:** Settings > Payments shows **Set up payments**; on AWS the destinations' pages (Developers > Webhooks) show deliveries answered with 200; locally `commerce:stripe-listen` runs without an error.

### The restricted key (AWS)

Developers > API keys > **Create restricted key**, named `commerce <env>`. Set **Write** on these and leave everything else at None; they're every Stripe call commerce makes:

| Permission | Why |
|---|---|
| PaymentIntents | Card payments: create, update, capture when the order is placed, cancel a hold |
| Refunds | Refunds from the order, and looking one up before sending it again |
| Accounts (v2, with persons) | Creating and updating each store's connected account |
| Account Sessions | Stripe's embedded components in Settings > Payments |
| Payment Method Domains | Registering storefront and checkout domains for Apple Pay and Google Pay |

Registering the event destinations needs the Event destinations permission, which commerce doesn't: the setup script asks once for the account's secret key for that, uses it only to register, and never stores it. If Stripe adds a call commerce needs, the dashboard shows a permission error and the restricted key gets one more permission.

### Rotating

- **A key:** create a new one, run the environment's step 5 again (for AWS, `stripe-setup.sh <env>` also registers fresh destinations), apply, then delete the old key in Stripe.
- **A signing secret:** run `stripe-setup.sh <env>` again; Stripe only reveals a destination's secret when it's created, so the script replaces the destinations.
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

The local sandbox's four values live in the `endofszn-local` secret with every other local setting, so `yarn setup:local` writes them into `.env` and a new laptop needs nothing else. The webhook secrets are the CLI's signing secret for that sandbox (`STRIPE_API_KEY=<secret key> stripe listen --print-secret`, the same for both routes). To add or rotate them, merge into the secret without printing anything:

```bash
printf 'Local sandbox secret key (sk_test_...): '; read -rs SK; echo
printf 'Local sandbox publishable key (pk_test_...): '; read -r PK
WH=$(STRIPE_API_KEY="$SK" stripe listen --print-secret)
tmp=$(mktemp); chmod 600 "$tmp"
aws secretsmanager get-secret-value --region us-east-1 --secret-id endofszn-local --query SecretString --output text \
  | jq --arg sk "$SK" --arg pk "$PK" --arg wh "$WH" '. + {STRIPE_SECRET_KEY: $sk, STRIPE_PUBLISHABLE_KEY: $pk, STRIPE_CONNECT_WEBHOOK_SECRET: $wh, STRIPE_EVENTS_WEBHOOK_SECRET: $wh}' > "$tmp"
aws secretsmanager put-secret-value --region us-east-1 --secret-id endofszn-local --secret-string "file://$tmp" > /dev/null
rm -f "$tmp"; unset SK PK WH; yarn setup:local
```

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

1. **Find the site address** (replace `dev` with the environment):

   ```bash
   aws cloudformation list-exports --region us-east-1 \
     --query "Exports[?Name=='endofszn-dev-site-url'].Value" --output text
   ```

2. **Register the destinations and store the secret with one script**, which asks for the sandbox's keys without showing them and never prints a secret:

   ```bash
   ./scripts/infra/stripe-setup.sh dev     # or: yarn aws:stripe dev
   ```

   It registers the two destinations below against the site address, replacing this environment's earlier ones (a signing secret can only be read when a destination is created, so rotating means registering again), and writes `endofszn-<env>-stripe`. Give it a **restricted key** for commerce (Developers > API keys > Create restricted key) with write access to PaymentIntents, Refunds, Accounts (v2, with persons), Account Sessions and Payment Method Domains. Registering destinations needs the Event destinations permission too; if the restricted key lacks it, the script asks once for the sandbox's secret key, used only for registering and never stored. The table is what it registers, for reference or for doing it by hand: open [Webhooks](https://dashboard.stripe.com/webhooks) (in Workbench, under **Developers**) and click **Create an event destination**: open [Webhooks](https://dashboard.stripe.com/webhooks) (in Workbench, under **Developers**) and click **Create an event destination**.

   | | Stores | Store accounts |
   |---|---|---|
   | Events from | Connected accounts | Your account |
   | Payload style | Snapshot | Thin |
   | API version | `2026-09-30.endive` | (none; thin events have no version) |
   | Events | `payment_intent.amount_capturable_updated`, `payment_intent.succeeded`, `payment_intent.processing`, `payment_intent.payment_failed`, `payment_intent.canceled`, `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.closed`, `account.updated` | `v2.core.account.updated`, `v2.core.account.closed`, `v2.core.account[requirements].updated`, `v2.core.account[configuration.merchant].updated`, `v2.core.account[configuration.merchant].capability_status_updated` |
   | Destination | Webhook endpoint | Webhook endpoint |
   | URL | `<site>/api/commerce/payments/stripe/connect-webhook` | `<site>/api/commerce/payments/stripe/events` |
   | Signing secret goes in | `STRIPE_CONNECT_WEBHOOK_SECRET` | `STRIPE_EVENTS_WEBHOOK_SECRET` |

   By hand, copy each destination's **signing secret** (`whsec_…`) from its page. Stripe's v2 account events come from "Your account" even though they're about stores, which is why the two destinations differ.

3. **Fill in the [site links](https://dashboard.stripe.com/settings/connect/site-links)** (Settings > Connect > Site links, in the environment's sandbox; the local sandbox has no public address, so it has none). Every component is on one page, so use `https://admin.<platform domain>/dashboard/payments` for the notification banner, account management, payments, payouts, balances and documents. Click **Validate** next to each to check it opens.

4. **Only if you registered the destinations by hand**, store the four values in an `endofszn-<env>-stripe` secret. This asks for each value without showing it:

   ```bash
   ENV=dev
   printf 'Secret key: '; read -rs SK; echo
   printf 'Publishable key: '; read -r PK
   printf 'Stores destination signing secret: '; read -rs CW; echo
   printf 'Store accounts destination signing secret: '; read -rs EW; echo
   tmp=$(mktemp)
   jq -n --arg sk "$SK" --arg pk "$PK" --arg cw "$CW" --arg ew "$EW" \
     '{STRIPE_SECRET_KEY: $sk, STRIPE_PUBLISHABLE_KEY: $pk, STRIPE_CONNECT_WEBHOOK_SECRET: $cw, STRIPE_EVENTS_WEBHOOK_SECRET: $ew}' > "$tmp"
   aws secretsmanager create-secret --region us-east-1 --name "endofszn-$ENV-stripe" --secret-string "file://$tmp" > /dev/null \
     || aws secretsmanager put-secret-value --region us-east-1 --secret-id "endofszn-$ENV-stripe" --secret-string "file://$tmp" > /dev/null
   rm -f "$tmp"; unset SK PK CW EW
   ```

5. **Deploy commerce** with `./scripts/infra/deploy.sh dev commerce-service`. The script finds the secret by name and passes it to the commerce server; if it can't find it, it says card payments stay off. Containers read secrets when they start, so after changing a value, deploy again.
6. **Check it:** Settings > Payments shows **Set up payments**, and each event destination's page in Workbench shows deliveries answered with 200.

## 7. Going live

1. **Activate the Stripe account** in live mode with EndofSzn's real business, bank and identity details.
2. **Finish the platform in live mode.** Connect is already set up there (step 1), but sandboxes never copy settings back, so fill in the live [site links](https://dashboard.stripe.com/settings/connect/site-links) (required before live account sessions) and anything else you changed only in a sandbox.
3. **Branding and site links in EOS Prod**, then a live restricted key, and `./scripts/infra/stripe-setup.sh prod` (registers the live destinations and writes `endofszn-prod-stripe`), then deploy.
4. **Test once with a real card** and refund it.

Code storefronts send shoppers to checkout on its own host, `checkout.<platform domain>` (`CHECKOUT_ORIGIN`), with a one-time link that carries the cart and sign-in across. That host has a strict Content-Security-Policy that allows only our app, Stripe and the platform's images, and it is registered as a wallet domain on every connected account along with the store's own addresses.

## Troubleshooting

| What you see | Likely cause |
|---|---|
| Settings > Payments says card payments aren't available | Commerce has no keys: locally run `yarn setup:local` and restart; on AWS check `endofszn-<env>-stripe` exists, then deploy `commerce-service` |
| A menu item or setting in this guide seems missing | The left menu is collapsed (open **☰** next to the account name), the wrong account is selected, or the sandbox isn't a Connect platform: its Connect page shows **Get started** (step 2) |
| "Set up payments" fails with a message about Connect, the platform or losses | The sandbox isn't a Connect platform or the platform profile isn't finished: redo step 1, then create a new sandbox that copies the account (step 2) |
| The status stays In review or Action needed after onboarding | Account events aren't arriving: is `yarn dev`'s `commerce:stripe-listen` task running without an error? Reloading Settings > Payments also asks Stripe |
| Commerce logs "The signature does not match" | The webhook secret doesn't match: locally the forwarder stops with the fix (store the CLI's secret in `endofszn-local`); on AWS run `stripe-setup.sh <env>` again and deploy |
| Settings > Payments shows a Stripe permission error on AWS | The restricted key lacks a permission: add it in Developers > API keys (no redeploy needed) |
| A payment succeeded in Stripe but the order isn't paid | The shopper didn't return to the order page and the payment event didn't arrive. Check the stores destination's deliveries on AWS, or `commerce:stripe-listen`'s output locally. Stripe retries for three days, so it places the order as soon as an event gets through |
| An order page shows **Card payment problems** | A payment was charged but couldn't be added to the order (it was cancelled or already paid), or a refund wasn't confirmed by Stripe. Nothing was refunded automatically: refund the payment or send the refund again from that block, or fulfil the order |
| Stripe's forms in Settings > Payments stay blank | Something blocks Stripe's scripts (`js.stripe.com`, `connect-js.stripe.com`), such as an ad blocker |

Known limitation: Stripe's emails link stores to Settings > Payments, which opens on the store currently selected. Someone with several stores must pick the store the email names.

## Where it is in the code

- `apps/commerce/src/plugins/payments/`: the Stripe client, stores' accounts, platform fees, the card payment handler, the webhook routes and the dashboard pages.
- `apps/web/src/features/checkout/`: the checkout's card form.
- `scripts/infra/stripe-setup.sh` (`yarn aws:stripe <env>`): an AWS environment's destinations and secret.
- `scripts/stripe-listen.sh` (`commerce:stripe-listen`, part of `yarn dev`; `yarn stripe:listen` alone): local event forwarding.
- `infrastructure/cloudformation/commerce-service.yaml` and `scripts/infra/deploy.sh`: the `endofszn-<env>-stripe` secret on AWS.
- Decisions and rules: `.cursor/skills/endofszn-tenancy-stores/SKILL.md` (Payments).
