# Setting up Stripe for EndofSzn

This guide connects a Stripe account to EndofSzn so stores can take card payments. Follow it once per environment: first a sandbox for local development, then one per AWS environment, then live mode before launch. It takes about 30 minutes the first time.

## How EndofSzn uses Stripe

- **EndofSzn is a Stripe Connect platform.** Each store gets its own connected account, created when an owner clicks "Set up payments" in Settings > Payments. Shoppers' payments go straight to the store's account (direct charges), and Stripe pays the store out to its bank.
- **Stripe manages risk.** Stripe verifies each store, covers losses from stores' negative balances and charges its own fees to the store (Stripe calls this Managed Risk). The accounts use Stripe's Accounts v2 API with no Stripe Dashboard: stores sign up and manage payouts, disputes and documents inside EndofSzn, through Stripe's embedded components.
- **EndofSzn can take a platform fee** on each payment. It's off by default; platform admins set it on the Platform fees page.
- **Commerce needs four values**, read when it starts:

| Variable | What it is | Where it comes from |
|---|---|---|
| `STRIPE_SECRET_KEY` | Server key (`sk_test_…` or `sk_live_…`) | Stripe: Developers > API keys |
| `STRIPE_PUBLISHABLE_KEY` | Browser key (`pk_test_…` or `pk_live_…`), used by the checkout and the dashboard | Stripe: Developers > API keys |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | Signing secret for events from stores' accounts | The Stripe CLI locally; the "stores" event destination on AWS |
| `STRIPE_EVENTS_WEBHOOK_SECRET` | Signing secret for account status events | The Stripe CLI locally; the "store accounts" event destination on AWS |

- **Stripe calls two routes on commerce:**
  - `/api/commerce/payments/stripe/connect-webhook` gets events from stores' accounts: payments, refunds, disputes and account updates.
  - `/api/commerce/payments/stripe/events` gets "thin" events about the stores' accounts (Stripe's v2 account events), which keep each store's status (In review, Action needed, Live) up to date.

Without the keys, everything still works locally with the test card, and Settings > Payments says card payments aren't available yet.

## 1. Create a sandbox

A sandbox is an isolated test copy of your Stripe account. Nothing in it moves real money.

