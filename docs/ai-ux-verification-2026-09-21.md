# AI feature verification — 2026-09-21

The current local implementation passed **20 live feature tests** after two provider-request defects were fixed. This exercised **25 real DeepSeek requests and one real Openverse search**, with synthetic merchant data and in-memory authentication, quotas and persistence. It is provider-and-handler evidence, not an authenticated production browser transaction.

## Findings and repairs

1. DeepSeek currently enables thinking by default. The application's 500–700-token copy budgets were sometimes exhausted before a visible answer, producing empty or incomplete product/SEO results. The shared router now explicitly disables thinking for these interactive tasks, preserving configured models and existing token budgets. [Official thinking-mode documentation](https://api-docs.deepseek.com/guides/thinking_mode/).
2. Providers without native JSON Schema support received only `json_object` mode, while the expected schema was silently discarded. The router now supplies the schema's exact field names and types as a system instruction. Product, SEO, marketing and wizard clients receive the shapes they expect. [Official JSON-mode documentation](https://api-docs.deepseek.com/guides/json_mode/).
3. Blank/non-text HTTP-success responses now continue to the next configured provider. Empty streams emit an error instead of a false successful completion; the final token is preserved when a gateway closes without a trailing newline.

Changes: `api/lib/ai-providers.js`, eight additional router regression cases in `tests/ai-providers.test.js`, and the opt-in `tests/ai-live-features.test.js`. Existing edits to shared prompts, SEO content and localization were preserved.

## Feature evidence

| Feature and real client → API → provider path | Real handler/provider result | Other verification |
| --- | --- | --- |
| Quick StoreCraft creation: `js/ai-assistant.js` → `/api/generate-store` → `generate_store` | Complete Spanish store and English menu; supplied name preserved; categories and at least four products returned | Creation/client contracts cover draft handling and invalid output |
| Guided creation: `js/ai-wizard-ui.js` → `/api/ai-wizard` → `wizard_conv`, `wizard_final` | Portuguese steps 1–3 and complete final catalog pass | Synthetic Chrome exercises retry of the exact brief, duplicate prevention and late-response cancellation at 390 and 1440 px |
| Product generate/enhance: `js/dashboard-products.js` → `/api/ai-products` → `products` | Both modes pass in ES/EN/PT; usable description and keyword array | Invalid output, price normalization, stale requests and copy contracts |
| SEO optimizer: `js/dashboard.js` → `/api/ai-seo` → `seo` | ES/EN/PT title and description pass | Canonical metadata aliases, bounds and malformed-output handling |
| Marketing: `js/dashboard-marketing.js` → `/api/ai-marketing` → `marketing` | Social post ES, product highlight EN, promotion PT and story ES all return usable items | Synthetic Chrome preserves prior copy after failure and rejects duplicate/stale results at 390 and 1440 px |
| Shopper chat: `js/store-chatbot.js` → `/api/chatbot` → `chatbot` | JSON ES answer includes authoritative 55 MXN price; PT SSE returns visible tokens and completion | Tenant/publication and client contracts remain in the repository suite |
| Dashboard help: `js/dashboard-assistant-widget.js` → `/api/dashboard-assistant` → `dashboard_support` | EN JSON and ES SSE return actual provider answers grounded in real help articles, with no degraded fallback | Synthetic Chrome checks safe plain text, citations, trusted navigation, zero store writes, mobile focus and ES/EN/PT shell |
| Catalog translation: `js/dashboard-business.js` → `/api/stores/translate` → `products` | Spanish store/category/product translated to EN and PT; all three entries complete, prices unchanged, languages stay disabled pending review | Translation contracts exercise resumable drafts, ownership, concurrent changes and reviewed atomic activation |
| Product photographs: store creation/wizard → `api/lib/product-images.js` → Openverse | HTTPS commercial-use photograph with attribution returned | Image validation, bounded enrichment and fallback contracts; these are sourced photographs, not AI-generated images |

The inventory covered every current application caller of `callChat`, `streamChat` and `pipeSSEToResponse`.

## Completed checks

- Initial targeted baseline: **12 files / 188 unit and contract tests passed**.
- After the router repair, expanded AI and translation coverage: **13 files / 207 tests passed**.
- Initial live feature run: **2 passed / 18 failed**. Product/SEO empty answers triggered provider failures; later cases encountered the shared circuit breaker. This was not counted as individual live-provider evidence for those later features.
- Fresh-process live rerun after repair: **20/20 passed in 52.26 seconds**. All 25 AI requests completed through DeepSeek; Openverse also passed.
- Chrome AI fixture suites: **8/8 passed**, including mobile/desktop wizard, marketing recovery and the dashboard assistant at 320×568 and 390×844; assistant Axe check reported no serious/critical violations.

Evidence logs: `output/ai-live-features-2026-09-21.log` (failure diagnosis), `output/ai-live-features-fixed-2026-09-21.log` (successful live rerun), and `output/ai-ui-browser-2026-09-21.log` (browser fixture run). Logs contain synthetic catalog data and provider metadata, never API keys.

## Limits and provider state

- DeepSeek is working across all tested feature families with the local credentials and current source. JSON responses report `deepseek-flash`; the configured compatibility model remains unchanged.
- Poe answered the initial connectivity probe and one product fallback, then returned **HTTP 402 insufficient_quota**. Its fallback availability is not currently proven; no billing/account settings were changed.
- Cerebras has no local configured key, so its real provider path was not exercised. Router fallback behavior is covered with deterministic HTTP fixtures.
- Real Firebase sign-in, production rate limits, merchant database persistence, public publishing, and production browser-to-provider requests were not exercised by this suite. All handler authentication/quota/database dependencies were explicitly replaced with in-memory fixtures. Translation writes affected only those fixtures.
- The 20 live cases establish functional completion and response contracts for representative requests, not exhaustive content-quality guarantees for every merchant prompt or every locale/format combination.

## Repeat the live verification

The live suite is skipped in ordinary `npm test` runs. It uses `.env.local` only when explicitly enabled and consumes provider quota. Override the environment file with `MINITIEND_AI_ENV_FILE` when needed.

```powershell
$env:MINITIEND_AI_LIVE_SMOKE = '1'
try { npx vitest run tests/ai-live-features.test.js --maxWorkers=1 --reporter=verbose }
finally { Remove-Item Env:MINITIEND_AI_LIVE_SMOKE }
```

No commit, push, deployment, cloud configuration change, merchant write or external message was performed for this verification.
