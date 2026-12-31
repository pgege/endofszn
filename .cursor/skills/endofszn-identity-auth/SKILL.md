---
name: endofszn-identity-auth
description: EndofSzn identity and sign-in decisions - Cognito over OIDC only, the accounts host and one-time hand-off, provider swaps by env, Vendure sessions, platform admins and the local test issuer. Use when working on sign-in, sign-out, sessions, Cognito, OIDC, identity.yaml, the accounts hub, the dashboard sign-in extension or auth security.
---

# Identity and sign-in

## Decisions (implemented, Increment 1)

- **Identity versus authorization.** The identity provider says who someone is. Vendure keeps sessions and decides what they can do.
  - Native password login is off on both APIs; Vendure returns `NativeAuthStrategyError`.
  - Two audiences, each with its own Cognito pool and env vars: merchants (Admin API) and shoppers (Shop API).
- **Strategies** live in `apps/commerce/src/plugins/tenancy/`:
  - `OidcAdminAuthenticationStrategy`: external ID `<issuer>#<sub>`. Relinks by verified email. The `platform-admins` group maps to SuperAdmin, re-checked at every sign-in. Anyone else signs in with the base merchant role (`merchant`: `Authenticated` on the default channel only), created at their first sign-in if they have no administrator yet, so a person with no store can create one with `createStore`.
  - `OidcShopAuthenticationStrategy`: per-store users with external ID `<store>:<issuer>#<sub>` and identifier `<store>:<email>`. A customer is created on the first sign-in at each store.
  - Shopper accounts are optional (2026-10-17): guests check out on a guest record with no login, and signing up never takes over a guest record (skill `endofszn-tenancy-stores`).
- **Verifier** (`libs/service-kit/src/oidc.ts`):
  - Issuer matched exactly (never trim slashes; Auth0 issuers end with `/`).
  - JWKS cached; audience checked; `email_verified` required; `token_use` checked when present.
  - Additional trusted issuers come from env.
- **Accounts host.** Cognito accepts only exact callback URLs, so one host runs every sign-in: `localhost:4210` locally, `accounts.<domain>` on AWS. Non-prod pools accept the local callbacks only once the identity stack has been deployed with them; until it is, sign in locally with the test issuer.
  - **Hand-off code:** 32 random bytes. Only its hash is stored, in the api's Postgres (`app."AuthHandoff"`). It lasts 60 seconds, works once, is bound to the target origin, and is swept on expiry.
  - **Return URL:** must be a known store domain (shoppers) or the admin origin (merchants).
  - Tokens never appear in URLs.
- **Provider swap** by env, then a restart:
  - Variables: `OIDC_<MERCHANT|SHOPPER>_ISSUER|CLIENT_ID|SCOPES|LOGOUT_URL|ADDITIONAL_ISSUERS`, `OIDC_MERCHANT_GROUPS_CLAIM`, `OIDC_PLATFORM_ADMIN_GROUP`.
  - On AWS they come from the `endofszn-<env>-oidc` secret (`identity.yaml`).
  - Proven with Keycloak (`idp-drill` compose profile, `infrastructure/keycloak/endofszn-realm.json`).
  - **Logout URL:** set `LOGOUT_URL` to the provider's end-session endpoint instead of leaving it empty. Nx refills empty env vars from `.env`, and ECS maps each secret key. The hub sends both `logout_uri` (Cognito) and `post_logout_redirect_uri` (standard).
- **Tokens:** Cognito ID tokens last 5 minutes and are discarded after the hand-off. We never store provider tokens.
- **Dashboard sign-in:**
  - A Yarn patch of `@vendure/dashboard` redirects `/login` to `/signin` and removes the profile password field.
  - The extension routes `/signin` and `/auth/complete` complete sign-in with a full reload. Someone with no store and no platform access goes to `/stores/new` ("Name your store").
  - A custom provider sends a logout through the hub's sign-out.
- **Password-era sessions** were ended by a migration. Logging out of a session whose strategy is no longer configured throws `unrecognized-authentication-strategy`.
- **Test issuer** for automated checks (`scripts/test-issuer.mjs`, port 8092, `/mint`, `signInWithTestIssuer`). It's trusted only locally, through `OIDC_*_ADDITIONAL_ISSUERS`, and never in production.

## Cognito limits and what we do about them

| Limit | Consequence |
|---|---|
| No token exchange (RFC 8693) and no actor claim | Assistants use Vendure assistant sessions (skill `endofszn-assistants`) |
| Exact callback URLs only, at most 100 per app client | One accounts host plus one-time hand-off codes |
| Email OTP needs the pool's SES `EmailConfiguration` (AWS documents it as required even with a custom sender) | The pools keep the verified SES identity configured, but every code goes through the custom email sender (`apps/auth-email`) to the messaging service and Mailgun (2026-12-30, skill `endofszn-messaging`); nothing is sent through SES, so SES production access isn't needed. Check on AWS whether the configuration can then go |
| `/logout` needs `client_id` and `logout_uri` | The hub sends both styles of sign-out parameter |
| At most 20 managed-login branding styles per pool | Per-store branding goes on our accounts page, not Cognito's |

## Increment 2

- Done: cookie-only browser sessions (the dashboard patch no longer stores `vendure-auth-token`); cookies `HttpOnly`, `SameSite=Lax`, `Secure` on AWS, 30 days (`sessionDuration` and the cookie's `maxAge`); `oidc-client-ts` sign-in state in sessionStorage; invitations accepted at sign-in.
- Authenticator-app MFA for merchants: the merchant pool has `MerchantMfa` (`OPTIONAL`, `SOFTWARE_TOKEN_MFA`) in `identity.yaml`, not yet deployed. Merchants who set up an app get asked for its code at sign-in. Required MFA isn't possible while email codes are a first factor.
- Still to build: setting up the app. Managed login doesn't offer it when MFA is optional, so it needs a page on the accounts host that signs in with the `aws.cognito.signin.user.admin` scope and calls `AssociateSoftwareToken`, `VerifySoftwareToken` and `SetUserMFAPreference` with the access token held in memory. It's Cognito-specific, so it shows only when the merchant issuer is Cognito.

## Rejected alternatives

- **Vendure password login:** we want one identity provider handling Google, passwords and email codes.
- **Per-store Cognito callbacks:** exact-match callbacks, a 100-URL limit, and no custom domains.
- **Keeping IdP tokens after sign-in:** a larger attack surface, and it ties us to the provider.
- **Silent user tokens from a Cognito custom-auth Lambda:** that's impersonation.
- **Commerce-signed JWT on-behalf-of tokens with KMS:** a second token format, keys and a guard. Superseded by Vendure assistant sessions.

## Decision log

| Date | Decision | Status |
|---|---|---|
| 2026-10-13 | Cognito-only sign-in over OIDC for both audiences | Implemented |
| 2026-10-13 | Accounts host and one-time hand-off | Implemented |
| 2026-10-13 | Exact issuer matching; both logout parameter styles | Implemented |
| 2026-10-13 | Cookie-only browser sessions, 30-day lifetime | Planned, Increment 2 |
| 2026-10-14 | The base merchant role at sign-in; first and later stores through the Admin API's `createStore` | Implemented |

## Superseded

- **`NO_STORE_YET` and provisioning outside Vendure** (Increment 1). Signing in without an administrator returned `NO_STORE_YET`, and the dashboard created the first store through the api's `POST /api/merchants` and commerce's `/internal/merchants`. Replaced (2026-10-14) by the base merchant role at sign-in and `createStore`, so stores are created through Vendure's own API, sessions and permissions, like every other change.