1. In the [Stripe Dashboard](https://dashboard.stripe.com), open the account picker (top left) and choose **Switch to sandbox > Create sandbox**.
2. Name it **EndofSzn local** and choose **Create an account from scratch**.
3. Open the sandbox. A banner at the top shows you're in it. Do every step below inside the sandbox.

A Stripe account can have up to five sandboxes. Create another one for each AWS environment you test against (for example **EndofSzn dev**), so their test data stays apart.

## 2. Set up Connect in the sandbox

Stripe won't create stores' accounts until the platform is set up. Labels in Stripe's Dashboard change from time to time; search the Dashboard for the page name if a path below doesn't match.

1. **Register the platform.** Open **Connect** (search the Dashboard for "Connect") and click **Get started**. When Stripe asks how you'll use Connect, choose the answers that match EndofSzn:
   - you're a **platform** (software) whose users are **businesses selling to their own customers**, not a marketplace;
   - **Stripe** is responsible for losses (negative balances), and **Stripe** collects its fees from your users;
   - your users get **no Stripe Dashboard**: you embed Stripe's components in your own site, including onboarding.
2. **Complete the platform profile.** Go to **Settings > Connect > Platform profile** and answer every question. Stripe uses it to approve the platform and the loss-liability setup.
3. **Add your branding.** Go to **Settings > Connect > Branding** (or **Settings > Branding**) and set the business name **EndofSzn**, an icon and a brand colour. Stripe shows them in onboarding and in the emails it sends stores.
4. **Turn on Radar for stores' payments.** Managed Risk requires Radar on every payment a store takes. Go to **Radar > Risk controls > Platform payment controls** and choose **Only my platform controls fraud prevention rules and settings**.
5. **Site links** (Settings > Connect > Site links) tell Stripe which page of your site hosts each embedded component, so its emails to stores can link there. They're required before live mode and optional in a sandbox, and they should be your public https address, so fill them in when you have an AWS environment (step 6).

## 3. Get the API keys

In the sandbox, go to **Developers > API keys**. You need the **Publishable key** (`pk_test_…`) and the **Secret key** (`sk_test_…`, click **Reveal**). Treat the secret key like a password: never commit it, paste it into chat or put it in a ticket.

## 4. Local development

### Install and connect the Stripe CLI

The CLI forwards the sandbox's events to your laptop, because Stripe can't reach `localhost`.

```bash
brew install stripe/stripe-cli/stripe
stripe login      # approve in the browser, and authorize the EndofSzn local sandbox
stripe switch     # pick the EndofSzn local sandbox
stripe whoami     # check it shows the sandbox
```

### Give commerce the keys

Commerce reads `.env.local` at the repo root before `.env`. It's gitignored, and `yarn setup:local` never overwrites it, so it's the place for values that are yours alone. Run this from the repo root: it asks for the two keys without showing them, adds the CLI's signing secret, and replaces any earlier Stripe lines.

```bash
touch .env.local && grep -v '^STRIPE_' .env.local > .env.local.new; mv .env.local.new .env.local
printf 'Sandbox secret key (sk_test_...): '; read -rs SK; echo
printf 'Sandbox publishable key (pk_test_...): '; read -r PK
WH=$(stripe listen --print-secret)
printf 'STRIPE_SECRET_KEY=%s\nSTRIPE_PUBLISHABLE_KEY=%s\nSTRIPE_CONNECT_WEBHOOK_SECRET=%s\nSTRIPE_EVENTS_WEBHOOK_SECRET=%s\n' "$SK" "$PK" "$WH" "$WH" >> .env.local
chmod 600 .env.local; unset SK PK WH
```

The CLI's signing secret belongs to your machine and doesn't change between runs, so one value serves both webhook routes. Every developer has their own, which is why it's in `.env.local` and not in a shared secret.

### Run it

1. Restart the stack so commerce reads the keys: stop `yarn dev`, then start it again.
2. In a second terminal, run `yarn stripe:listen`. It runs two `stripe listen` processes, because Stripe can't send snapshot events (payments, refunds, disputes) and thin events (account status) to one destination. Keep it running while you test; stop both with Ctrl+C.
3. Open the dashboard, select a store you own, and go to **Settings > Payments**. You should see **Set up payments**. If it still says card payments aren't available, commerce didn't get the keys: check `.env.local` and restart.

## 5. Try it end to end

### Sign a store up

In **Settings > Payments**, click **Set up payments**, then fill in Stripe's form with these test values. A sandbox never checks real identities.

| Field | Test value |
|---|---|
| Mobile number | `000 000 0000` |
| SMS code | `000-000` |
| Business type | Individual (the quickest) |
| Date of birth | `01/01/1901` |
| Home address, line 1 | `address_full_match`, with a real city, state and ZIP (such as New York, NY 10001) |
| Social Security number | `000-00-0000` (or last four `0000`) |
| Website | Any address, such as the store's storefront |
| Bank account (US) | Routing `110000000`, account `000123456789` |
| Bank account (Canada) | Transit and institution `11000-000`, account `000123456789` |

When you finish, the status moves to **In review**, then **Live**, usually within a minute. Each change arrives as an event through `yarn stripe:listen`; reloading the page also asks Stripe for the latest status.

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
- **Platform fee:** as a platform admin, open **Settings > Platform fees**, give the store a fee, and pay again. EndofSzn's share appears in the sandbox under **Connect > Collected fees**.
- **Activity log:** Settings > Activity shows the payment setup, the store going live, fee changes and the dispute note.
- **Checks:** `npx nx run commerce:verify-payments` still passes with keys; it signs its test events with your CLI secret.

## 6. An AWS environment (dev, staging or prod)

Do this when the environment's stacks exist; deploying any stack needs the platform owner's approval. Use a sandbox for dev and staging and live mode for prod, and repeat steps 2 and 3 in whichever you use.

1. **Find the site address** (replace `dev` with the environment):

   ```bash
   aws cloudformation list-exports --region us-east-1 \
     --query "Exports[?Name=='endofszn-dev-site-url'].Value" --output text
   ```

2. **Create two event destinations** in Stripe: **Workbench > Webhooks > Create an event destination**.

   | | Stores | Store accounts |
   |---|---|---|
   | Events from | Connected accounts | Your account |
   | Payload style | Snapshot | Thin |
   | API version | `2026-09-30.endive` | (none; thin events have no version) |
   | Events | `payment_intent.succeeded`, `payment_intent.processing`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.closed`, `account.updated` | `v2.core.account.updated`, `v2.core.account.closed`, `v2.core.account[requirements].updated`, `v2.core.account[configuration.merchant].updated`, `v2.core.account[configuration.merchant].capability_status_updated` |
   | Destination | Webhook endpoint | Webhook endpoint |
   | URL | `<site>/api/commerce/payments/stripe/connect-webhook` | `<site>/api/commerce/payments/stripe/events` |
   | Signing secret goes in | `STRIPE_CONNECT_WEBHOOK_SECRET` | `STRIPE_EVENTS_WEBHOOK_SECRET` |

   Copy each destination's **signing secret** (`whsec_…`) from its page. Stripe's v2 account events come from "Your account" even though they're about stores, which is why the two destinations differ.

3. **Fill in the site links** (Settings > Connect > Site links). Every component is on one page, so use `https://admin.<platform domain>/dashboard/payments` for the notification banner, account management, payments, payouts, balances and documents.

4. **Store the four values** in an `endofszn-<env>-stripe` secret. This asks for each value without showing it:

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
2. **Set up the platform in live mode.** Live mode and sandboxes don't share settings, so repeat step 2 in live mode, site links included (they're required before live account sessions).
3. **Create live keys, the two live event destinations and `endofszn-prod-stripe`** (step 6), then deploy.
4. **Test once with a real card** and refund it.

