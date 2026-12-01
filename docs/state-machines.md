# MiniTiendAI state machines

Single map of every lifecycle/state machine in the app — for developers, and for AI agents working on this repo. Canonical declarations live in code; this file is **generated** (`npm run docs:state-machines`) and pinned by `tests/state-machines-contract.test.js`. Never hand-edit the tables below.

## Rules of the road

1. A status vocabulary, transition table, or status set used by more than one file is declared **once** in `js/state-machines.js` (or its own module: `js/store-lifecycle.js`, `js/store-publication.js`) and imported everywhere else — client pages load the script tag; the API imports `api/lib/state-machines.js`.
2. Readers derive (labels, filters, badges, button visibility). Writers guard (reject transitions not in the table, fail closed).
3. Never invent a status string at a call site. If a state is missing, add it to the declaration and regenerate this doc.

## Order fulfillment — `orders.status`

| state | allowed transitions | terminal | i18n key |
| --- | --- | --- | --- |
| pending | (creation) | no | orders-status-pending |
| processing | ["completed","cancelled"] | no | orders-status-processing |
| completed | [] | yes | orders-status-completed |
| delivered | [] | yes | orders-status-delivered |
| cancelled | ["pending"] | no | orders-status-cancelled |

Label fallbacks: es/en/pt in `js/state-machines.js` (`ORDER_STATUS_FALLBACK_LABELS`). `delivered` is terminal with no dashboard-offered inbound edge (manual creation only) — but it is a real state and MUST stay in every label map, filter, CSV export, and admin table.

## Payment status — `paymentLedger.status` (mirrored to `orders.paymentStatus`)

| state | buyer "processed" copy | buyer may reset attempt / new order | merchant refund form |
| --- | --- | --- | --- |
| creating | no | no | no |
| creation_retry | no | no | no |
| pending | no | no | no |
| paid | yes | yes | yes |
| partially_refunded | yes | yes | yes |
| refund_pending | yes | yes | no |
| refunded | yes | yes | no |
| disputed | yes | yes | no |
| failed | no | yes | no |
| expired | no | yes | no |

`unverified` (orders mirror only) means **manual verification required** — never render it as "not reported". `succeeded` is a refund-response word, never a ledger status.

## Store lifecycle — `stores.lifecycleStatus`

States: active | archived | deleting (declared in `js/store-lifecycle.js`; unknown values fail closed to archived). `deleted` exists only as an API response string; deletion cleanup tombstones live in `_store_deletions`.

## Store publication — `stores.publicationStatus`

States: draft | published (declared in `js/store-publication.js`). `deployed`/`published` booleans are legacy mirrors — writers must use `createPublicationUpdate` (mirrors all three); readers must resolve via `getStorePublicationStatus`, never read a single field.

## StoreCraft wizard steps

Domain 1..4; completion is step 4 + `type: 'generation_complete'` (no phantom step 5).

## Remaining (still implicit) machines — inventory

Mapped by the 2026-11 state-machine audit. Until a machine gets its own declaration, this table is the map: where the state lives, who writes it.

| machine | state carrier | writers |
| --- | --- | --- |
| Order archive/restore/delete | orders.orderLifecycleStatus + hard delete | api/orders/lifecycle.js, api/lib/order-inventory.js |
| Payment ledger shadow states | paymentLedger.inventoryState/couponState + review flags + pendingRefund | api/lib/payment-state.js (webhook + cron) |
| Payment connection | paymentConnections.status (ready|requirements_due|onboarding|disconnected) + enabled/mode | api/payments/callback.js, api/lib/payment-providers.js |
| Storefront checkout steps | DOM modal chain + checkout-action-status dataset | js/cart-checkout.js, js/cart.js |
| Hosted-payment attempt recovery | localStorage ministore:payment-attempt / order-key / last-order | js/cart.js, js/store-payment-resume.js, js/store-tracking.js |
| Notification exactly-once | orders.notificationsSentAt + notification_failures + _notifications.status | api/lib/order-notifications.js, api/notify.js |
| AI fact-review gate | stores.aiReview.factsConfirmed + products.priceStatus | api/stores/review.js, api/stores/create.js, js/ai-assistant.js |
| Custom domain | custom_domains.status (11 states) + stores.customDomainStatus mirror | api/lib/custom-domain-service.js |
| Duplicate active-name uniqueness | normalized name key among owner active stores | api/stores/create.js, api/stores/rename.js (client fallback check in js/dashboard.js) |
| QA firebreak | .test email domain × project identity | js/qa-firebreak.js (shared), api/lib/qa-firebreak.js, api/lib/auth-middleware.js |
| Studio creation-modal steps | data-studio-step DOM + draft.step 1..4 | js/dashboard-business.js, js/store-studio.js |
| StoreCraft wizard conversation | wizardState (client) + step payloads (server) | js/ai-wizard-ui.js, api/ai-wizard.js |
| AI generation pipeline | client flags (isGenerating/stageReached/reviewMode) + stateless endpoints | js/ai-assistant.js, api/generate-store.js, api/lib/ai-providers.js (cascade + circuit breaker) |
| postAuthIntent continuation | sessionStorage.postAuthIntent (10-min TTL) | js/growth.js, js/landing-runtime.js, js/app-routing.js, js/dashboard.js |
| Durable creation draft + preview | localStorage creation-draft:v2 + sessionStorage ai-store-preview:v1 | js/store-studio.js, js/ai-assistant.js, js/store.js |
| Auth session-ticket handoff | auth_tickets docs (mint/redeem/expired) + ?st URL + signout relay flags | api/auth/ticket.js, api/auth/redeem.js, js/app-routing.js |
| Push opt-in | localStorage flags + Notification.permission + fcmTokens docs | js/push-notifications.js, api/lib/push.js |
| Analytics consent | localStorage minitiendai_cookies_accepted + region defaults | js/gtag-init.js, js/auth.js |
| Service-worker update | SW registration states + cache eras + __swUpdateAccepted | sw.js, js/sw-register.js, js/dashboard-feature-loader.js (mtrecovery) |
| Storefront assistant turn | localStorage chat history + sending lock + SSE transport states | js/store-chatbot.js, api/chatbot.js |
| Async UI reads | skeleton/empty/error per section + operationState on modals | js/dashboard.js, js/dashboard-realtime.js, js/error-handler.js |
| Image upload | pendingUploadedImageUrl dataset + immutable Storage paths | js/dashboard-products.js, js/dashboard.js |
| Dashboard overview stage | derived: lifecycle × publication × catalog size | js/dashboard.js (deriveStoreStage) |
| Admin cleanup | dry-run/apply modes + archivedReason/cleanupBatch audit fields | scripts/admin_cleanup_stores.js, scripts/lib/store-cleanup.mjs |

## Machine-readable manifest

See `state-machines.json` next to this file (same content as above, structured).
