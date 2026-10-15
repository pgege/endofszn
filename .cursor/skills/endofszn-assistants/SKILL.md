---
name: endofszn-assistants
description: EndofSzn assistant architecture - on-behalf-of assistant sessions (Vendure sessions), GraphQL MCP tools over the Admin and Shop APIs, store-scoped approvals decided, remembered and enforced by commerce (kaboo's tool-requested approvals), multiple-choice questions, files attached in chats, the agent's context, tool labels, the activity log, the gateway and agent configs, and the Rovo-style dashboard panel. Use when working on the merchant or shopper assistant, agent YAML, the gateway, MCP, tools, approvals, approval policy, questions, attachments, the chat runtime or the assistant panel.
---

# Assistants

## Principles

- **Anything the person can do, the assistant can do,** but only in the stores they can access, with their current permissions, and on their behalf.
- **Every mutation needs the person's approval** — for that change, or for the rest of a chat for one kind of change in one store when they allow it — decided and enforced by commerce. An approval never reaches another store. The one exemption is the shopper's cart.
- **Questions are multiple choice** (Kaboo's `ask_user`), and a question or approval waits with no time limit, across sessions; a message sent instead skips it.
- **Every change goes in the activity log** with the actor, on whose behalf, and who approved.
- **The person's own session token never reaches the agent or the gateway.**

## Assistant sessions: on-behalf-of without IdP token exchange

Cognito has no token exchange and no actor claim, so commerce performs the exchange with Vendure's own sessions.

Implemented in the `assistant` plugin (`AssistantSessionService`), and used by the shopper runtime: the api forwards an assistant session, never the shopper's own.

- **Exchange:** `POST /internal/assistant-sessions`, with `x-internal-key` (`COMMERCE_INTERNAL_KEY`), called by the api only (`CommerceClient.assistantSession`). It takes the person's session token, the actor (`merchant-assistant` or `shopper-assistant`), the conversation, the default store (the selected store for merchants; the shopper's own store) and the agent runtime. Commerce checks the session again, the actor against its API, and the person's access to the store.
- **The session:**
  - A new Vendure session for that person, created with `SessionService.createNewAuthenticatedSession` and the API type of the actor, under the strategy name `endofszn-assistant`. An assistant session can't start another.
  - Valid 15 minutes, enforced by commerce: Vendure extends any session used past half its `sessionDuration`, so the `AssistantGuardPlugin` (Apollo, both APIs) and the shopper tools refuse an assistant session once its `AssistantSession.expiresAt` passes, and a scheduled task ends expired ones every 5 minutes.
  - One API: Vendure refuses shop sessions on the Admin API, and the tenancy interceptor refuses non-shopper sessions on the Shop API.
  - Recorded in an `AssistantSession`: session, actor, runtime, parent session, person, conversation, default store, expiry.
- **Reuse:** one session per conversation, parent session and store; a new one when less than 2 minutes remain. The api caches it too, so a conversation costs one exchange per 13 minutes.
- **Revocation:** Vendure's logout deletes all of the person's sessions, and a `LogoutEvent` subscriber also ends assistant sessions whose parent signed out. Team changes refresh them.
- **Vendure checks it like any session,** so it can never exceed the person's permissions.
- **Checks:** `nx run commerce:verify-assistant`.

## GraphQL MCP (the only assistant tools)

Endpoints are in commerce (`apps/commerce/src/plugins/assistant/mcp/`): `/api/agent/mcp/merchant` (Admin API) and `/api/agent/mcp/shopper` (Shop API). They're streamable HTTP with the MCP TypeScript SDK, stateless (a server per request, JSON responses), and sit behind the gateway key when `GATEWAY_API_KEY` is set. Listing tools and reading guides needs no session; calling a tool needs an assistant session for that API.

- **Fixed tools:** `search_schema`, `describe_types`, `validate`, `run_query` (refuses mutations), `run_mutation` (answers a change nobody approved with a `kaboo_approval` request and runs nothing; its optional `description`, one plain sentence, is shown on the approval card). Only the merchant tools take `store` (a store code); the shopper's store is fixed.
- **Annotations:** the read tools are `readOnlyHint: true`, `run_mutation` is `destructiveHint: true`. They describe the tools; commerce decides approvals for every mutation, whichever tool sends it.
- **Schema changes need no tool, agent or gateway change:** `AssistantSchemaService` reads each API's schema by introspecting commerce itself, once per process (so per deploy).
- **Running a call:** commerce checks the operation, then forwards it to its own `/admin-api` or `/shop-api` with the assistant session, the store's channel token and `x-endofszn-run-id`. Vendure applies auth, permissions, tenancy and transactions. A refusal that carries `extensions.code: APPROVAL_REQUIRED` becomes the `kaboo_approval` reply (in `structuredContent` and the text), which kaboo-workflows' `ToolApprovalHook` turns into the approval card.
- **Documentation:** the schema descriptions, plus guides (`guides.ts`, served as `endofszn://guides/merchant` and `endofszn://guides/shopper`) with example operations; the same text goes in each agent's cached prompt.
- **Guardrails** (`limits.ts`): depth 10, `take` up to 100 (literal or in variables), 64 KB responses (cut with a note), 10-second timeouts, one operation per document, no subscriptions, and a deny-list: deleting channels, roles, sellers and administrators, plus sign-in, sign-out, password and email changes. The Apollo guard also refuses deny-listed mutations made directly with an assistant session.
- **Checks:** `nx run commerce:verify-merchant-tools`.
- **Gateway:**
  - AWS: MCP server targets with `MetadataConfiguration.AllowedRequestHeaders: [x-assistant-session, x-endofszn-run-id]`. At most 10 headers, and `Authorization` can't be allow-listed. AgentCore Gateway relays the MCP tools' annotations.
  - Locally: lcgw MCP targets with `auth: { type: passthrough }`. lcgw is local only and isn't changed; its vendored wheel relays no annotations, and nothing needs them, since the agents have no gate.
  - lcgw keeps one upstream MCP connection per target and sends the first caller's `Authorization` on it for every later call, so a header can't carry the person locally. It relays each call's `_meta`, so the agents also stamp the assistant session there (`endofszn/assistantSession`, kaboo's `MCPCallMetaHook` with `apps/agent/mcp_meta.py`).
  - Commerce reads the session in this order: `x-assistant-session` with `x-gateway-key` required when `GATEWAY_API_KEY` is set (AWS); otherwise the call's `_meta`, then `Authorization` (direct callers such as the checks). `verify-tools` checks that two people calling through the gateway each act as themselves.