Not covered yet: Apple Pay, Google Pay and Link (each store's web address must be registered with Stripe), and a Content-Security-Policy on the checkout.

## Troubleshooting

| What you see | Likely cause |
|---|---|
| Settings > Payments says card payments aren't available | Commerce has no keys: check `.env.local` (or the AWS secret), then restart or redeploy |
| "Set up payments" fails with a message about Connect, the platform or losses | Connect isn't registered or the platform profile isn't finished in that sandbox or mode (step 2) |
| The status stays In review or Action needed after onboarding | Account events aren't arriving: is `yarn stripe:listen` running, and is the CLI on the right sandbox (`stripe whoami`)? Reloading Settings > Payments also asks Stripe |
| Commerce logs "The signature does not match" | The webhook secret doesn't match: locally run `stripe listen --print-secret` and update `.env.local`; on AWS copy the destination's signing secret again |
| A payment succeeded in Stripe but the order isn't paid | The shopper didn't return to the order page and the payment event didn't arrive. Check the stores destination's deliveries, or that `yarn stripe:listen` was running |
| Stripe's forms in Settings > Payments stay blank | Something blocks Stripe's scripts (`js.stripe.com`, `connect-js.stripe.com`), such as an ad blocker |

Known limitation: Stripe's emails link stores to Settings > Payments, which opens on the store currently selected. Someone with several stores must pick the store the email names.

## Where it is in the code

- `apps/commerce/src/plugins/payments/`: the Stripe client, stores' accounts, platform fees, the card payment handler, the webhook routes and the dashboard pages.
- `apps/web/src/features/checkout/`: the checkout's card form.
- `scripts/stripe-listen.sh` (`yarn stripe:listen`): local event forwarding.
- `infrastructure/cloudformation/commerce-service.yaml` and `scripts/infra/deploy.sh`: the `endofszn-<env>-stripe` secret on AWS.
- Decisions and rules: `.cursor/skills/endofszn-tenancy-stores/SKILL.md` (Payments).
