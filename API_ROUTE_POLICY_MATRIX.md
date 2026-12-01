# API Security & Policy Matrix

Full inventory of `api/` route files (52, lib helpers excluded), regenerated from the code on 2026-10-30. Trust levels: `public` (no auth), `auth-optional` (works anon, richer when signed in), `auth-required` (Firebase ID token via `verifyAuth`, revocation-checked). "Admin guard" means the route is admin-**only** (`user.admin === true` custom claim); where an admin flag merely widens limits or DTOs it is noted as such. All CORS answers refer to the strict static allowlist + same-origin check in `api/lib/auth-middleware.js`; CSRF = `X-Requested-With` required on mutations.

| Route | Trust level | CORS | CSRF | Rate limit | Methods | Admin guard | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| /api/account/export | auth-required | yes | no | 3 / 1h | GET | no | Full account data export |
| /api/admin/stats | auth-required | yes | no | 30 / 60s | GET | **yes** | Platform stats; `user.admin !== true` rejected |
| /api/ai-marketing | auth-required | yes | yes | 15 / 60s + 100 / 24h fail-closed | POST | no | Marketing copy for owned store |
| /api/ai-products | auth-required | yes | yes | 30 / 60s + 300 / 24h | POST | no | Product copy generation |
| /api/ai-seo | auth-required | yes | yes | 20 / 60s + 200 / 24h | POST | no | SEO copy generation |
| /api/ai-wizard | auth-required | yes | yes | 15 / 60s + 40 / 24h | POST | no | Wizard steps 1-4 (SSE/JSON); admin flag only bypasses store limits |
| /api/assistant-draft | auth-required | yes | yes | 5 / 60s + 20 / 24h | POST | no | Drafts assistant persona from owned-store facts; writes nothing |
| /api/auth/redeem | public | yes | no | generic | POST | no | One-time 90s ticket → custom token; atomic redeem, generic 404 |
| /api/auth/ticket | auth-required | yes | yes | 30 / 60s | POST | no | Mints cross-origin session ticket (app subdomain handoff) |
| /api/chatbot | auth-optional | yes | yes | 30 / 60s auth · 10 / 60s anon + daily caps | POST | no | Per-store persona; refuses when `assistant.enabled === false` |
| /api/coupons/validate | public | yes | yes | 20 / 60s fail-closed | POST | no | Coupon preview validation |
| /api/create-order | auth-optional | yes | yes | 10 / 60s + 120 / store / h | POST | no | Server-side checkout; prices re-read + transactional re-validation; notifications via `api/lib/order-notifications.js` (integrated payments notify on capture) |
| /api/csp-report | public | no | no | generic | POST | no | CSP report-uri sink; 64KB cap, sanitized, no echo |
| /api/dashboard-assistant | auth-required | yes | yes | 10 / 60s + 100 / 24h, Firestore fail-closed | POST | no | Read-only ES/EN/PT assistant over owned-store aggregates; JSON or SSE |
| /api/domains/connect | auth-required | yes | yes | 6 / 60s | POST | no | Custom-domain connect for owned store |
| /api/domains/status | auth-required | yes | no | 30 / 60s | GET | no | Domain status polling |
| /api/generate-store | auth-required | yes | yes | 15 / 60s + 40 / 24h | POST | no | Full AI store generation; server-side store limits (admin flag only bypasses limits) |
| /api/health | public | no | no | none (30s cache) | GET | no | Uptime + AI provider status |
| /api/leads | public | yes | yes | 5 / 1h fail-closed | POST | no | Lead capture |
| /api/notify | auth-required | yes | yes | 3 / 60s | POST | no | Admin email notifications (requires RESEND_API_KEY; returns `unavailable` without it) |
| /api/orders/lifecycle | auth-required | yes | yes | 20 / 60s | POST | no | Order archive/restore (owner or admin) |
| /api/orders/mutate | auth-required | yes | yes | 60 / 60s | POST | no | Order edit/cancel/reactivate/stock via transactions (owner) |
| /api/payments/callback | public | yes | no | generic | GET | no | Provider OAuth redirect; state+nonce validated; never logs secrets |
| /api/payments/connect | auth-required | yes | yes | 8 / 60s fail-closed | POST | no | Provider OAuth connect; PKCE, MX + agreement gate |
| /api/payments/connections | auth-required | yes | yes | 30 / 60s; refresh 1 / min / provider | GET, POST | no | List/refresh payment connections |
| /api/payments/reconcile | cron-only | no | no | Bearer `CRON_SECRET` (timing-safe) | POST | n/a | 5-min ledger reconciliation (Vercel cron) |
| /api/payments/refund | auth-required | yes | yes | 10 / 60s | POST | no | Idempotent refunds; owner/admin authz in lib, cumulative caps |
| /api/payments/session | public | yes | no | none (45s cache, fail-closed) | GET | no | Published-store provider readiness; POST delegates to createOrder |
| /api/payments/status | auth-required | yes | no | 60 / 60s | GET | no | paymentLedger status for owned store |
| /api/payments/webhook | public | no | no | 60 / 60s fail-closed pre-gate | POST | n/a | Stripe/MP/PayPal webhooks; signature-verified, 1MB body cap |
| /api/product-events | auth-required | yes | yes | 30 / 1h | POST | no | Server-only product event collection |
| /api/push/subscribe | auth-required | yes | yes | 10 / 60s | POST | no | FCM token registration |
| /api/push/unsubscribe | auth-required | yes | yes | 10 / 60s | POST | no | Token removal |
| /api/reviews | public | yes | yes | reads: none · create: 5 / 24h + hashed manage token | GET, POST | no | Approved-only public reads |
| /api/reviews-appeal | public | yes | yes | one-time manage token | POST | no | Author appeal → `appeal` status; super-admin resolves |
| /api/reviews-moderate | auth-required | yes | yes | 30 / 60s | POST | no | Owner approve/reject; super-admin delete |
| /api/robots | public | no | no | none (cached) | GET, HEAD | no | robots.txt |
| /api/sitemap | public | no | no | none (cached) | GET, HEAD | no | sitemap.xml |
| /api/store-directory | public | no | no | none (60s body cache) | GET, HEAD | no | /tiendas directory of published stores |
| /api/store-manifest | public | no | no | none (s-maxage=300) | GET | no | Per-store PWA manifest |
| /api/store-view | public | yes | yes | 30 / 60s | POST | no | View counter; bot-filtered, deduped (`MINTIENDAI_VIEW_SALT`) |
| /api/storefront | auth-optional | yes | no | none | GET | no | Anonymous published-store DTO; owner/admin see drafts; admin sees all (DTO widening, not admin-only) |
| /api/stores/create | auth-required | yes | yes | 4 / 60s | POST | no | Store creation with quotas |
| /api/stores/lifecycle | auth-required | yes | yes | 8 / 60s | POST | no | Archive/restore/delete stores (owner or admin) |
| /api/stores/publish | auth-required | yes | yes | 30 / 60s | GET, POST | no | Publication readiness + publish/unpublish (owner/admin) |
| /api/stores/report | auth-required | yes | no | 20 / 60s | GET | no | Period reporting for owned store |
| /api/stores/review | auth-required | yes | yes | 10 / 60s | POST | no | Sole writer of `aiReview` confirmation (publish gate) |
| /api/stores/translate | auth-required | yes | yes | 6 / 60s translate · 30 / 60s otherwise | POST | no | ES/EN/PT translations |
| /api/support | auth-optional | yes | yes | 5 / 1h fail-closed | POST | no | Support tickets; identity-checked in Firestore rules |
| /api/telegram-bind | auth-required | yes | yes | 10 / 60s | POST | no | Binds Telegram chat via server-side `getChat`; sole writer of `telegramChatId` |
| /api/telegram-notify | auth-required | yes | yes | 30 / 60s | POST | no | Telegram notifications |
| /api/track-order | public | yes | no | 10 / 60s | GET | no | Order status by orderNumber + email/phone; customer-safe fields only |

## Storage / rules enforcement notes

- All privileged writes go through the Admin SDK (serverless), so `firestore.rules` denies raw client writes to orders, payment* collections, counters and identity fields. See `firestore.rules` — users/stores owner updates are **allow-listed on changed keys** (a new server-owned field fails closed by default).
- `api/payments/reconcile` also runs from Vercel Cron every 5 minutes; the same `CRON_SECRET` gate applies.
- Rate limits marked *fail-closed* deny the request when the limiter backend is unavailable.