## Approvals

Kaboo's rule for tools that enforce their own approvals applies: **whoever enforces also decides and remembers.** `run_mutation` does a different thing on every call, and only commerce knows the store, the kind of change and the items, so commerce decides, asks through the agent, remembers and enforces. The agent only pauses; kaboo-react shows the options.

- **What an approval covers (its subject):** the store the call runs in, the kind of change and, for item-level kinds, the items its ID-typed arguments name: `store:summit/catalog`, `store:summit/orders/1001`. Labels name the store and items. A call spanning several kinds or items can only be approved once. Never across stores.
- **The approval policy** (`apps/commerce/src/plugins/assistant/approval-policy.ts`) is the only place this is configured: kinds of change by mutation name, each with a label, `per: store | item` and the scopes it may be remembered for. Unlisted mutations ask every time; the `cart` kind on the Shop API never asks.
- **One service** (`AssistantApprovalService`: `subjectOf`, `check`, `decide`, `liveApprovals`, `revoke`) used by the Apollo plugin, the decision route and the Admin API.
- **Items:** for `per: item` kinds (orders), the call's ID-typed arguments (read with the live schema) are resolved to orders: `orderId`, an order mutation's `id`, `paymentId` and a payment mutation's `id` (through the payment), `orderLineId` (through the line). One order gives `store:<code>/orders/<id>` labelled with the order code; several orders can only be approved once.
- **Enforcing:** the `AssistantGuardPlugin` (Apollo), on both APIs, for every mutation made with an assistant session. A call is covered by an unused single-use approval for the exact call (hash of the store, the printed document and the variables; consumed atomically) or a live approval for the person, conversation and subject. Otherwise commerce stores a pending `AssistantApproval` and refuses with `extensions.code: APPROVAL_REQUIRED` and the request, which `run_mutation` returns as `{kaboo_approval: {request, subject, scopes, message}}`, a normal result. Allowed calls are noted on the request (`endofsznAssistant`: assistant session, actor, person, conversation, approval, run ID) for the activity log.
- **Records** are keyed by conversation and person, not by the 15-minute assistant session, so an answer days later still applies.
- **Request IDs** follow kaboo's service checklist: random (128 bits), bound to the person, conversation, store and call; decided only through `POST /internal/approvals/:request/decision` with the internal key; honoured once, only for commerce's own pending request from the same person and conversation, only with an offered scope; an edited call keeps its subject; Vendure's permissions still apply at execution; IDs and labels only.
- **Deciding:** the api's kaboo-runtime `approvals.onDecision` (`CommerceClient.decideApproval`) forwards decisions that carry a `request` from `merchant___*` / `shopper___*` tools, naming the thread's owner (`admin:<administratorId>` or `<store>:<customerId>`), before the run continues. Once → single-use approval for the (possibly edited) call; this chat → 12-hour approval for that subject in that conversation, revocable (`assistantApprovals(conversation)`, `revokeAssistantApproval(id)` on the Admin API); denied, skipped or expired → closed, with the reason. An `AssistantApprovalEvent` follows each decision and revocation. If commerce can't be reached, the run errors and the request stays pending.
- **Checks:** `nx run commerce:verify-approvals`.
- **Options on the card:** Approve, "Allow for this chat" when the kind allows it (with "Applies to …"), Deny with a reason the agent reads, Approve all. No "Always allow" yet; the policy can enable it per kind.
- **Cards:** kaboo's approval card with a custom summary renderer that reuses `ApprovalActions`: a plain-language summary, IDs resolved to names, before and after values, the exact GraphQL under "Show details", and the store's name. Questions use kaboo's built-in multiple-choice card in EndofSzn's theme tokens, drawn at the `ask_user` call: the live form while it waits, then the answer, or "Skipped". kaboo-react 0.11.0 drew a waiting question nowhere for an agent whose tools render in the chat (the chat-level slot defers to the tool call, and `KabooAskUser` drew only answers), so every question was skipped by the next message; 0.11.1 fixes it.
- **Agent config:** both agents `interrupt: { tool_approvals: true, ask_user: true }`; no `interrupt.tools` gate and no `ttl_seconds`. Gate only a future write tool outside commerce.
- **Panel:** the minimized pill's badge counts waiting questions and approvals; an "Allowed in this chat: catalog changes in Summit Outfitters · Stop" chip per live approval (`assistantApprovals(conversation)`, `revokeAssistantApproval`).

## Running pieces

- **Shopper agent:** `apps/agent/config.yaml` (kaboo-workflows on Bedrock, `serve.py --config`, AG-UI). It uses the shopper MCP only (`shopper___*`), with `interrupt: { tool_approvals: true, ask_user: true }` and `x-assistant-session: forwarded_props.assistantSession`.
- **Merchant agent:** `apps/agent/merchant.yaml`, the same image with `AGENT_CONFIG=merchant.yaml` (`--config` locally, port 8102). The merchant MCP only (`merchant___*`), the same interrupt block, the merchant guide in its prompt. Its context names the store, the person and their page (see the panel), so it works in that store without asking, looks things up before asking, lists stores before working across them, and asks every question with `ask_user` and options, never in its reply. It creates stores (`createStore`, an unlisted mutation, so it asks every time) and copies products into another of the person's stores: one `assignAssetsToChannel` call shares the pictures, then `createProduct` and `createProductVariants` run there (checked 2026-10-15 with a two-store owner). The guide lists both, and the prompt says to search the schema before saying something can't be done, after the agent told a person it couldn't create stores because nothing had told it how.
- **Tool labels:** `tool_labels` on each MCP client (`Looking up store data`, `Making a change`, ...) and on the merchant agent for `fetch_attachment` and `list_references`. kaboo-workflows labels tools by exact name, then by the longest prefix, and adds `Delegating work to agent: <Name>` for each agent's name, so without exact labels every `merchant___*` call read "Delegating work to agent: Merchant".
- **On AWS:** two AgentCore runtimes (`agentcore.yaml`: `Runtime` and `MerchantRuntime`, `ASSISTANT_GUIDE_URL` on the site URL) and two MCP server gateway targets (`agent-gateway.yaml`: `shopper` and `merchant` on `<site>/api/agent/mcp/*`, the API-key credential provider for `x-gateway-key`, `AllowedRequestHeaders: [x-assistant-session, x-endofszn-run-id]`). The api may invoke both runtimes. Check on the first deploy that AgentCore accepts the API-key credential provider on MCP server targets; the template schema allows it.
- **Guides in the prompt:** commerce serves each guide at `GET /api/agent/guides/<audience>`; `serve.py` loads it from `ASSISTANT_GUIDE_URL` at startup into `ASSISTANT_GUIDE`, which the YAML prompt includes (`${ASSISTANT_GUIDE:-}`). One source, `guides.ts`.
- **Gateway:** `apps/gateway/config.yaml` (lcgw, `stateless: true`): MCP targets `shopper` and `merchant` with `auth: { type: passthrough }`. lcgw lists an MCP target's tools when it starts, so its serve target waits for commerce's health check (compose: `service_healthy`).
- **api chat runtimes:** `apps/api/src/chat/chat-runtime.service.ts`, one CopilotKit runtime and kaboo runner per audience on one thread store:
  - `/api/copilotkit` (shopper): the shop session cookie or bearer, checked with commerce's `/api/commerce/session`; threads `<store>:<customerId>:<id>`.
  - `/api/copilotkit-merchant` (merchant): the admin session cookie or bearer plus `vendure-token` (the selected store), checked with commerce's `/api/commerce/admin-session`; threads `admin:<administratorId>:<id>`; agent `MERCHANT_AGENT_URL` or `MERCHANT_AGENT_RUNTIME_ARN`.
  - Both: owner checks on every thread route, owner-filtered `threads/list`, no clear-all, SSE heartbeat, the assistant session in forwarded props (`assistantSession`, and the run token), decisions forwarded to commerce.
  - Daily limits per owner, counted atomically in the api's Postgres (`app."AssistantUsage"`, one row per owner and UTC day): `ASSISTANT_DAILY_LIMIT_MERCHANT` (200) and `ASSISTANT_DAILY_LIMIT_SHOPPER` (50). Only runs with a new message count; resuming after an answer doesn't. Over the limit, a 429 with a plain message.
- **Storefront tool cards:** `apps/web/src/features/chat/components/tool-cards.tsx` renders `shopper___run_query` / `run_mutation` results by the document's root field (search, product, the cart).
- **Live cart updates:** `LiveEventsPlugin` (Redis, SSE), with a 35-second watchdog in the web hook.
- **Speed:** a shopper question with one tool call answers in about 3.3 seconds (2.8 with the retired REST tools: the model now writes a GraphQL document); `run_query` itself is 30 to 40 ms (`yarn bench`).

## Dashboard panel

The assistant plugin's dashboard extension (`apps/commerce/src/plugins/assistant/dashboard/`): an app-level custom provider (`assistant-provider.tsx`) holds the layout and renders the panel; a toolbar item (`assistant-button.tsx`, before the alerts bell) toggles it and, since app providers sit outside the router, tells the provider the current route and gives it `navigate`. The chat itself (`assistant-chat.tsx`) loads the first time the panel opens.

- **Modes:**
  - Floating: drag by the header, resize from any edge, kept on screen; dropping on the left or right edge docks, on the top edge goes full page (a preview shows where).
  - Docked left or right: the page reflows through the patch's spacers (`--endofszn-dock-left` / `--endofszn-dock-right` on the root element); the inner edge resizes from 320 px to half the window, by pointer or with the arrow keys on its separator.
  - Full page: covers the content area (`[data-slot=sidebar-inset]`) while the navigation stays; a dialog that traps focus; Esc, the exit button or choosing a page returns to the previous mode.
  - Minimized: a pill showing "Working…" or "Reply ready", with a badge counting waiting questions and approvals (kaboo's `useInterruptBridge`), a pulse, and a toast when something new waits.
  - Below 768 px it opens full screen.
- **One mount:** one react-rnd frame (10.5.3, pinned, `nodeRef`-based so React 19 works) serves every mode, so streams, drafts and approvals survive mode changes and navigation. A closed panel is hidden with `visibility`, never `display: none`: react-rnd measures its offset from the DOM, and a hidden frame doubles every position.
- **Layout:** the settings store field `endofszn.assistantLayout` (user scope, registered by the assistant plugin, 2 KB at most) via `setSettingsStoreValue`, saved 600 ms after a change; never in localStorage.
- **Store:** the selected store's channel token goes to `/api/copilotkit-merchant` as `vendure-token`; on "All stores" the button asks the person to pick a store.
- **History:** `threads?agentId=merchant` on the merchant runtime (owner-filtered); the newest conversation opens by default, an "Earlier conversations" menu switches, and "New conversation" starts one. Nothing in browser storage.
- **Context:** always sent with CopilotKit's `useAgentContext` (ag-ui-strands adds it to each model call without storing it in the conversation): the store (name, code, currency), the person (first name, owner or staff from `ManageStore`) and the page (its path, plus the item on product, variant, order and customer pages). Those pages also show a removable chip ("Variant: Washed Logo Tee M Faded Navy"); removing it leaves the page out.
- **Chips:** "Allowed in this chat: catalog changes in Northside Streetwear · Stop" per live approval (`assistantApprovals(conversation)`, refreshed after each run and decision; Stop calls `revokeAssistantApproval`).
- **Approval card** (`approval-card.tsx`, kaboo's `interruptRenderers.approval`, scopes `once` and `thread`): the mutation's root fields in words, the `description` the agent passes to `run_mutation` labelled as the assistant's, the store's name, the items by name with current and new values (read with the person's own session, in the selected store), the exact GraphQL under "Show details", and kaboo's `ApprovalActions`.
- **Tool steps** (`tool-cards.tsx`): every tool call shows as kaboo's `ToolRow` (status, label, the call in a few words, the result when opened). `run_query` and `run_mutation` are registered with `useRenderTool`, which replaces kaboo's row, so their card draws the row itself (from `useActivity`, falling back to the render props), then products, variants, orders, customers or the change's outcome with links into the dashboard, then the waiting approval (`useInterruptFor` with `useInterruptRenderer`; without that the approval card never appears). A denied change shows "cancelled" and no outcome.
- **Files** (`CopilotChat attachments`): pictures (PNG, JPEG, GIF, WebP, up to 3.75 MB) and PDF, CSV, text, Markdown, Word and Excel files (up to 4.5 MB), the model's limits on Bedrock; 30 an hour per person.
  - `onUpload` sends `uploadAssistantFile(conversation, file)` with the dashboard's `api.uploadWithProgress` (multipart) and returns the file's URL with `kaboo_id` set to the file's ID, so the ID the agent reads is commerce's.
  - Commerce keeps an `AssistantFile` (chat, store, person, name, type, size) and the bytes in Vendure's asset storage (S3 on AWS) under `assistant-files/<random uuid>`, a key never handed out; nothing reaches the media library. `GET /api/commerce/assistant-files/:id` serves them to the person (admin cookie, mounted for the route) and to that chat's assistant session (bearer); the person and their access to the file's store, and for an assistant the chat, must match; `nosniff`, inline only for pictures and PDFs. Types are checked by extension and, for pictures, PDFs and Office files, by their first bytes.
  - The agent (`attachments:` in `merchant.yaml`: `reference`, the fetch tool, `base_url` commerce, `authorization: forwarded_props:assistantSession`) sees a file on the turn it's attached; the panel puts the chat's earlier files in `state.kaboo_references` (`kind: attachment`, `meta.url`), so they stay in the manifest and `fetch_attachment(id)` opens them on any turn. kaboo-runtime records those state references on each new user message, so earlier files show as "@" chips on later messages.
  - `saveAssistantFileAsAsset(id)` copies a picture or PDF into the store's media library with `AssetService.create` (so `AssetEvent` lands in the activity log); it's in the policy's catalog kind, so it asks for approval and "Allow for this chat" covers the `updateProduct` that attaches it.
  - kaboo-workflows 0.28.0 replaces ag-ui-strands' URL fetch with a one-argument function, but ag-ui-strands 1.0.1 passes the policy and budget too, so every message with a URL attachment failed; `serve.py` rebinds `_fetch_url_bytes` to kaboo's fetcher with the new signature after building the app. Remove it once kaboo-workflows fixes its shim.
- **Also:** Mod+J; labelled regions; new replies announced in a live region; reduced motion respected.
- **Verified in the browser (2026-10-15):** every mode and the snapping, reflow and keyboard resizing, the pill and Mod+J, the layout surviving reloads, a waiting approval surviving a reload, Approve for this chat then a second change without asking, Stop, the page chip used by the agent ("this variant"), the live page update and the toast, the small screen, and no credential in browser storage. Later the same day, with kaboo-react 0.11.1 built locally: the store, page and role answered without a lookup; a multiple-choice question answered in its card and the run continuing to the approval; a denial with a reason; labelled tool rows; two attached pictures described correctly, one of them from an earlier turn; that picture saved to the media library and made a product's featured image under "Allow for this chat", with both changes in the activity log; and "this product" on a product page.

## Rejected alternatives

- **REST tool endpoints per capability:** duplication and a second auth path.
- **An operation catalog with generated OpenAPI:** upkeep for every capability.
- **Commerce-signed JWT on-behalf-of tokens with KMS and JWKS:** an extra token format, keys and a guard, for no benefit while Vendure is the only verifier.
- **Vendure API keys:** native actor and owner, but fixed roles that would need re-syncing, and they don't expire.
- **Passing the person's session to the agent:** no actor, and a long-lived token in the agent infrastructure.
- **Thread IDs in localStorage:** history would be lost across devices.

## Decision log

| Date | Decision | Status |
|---|---|---|
| 2026-10-13 | Shopper assistant through gateway OpenAPI tools with the shopper session | Superseded 2026-10-14 (below) |
| 2026-10-14 | Shopper assistant on the shopper GraphQL MCP with an assistant session; guides loaded into the prompt from commerce | Implemented |
| 2026-10-13 | Assistant sessions as the on-behalf-of credential | Implemented 2026-10-14; the 15 minutes are enforced by commerce, because Vendure extends sessions in use |
| 2026-10-13 | GraphQL MCP as the only assistant tools; approvals enforced in Vendure | MCP implemented 2026-10-14; approvals planned |
| 2026-10-13 | Rovo-style panel; layout in the settings store | Implemented 2026-10-15 |
| 2026-10-13 | Approvals on Kaboo's pattern: options once / chat / deny with reason / approve all; onDecision registers before the run; Vendure-backed GrantStore; single-use by session + hash or a 12-hour chat approval; no approval header | Superseded 2026-10-14 (below) |
| 2026-10-13 | Questions multiple choice only; no deadline on questions or changes; a message sent while something waits skips it | Implemented (kaboo-workflows 0.28, kaboo-runtime 0.7, kaboo-react 0.11) |
| 2026-10-13 | Shopper cart changes through their own `update_cart` tool; MCP tools annotated; agent gates everything not read-only | Superseded 2026-10-14 (annotations kept) |
| 2026-10-14 | Store-scoped approvals: subject = store + kind (+ item); commerce's approval policy decides, `run_mutation` asks with `kaboo_approval`, commerce remembers and enforces; `onDecision` forwards decisions; records keyed by conversation and person; request IDs per kaboo's service checklist; cart kind never asks | Implemented (enforcement 2026-10-14, the approval card 2026-10-15) |
| 2026-10-14 | No policy engine (OPA, Cedar) yet: the policy is a short table behind `AssistantApprovalService`, so an engine could replace it later without touching callers; keep anything adopted running inside commerce, not tied to a cloud | Decided |
| 2026-10-14 | The local gateway (lcgw) stays as it is: the assistant session reaches commerce in `Authorization` locally and in `x-assistant-session` on AWS, read like the shopper session; only AgentCore relays annotations | Superseded 2026-10-14 (below) |
| 2026-10-14 | Locally the assistant session reaches commerce in each call's `_meta`, because lcgw's persistent MCP connection reuses the first caller's headers; on AWS in `x-assistant-session`; lcgw unchanged | Implemented |
| 2026-10-14 | One chat runtime per audience in the api, with daily usage limits in its Postgres | Implemented |
| 2026-10-15 | The merchant agent always gets the store, the person and the page as context, and looks things up before asking | Implemented |
| 2026-10-15 | Every tool call shows as a labelled step (kaboo's `ToolRow` with exact `tool_labels`), our result cards under it | Implemented |
| 2026-10-15 | Questions drawn at the `ask_user` call, fixed in kaboo-react 0.11.1 | Implemented (kaboo-react 0.11.1 in commerce and web) |
| 2026-10-15 | Files in the merchant chat: kept in commerce with the chat (not the media library), read by the agent with its assistant session, copied into the store only on request and with approval; kaboo's attachment reference with commerce's file ID | Implemented (storefront chat not yet) |

## Superseded

- **Page context only on entity pages, and no store or person** (2026-10-15). Replaced the same day because the agent didn't know which store was selected: it listed the person's stores and asked "Which store would you like to set up?", and asked for things it could look up. The context is now always sent.
- **Our `run_query` / `run_mutation` cards instead of kaboo's tool row** (2026-10-15). Replaced the same day because the cards drew nothing for queries they didn't recognise, so most tool calls were invisible; the row is drawn first and the card under it.

- **The assistant session in `Authorization` locally, through lcgw's passthrough** (2026-10-14). Replaced the same day because lcgw's MCP targets hold one upstream connection and send the first caller's headers on it for every later call: a second shopper's calls ran as the first. Each call's `_meta` carries the session instead, and lcgw relays it per call.

- **Hand-written shopper tools** (`agent-tools` plugin: `search_products`, `get_product`, `get_cart`, `add_to_cart`, ... behind `ShopperSessionGuard`, described by a generated OpenAPI spec) (2026-10-13). Replaced (2026-10-14) by the shopper GraphQL MCP: every Shop API operation is available without writing a tool, and the shopper's own session no longer reaches the agent.

- **Single-use approvals only, with the ID in `x-endofszn-approval`** (2026-10-13). Replaced because one header per run cannot carry several approvals (Approve all), a single-use approval cannot express "allow for this chat", and the session plus the document hash already identify the call.
- **`interrupt.tools: [merchant___run_mutation]`** (2026-10-13). Replaced by `merchant___*` with `skip_read_only`, so a write tool added later waits for approval by default.
- **Shopper cart mutations through `run_mutation`, exempted by a list in Vendure** (2026-10-13). Replaced by the `update_cart` tool: the agent's gate sees risk by tool name, so cart changes need their own tool to run without a prompt. The list itself stays in commerce, shared by the tool and the Apollo plugin.
- **"Allow changes for this chat" covering the whole conversation, and single-use approvals keyed by the assistant session with a hash of the document and variables** (2026-10-13). Replaced (2026-10-14) because a chat can name any of the person's stores, so one approval reached every store the chat touched; the hash left out the store; and a session-keyed approval can't outlive the 15-minute assistant session when the person answers days later.
- **A Vendure-backed kaboo `GrantStore` with `kaboo_grants` for the assistants** (2026-10-13). Replaced (2026-10-14) because commerce enforces approvals, so it should decide and remember them; the agent can't work out the store, kind and items of a generic GraphQL call without a second copy of the policy.
- **The agent gate `interrupt: { tools: ["merchant___*"], skip_read_only: true, remember: thread }`** (2026-10-13). Replaced (2026-10-14) by `interrupt.tool_approvals`: commerce decides for every mutation, and a gate as well would ask twice.
- **The `update_cart` tool** (2026-10-13). Replaced (2026-10-14) by the policy's `cart` kind, which never asks; the separate tool existed only because the agent's gate judged risk by tool name.
- **Locally, lcgw MCP-passthrough relaying the MCP tools' annotations, from a vendored wheel said to include it** (2026-10-14). Replaced (2026-10-14) because the vendored wheel relays neither annotations nor `x-assistant-session`, and lcgw is local only, so it isn't changed: the session travels in `Authorization` locally, as the shopper's does, and only AgentCore relays annotations.
