# MiniTiendAI dashboard, AI, and storefront quality audit

Audit started September 8 and completed September 9, 2026. This is a local implementation and verification report, not a production release approval or a claim of complete live coverage.

This document preserves the pre-release audit snapshot. The user subsequently authorized committing and publishing these changes to `main` and the production domain on September 9. Statements below about local-only work and unchanged production describe the audit stage; release verification is a separate step. The documented unresolved issues remain applicable.

## Environment and baseline

- Repository: `C:/Users/gasca/Downloads/breakingmxnewsagent/breakingmx-main/ministoreai`.
- Clean starting commit: `e6c97a0bb443cdb8847109635622ac1ab9ac3a68` on `main`. Work is on local branch `codex/dashboard-store-quality`; no commit, push, merge, or deployment was performed.
- Current stack: modular static HTML/CSS/classic JavaScript, Firebase Auth/Firestore/Storage, Vercel functions/middleware, existing esbuild/Lightning CSS build, Vitest, Playwright with installed Chrome, and Axe. No applicable `AGENTS.md` was found in the checkout or its ancestors.
- Production inspection: Vercel resolved `minitiendai.com` to production deployment `dpl_HftNAEH9Lqtt7vcJtcSq2Hij8n3H`, with the same starting Git SHA. Its build ID was `e0c6a3b3df71`. The local baseline browser build was `e93ab98528ef`; build IDs are not Git SHAs and build artifacts were measured separately.
- Baseline `npm run verify`: 103 unit test files passed, three skipped; **813 tests passed, 24 skipped**; lint passed with **six existing warnings**; 42-page build passed; **129 Playwright tests passed**.
- Baseline logs: `output-baseline.log`. Production GET-only smoke: `output-production-readonly.log`. Browser evidence: `output/playwright/quality-audit/`.
- Three parallel reviewers investigated dashboard state, AI behavior, and storefront behavior; the storefront reviewer also independently reviewed the dashboard/AI changes.

Production browser probes blocked all non-GET/HEAD requests. No merchant content, published store, order, payment, message, DNS, provider configuration, or production data was mutated by this work. Dashboard write scenarios used the repository's synthetic Firebase/API fixture. AI requests used mocked providers; no billable generation was invoked.

## Confirmed findings and implementation priorities

The following findings and plans were presented before their application code was edited. P1 items are confirmed defects; the preload item is a measured P2 efficiency issue. No unrelated redesign was applied.

| Area | Evidence | User impact | Root cause and implemented fix | Priority | Regression risk | Validation |
|---|---|---|---|---|---|---|
| Settings save state | Delayed write saved the first value, while newer visible text was marked clean and Save disappeared | Merchant may leave believing unsaved work persisted | Capture submitted form snapshot and originating store; mark only that snapshot saved; prevent duplicate submissions | P1 | Medium: async save state | Deferred writes, duplicate submit, failure, store switch; real built-page clicks |
| Settings realtime | Same-store snapshot repopulated dirty controls | Unsaved merchant edits disappear | Preserve the dirty/pending same-store form; another selected store can still populate its own settings | P1 | Medium: snapshot reconciliation | VM and Chrome realtime refresh while editing |
| Coupons | Rejected add/update still closed and reset the dialog | Lost coupon input and misleading completion | Return persistence outcome; close only after success; use existing pending-operation guard | P1 | Low | Failed add/update, retry, pending Escape, duplicate submission |
| Product/SEO assistance | Responses applied after form edits, another store selection, or editor reopening | Merchant work replaced by stale suggestions | Capture input, store, and editor identity; reject stale completion; deduplicate requests; announce preserved edits | P1 | Medium | Deferred-response VM and Chrome regressions |
| Partial AI suggestions | Missing/invalid keyword arrays could clear stored keywords | Valid merchant content lost after partial response | Apply only useful supported strings; preserve existing fields when output is empty/invalid; retain aliases | P1 | Low | Partial-output fixtures and real form assertions |
| Quick store AI retries | Six failed calls still scheduled another call; retry counter remained one although maximum was three | Repeated provider requests and indefinite waiting | Remove automatic client retries; retain bounded server provider cascade and explicit merchant retry; guard duplicates and stale user/context completion | P1 | Medium | Persistent failure, pending duplicate, changed user/context regression cases |
| Marketing lifecycle | Previous content cleared before request; mutable store/context read after awaits | Failed regeneration loses useful copy; wrong-store or outdated result can appear | Capture user/store/context/language; guard pending requests; bound fetch with existing AbortController; retain prior output on failure and discard stale results | P1 | Medium | Deferred/failing provider fixtures; Chrome at 390 and 1440px |
| AI copy language/truth | English marketing prompt requested Spanish; promotion prompt requested urgency/scarcity; missing prices became zero MXN | Wrong-language or unsupported commercial claims | Respect selected locale and supplied facts; omit missing prices and pass stored currency; remove instruction to invent urgency | P1 | Low | ES/EN/PT prompt assertions and captured provider payloads; no live quality claim |
| AI output validation | SEO spread arbitrary parsed fields and accepted unusable output; prose fallbacks bypassed checks | Malformed/empty content reported as success | Shared bounded text/keyword normalization; allow known response fields; reject unusable content and apply existing safety checks | P1 | Medium | Ordinary, partial, long, malformed, empty, and unsafe output fixtures |
| Optional product options | Add initially disabled with only `required:false` groups | Shopper forced to choose an optional customization | Reuse required-option validation on initial opening; explain genuine disabled state | P1 | Low | Optional/required/mixed controls and cart outcome |
| Option accessibility | 34px controls, selection conveyed by color, hardcoded colors | Poor touch and keyboard/screen-reader use, theme mismatch | Existing theme tokens, 44px controls, wrapping, group labels and `aria-pressed` | P1 | Low | 48 viewport/locale/theme combinations; keyboard; scoped Axe |
| Delayed product-sheet add | Close during cart load still added the item and then threw `null.name` | Unexpected cart modification and runtime error | Capture operation state and product; cancel dismissed/replaced requests; disable pending duplicates/options/quantity | P1 | Medium | Delayed close/reopen, double click, failure and retry |
| Shared variant inventory | Stock two permitted four items across two variants, while checkout rejected the aggregate | Invalid cart and avoidable checkout failure | Count all reservations for the same product in add/update/restore; preserve untracked stock behavior | P1 | Medium | Five new inventory behavior tests; API inventory contracts |
| Redundant font preload | Head loaded Outfit 300–800; startup separately requested unused Outfit 300–700 and repeated icon preload | Extra resource request without a rendering benefit | Remove late duplicate preload function/call; retain original font/icon resources | P2 | Low | Before/after resource entries and full storefront browser suite |

An additional initial-layout-shift finding on two actual published stores is recorded in the performance section. Demo success was not treated as published-store performance proof.

## Inventory and coverage ledger

“Verified without changes” below means the stated local tests/contracts passed, not that the feature was exercised with live merchant credentials. “Improved” means implementation changed and the affected scenarios were tested. Untested live operations are explicitly excluded.

| Existing feature | Status | Evidence and practical limit |
|---|---|---|
| Account entry, session recovery, sign-out, post-auth intent | Verified without changes | Existing auth/browser regression suites; production signed-out dashboard redirects to `/`. Live login/account recovery not verified |
| Overview, counts, store selector, desktop sidebar, mobile drawer/bottom navigation | Verified without changes | Existing navigation/modal suites plus 312 dashboard section × size × locale cases; synthetic merchant data |
| Store Studio AI/template/manual/import creation, guided steps and preview | Verified without changes; quick AI client improved | Existing creation/idempotency/design tests and synthetic browser creation; actual cloud creation not verified |
| Store identity, theme/preset/design, social/payment/delivery settings | Improved | Dirty/pending/realtime fixes; store-switch and save tests; remote saved-document persistence not exercised |
| Product grid/list, search/filter/pagination, CRUD, duplication, availability, stock and variants | Improved for AI suggestions; otherwise verified without changes | Product/modal/creation fixtures and API contracts; live merchant CRUD not performed |
| Categories, reassignment and deletion | Verified without changes | Existing category/modal/ownership tests; fixture operations only |
| Image upload, cleanup, failed/missing image fallback | Verified without changes | Existing media/upload contracts; missing images in 100-product stress and product-sheet fixtures; live Storage upload not performed |
| CSV/XLSX import, template, preview, validation and partial retry | Verified without changes | Existing import/creation tests; real merchant import not performed |
| Publish/unpublish, readiness, reopen and owner preview | Verified without changes | Publication/auth/cache contracts and synthetic publish flow; live publish/reopen mutation not performed |
| Public ID/slug/custom-host rendering and old design normalization | Improved in product controls and cart | Existing DTO/domain/legacy/theme tests, generated fixtures and two actual published stores; old saved content inspected read-only |
| Themes, presets, five layouts and merchant customization | Improved for options; otherwise verified without changes | Registry has 11 colors, eight presets, five layouts; existing five-layout tests; 96 stress cases cover all colors plus empty legacy content |
| Public product cards, featured/related items and detail sheet | Improved | Product-sheet regression suite, missing media, long unbroken labels/descriptions, required/optional options |
| Search, category navigation, sorting, in-stock filter and grid/list | Verified without changes | Existing storefront lazy/search/grocery/browser tests; no new storefront capability |
| Cart persistence, quantities, variant stock and remembered customer details | Improved for stock and pending add | Local browser/storage plus unit inventory checks; cart contents never sent to a real merchant |
| Coupons and checkout validation | Improved for merchant coupon save; otherwise verified without changes | Coupon persistence fixtures and existing checkout/coupon contracts; no real discount/order mutation |
| Orders, manual order, edit/status, inventory, bulk archive/restore/delete, export/print | Verified without changes | Existing synthetic browser/contract suites and 19 Firestore/inventory emulator tests; live order changes not performed |
| Customers and customer grouping | Verified without changes | Existing order/customer fixture coverage; live CRM account not inspected |
| WhatsApp, cash, card and configured PayPal/Mercado Pago handoffs | Verified without changes at contract/fixture level | Existing checkout failure/popup/order-summary tests; no actual communication, charge or provider settlement |
| Tracking and confirmation | Verified without changes | Existing tracking tests plus production GET for a nonexistent order returns expected 404; no real customer details used |
| QR, sharing, downloads and store links | Verified without changes at fixture/contract level | Existing QR/share/deploy tests; real device scanning and destination handoffs not verified |
| Reviews and moderation | Verified without changes | Existing localized public review/browser and ownership contracts; live posting/moderation not performed |
| Store translation and locale activation | Verified without changes | Existing translation source-snapshot/ownership/partial-persistence tests; live translation/model quality not verified |
| Quick AI, guided AI, product copy, SEO, marketing, help assistant and store chatbot | Improved selectively; see AI map | Mocked provider/contract coverage and selected real-browser fixtures; no live model quality evaluation |
| Analytics and business reports | Verified without changes at contract level | Existing authenticated bounded-report tests; real merchant metrics and field Core Web Vitals not verified |
| Custom domains and affiliate surface | Verified without changes | Existing ownership/routing/iframe/responsive tests; no DNS/domain/provider account changes |
| Support tickets/replies, Telegram/email notifications | Not verified end to end | Source and existing API tests inspected/passed; no external messages sent or delivery tested |
| Account export/deletion request and store lifecycle | Verified without changes at contract/fixture level | Existing ownership/lifecycle/export tests; no live export, deletion, archival or restore |
| Admin users/stats/support | Not verified in authenticated UI | Existing admin unit/contracts pass; admin browser/account operations outside the verified merchant sessions |
| ES/EN/PT, dark/light, keyboard/dialog behavior, reduced motion | Improved selectively; otherwise verified without changes | Existing locale/contrast/focus suites plus expanded matrices. Some legacy dashboard result/action text remains Spanish; this is not a claim of complete localization |

Principal merchant path was traced from account entry through dashboard creation/editing, assistance, preview and publication APIs to reopening. The shopper path was traced through public DTO/rendering, cards/details, cart quantities, checkout registration and configured handoff. Side effects were exercised only in fixtures/emulators.

## AI flow map and evaluation boundaries

All routes continue using the existing `api/lib/ai-providers.js` router and configured models. Source defaults remain Cerebras `gpt-oss-120b`, DeepSeek `deepseek-v4-flash`, and the existing Poe per-task models; environment overrides were neither exposed nor changed. No spending limits, tenant caches, schemas, providers or streaming product capabilities were added.

| Interaction | Input → request/provider task → output and persistence |
|---|---|
| Quick StoreCraft generation | Merchant brief/language/store context → `js/ai-assistant.js` → `/api/generate-store`, `generate_store` with its inline localized prompt → structured package/design/media normalization → preview; explicit save through current store-creation API |
| Guided wizard | Store Studio/wizard step, conversation and generation context → `/api/ai-wizard`, `wizard_conv` and `wizard_final` → existing conversation/SSE or structured package → preview and explicit save |
| Product descriptions/enhancement and price suggestion | Product form → `/api/ai-products`, `products` → bounded copy/keywords and existing advisory price range → editable form; merchant save persists |
| Store SEO | Store form/product/category context → `/api/ai-seo`, `seo` → known SEO fields and legacy aliases → editable settings with dirty state; merchant save persists |
| Marketing social/highlight/promotion/story | Selected store ID, locale and optional context → `/api/ai-marketing`, `marketing`; server verifies store ownership and reads its catalog → copyable results retained in current UI; no external send |
| Public store chatbot | Store ID, shopper question, bounded history and locale → `/api/chatbot`, `chatbot`; server loads public store/catalog → existing reply/SSE UI; no merchant mutation |
| Dashboard help assistant | Authenticated question/context → `/api/dashboard-assistant`, `dashboard_support`; current help content/authorized context → streamed answer, constrained sources/actions and existing fallback; no autonomous business writes |
| Store translations | Owner store/target locale/source documents in batches of up to 25 → `/api/stores/translate`, task `products` with translation prompt → normalized pending translation fields with source fingerprints and transactional stale-source rejection → explicit review/hash-checked activation |

`dashboard-ai-embed.js` initializes the existing generator rather than defining another provider flow. `content-tools.js` is a deterministic contribution calculator, not AI. The exported `generateStorePrompt()` helper is not the active quick-generation prompt.

Repeatable evaluations covered ordinary strings, sparse/missing fields, long content, ES/EN/PT instructions, malformed JSON, unsupported fields/types, empty responses, unsafe text, delayed replies, changed editors/users/stores, partial outputs, duplicate requests and failed providers. Initially, the new AI output/prompt cases produced 21 failures; the marketing and stale quick-generation cases also failed before their fixes. These are behavioral and prompt-contract evaluations, not a model-quality benchmark.

**Unresolved factual-grounding gap:** quick/guided store generation still has existing instructions and contracts for illustrative MXN prices and example hours/location/trust claims. Quick generation also defaults invalid/nonpositive prices to `1`. The product helper retains its existing explicitly advisory price-range feature. Public-copy prompts were tightened, but this does not establish that generated catalog prices, availability or claims are verified merchant facts. No deterministic source-provenance mechanism or business-rule redesign was introduced. This remains a release consideration under the request's strict “do not invent business facts” requirement; a prompt-only change would not close it. Guided-wizard final malformed-output handling and interrupted conversational lifecycle were inspected but not comprehensively exercised.

## Validation and performance evidence

Final checks:

| Check | Observed result |
|---|---|
| Full `npm run verify` | Passed: 872 unit tests at that point, lint, build and **139/139 Chrome tests** in 4.7 minutes |
| Final API-only null-literal correction | Four product/marketing null-response regressions failed before and passed after; ordinary prose fallback retained |
| Final `npm run test` after that correction | **877 passed, 24 skipped**, 107 files passed and three emulator-gated files skipped |
| Separate emulator suites | **19 Firestore/inventory + 5 Storage tests passed**, exercising all 24 cases skipped by ordinary unit execution |
| Final `npm run lint` | Passed, zero errors and the same six pre-existing cross-file-global warnings |
| Final `npm run build` | Passed, 42 pages, build **`6836c2b80ccf`** |
| Diff and protected-file checks | `git diff --check` passed; manifests/lockfile, Firebase/Vercel configuration, rules/indexes and middleware unchanged |
| Production read-only smoke | Passed health, dynamic sitemap, localized routes/demos/help/blog and invalid-request/error contracts; same original production deployment rechecked at completion |

The final correction affected only server API fallback validation, so the entire unit suite, lint and build were rerun afterward; the unchanged browser application had already passed all 139 browser tests. Logs: `output-final-verify.log`, `output-final-unit.log`, `output-final-lint.log`, `output-final-build.log`, `output-rules-audit.log`, `output-storage-rules-audit.log`.

Additional local browser coverage:

- 312 dashboard combinations per pass: 13 actual sections × ES/EN/PT × widths 320, 375, 390, 430, 768, 1024, 1440 plus 844×390 landscape. Repeated before and after: zero document overflow and page exceptions in both passes.
- 48 product-option combinations: three locales × light/dark × the same eight viewport profiles. 44px option targets, wrapping, required/optional behavior and zero page/sheet overflow. Scoped Axe checks found no serious/critical violations in six locale/theme states.
- 96 catalog stress combinations: 100 products (current create API maximum) across all 11 color themes and eight widths; empty legacy fixture at eight widths. Long store/product/category text and missing photos; correct card counts, no overflow or page exceptions.
- Dashboard browser regressions cover save/realtime/duplicate/coupon failure, product/SEO late responses and partial output. Marketing regressions cover 390 and 1440px. These use built assets and the existing synthetic fixture, not an authentication bypass on production.
- Firestore and inventory: 19/19 emulator tests passed. Storage rules: 5/5 passed. Used the already installed Firebase CLI 15.15.0 and cached emulators/Java 21; no installation. One metadata-lookup warning occurred during the inventory run; tests and emulator shutdown completed successfully.

### Measured storefront baseline

Chrome, fresh contexts, 390×844, unthrottled CPU/network, service workers blocked, necessary cookies only. Three runs per demo, external font/icon assets allowed. LCP recorded before interacting; CLS uses maximum layout-shift session window. Event Timing from the cart click is a lab interaction sample, **not field INP**.

| Surface | LCP | CLS | Interpretation |
|---|---:|---:|---|
| Local grocery demo, three-run median | 3,248ms | 0 | LCP above target; observed cart event durations 40–72ms |
| Local Portuguese boutique demo, three-run median | 3,180ms | 0.0055 | LCP above target; observed cart event durations 24–72ms |
| Production grocery demo, three-run median | 4,792ms | 0 | Different network environment; not an after-change measurement |
| Published store `58xXElHDXfP1WrKGEC9t`, one run | 3,656ms | 0.4074 | Read-only production observation, substantial initial shift |
| Published store `8BNBzUDq3DhxGTM8Mg4t`, one run | 3,612ms | 0.9479 | Read-only production observation, substantial initial shift |

The baseline showed no JavaScript page exceptions or failed resource requests in the demo runs. Production POST requests were deliberately blocked where attempted; those are test guard effects and must not be called application failures. Synthetic dashboard external network is intentionally blocked by its fixture.

**Confirmed unresolved P1: server/browser layout mismatch.** A second production trace attributed a 0.942 shift to `.store-header` changing from `(x=0,y=28,w=380,h=448)` to `(0,80,380,764)`, with the catalog/search displaced as `theme-dark design-wellness layout-showcase` applied. `api/lib/seo-content.js:469` renders generic public cards and removes `store-pending`; the browser subsequently replaces that markup with the selected merchant layout. All 32 server cards in that sample were replaced. Evidence: `output/playwright/quality-audit/shift-diagnosis.json`. Safe follow-up needs server/browser layout parity across the existing layouts, including usable no-JavaScript content; hiding the initial content was not used to conceal this issue. No SSR or middleware changes were made in this patch.

No field-data pass, universal performance gain, or complete no-error production claim is made. The original 2.5s LCP target was not met by these samples; field INP is not verified.

### After-change comparison

The same probe/configuration was repeated against final local build `6836c2b80ccf` after the other browser tests finished. All six demo runs again had zero page exceptions and failed requests; the 312 dashboard cases again had no overflow or exceptions.

| Local demo, three runs | Before median LCP | After median LCP | Before/after CLS | Confirmed resource change |
|---|---:|---:|---:|---|
| Grocery ES | 3,248ms | 408ms | 0 / 0 | Google font stylesheet requests 2 → 1 in every run |
| Boutique PT | 3,180ms | 416ms | 0.0055 / 0.0055 | Google font stylesheet requests 2 → 1 in every run |

**Attribution limit:** external font stylesheet duration changed from roughly 2,453–2,505ms before to 97–121ms after, despite using the same fresh-context, unthrottled configuration. Network/provider/cache conditions were not controlled. Consequently, the large LCP difference cannot be attributed to this code patch. The supported performance claim is removal of one unused stylesheet request; the final local samples meet the lab LCP/CLS targets under their observed conditions. Production was not changed and its measured shifts remain unresolved. After-change cart Event Timing samples were 24–80ms; these are not a field INP measurement or proof of an interaction-speed improvement.

### Screenshots and raw measurements

- `output/playwright/quality-audit/before.json`, `after.json`, `live.json`, `published.json`, `catalog-stress.json`, `shift-diagnosis.json`.
- `output/playwright/quality-audit/before-dashboard-settings-390.png`, `before-grocery-390.png`, `before-boutique-390.png`.
- `output/playwright/quality-audit/after-dashboard-settings-390.png`, `after-grocery-390.png`, `after-boutique-390.png`.
- `output/playwright/quality-audit/published-58xXElHDXfP1WrKGEC9t-390.png`, `published-8BNBzUDq3DhxGTM8Mg4t-390.png`.
- `output/playwright/dashboard-edit-settings-preserved.png` shows the newer edit still marked unsaved after persistence completes.
- `output/playwright/storefront-audit/before-optional-variant.png` and `after-optional-variant.png` show the changed option controls. The isolated harness includes temporary test notifications; full-page offscreen content-visibility can leave unpainted cards in screenshots, so card functionality was checked separately.
- `output/playwright/marketing-reliability/` contains the mobile/desktop retained-result screenshots.

## Change boundaries and release status

Application changes are confined to existing dashboard/storefront scripts, one existing storefront stylesheet, existing AI route/prompt files, and a small shared AI-copy normalization helper. Focused tests were added in the existing Vitest/Playwright setup; one existing VM contract fixture was updated for the browser `window` used by the dirty-state callback and captured AI context. Assertions were not disabled or weakened to hide failures.

| Group | Affected files |
|---|---|
| Dashboard state and assistance | `js/dashboard.js`, `js/dashboard-business.js`, `js/dashboard-products.js`, `js/dashboard-marketing.js` |
| Quick-generation lifecycle | `js/ai-assistant.js` |
| AI prompts and response shaping | `api/ai-products.js`, `api/ai-seo.js`, `api/ai-marketing.js`, `api/lib/prompts.js`, new `api/lib/ai-copy.js` |
| Shopper options, inventory and resource loading | `js/store-product-sheet.js`, `js/cart.js`, `js/store.js`, `css/store/enhancements.css` |
| Vitest | New `tests/ai-client-reliability.test.js`, `tests/ai-copy-reliability.test.js`, `tests/cart-variant-inventory.test.js`, `tests/dashboard-edit-reliability.test.js`; updated `tests/ai-dashboard-storefront-contract.test.js` |
| Playwright | New `tests/e2e/dashboard-edit-reliability.spec.js`, `tests/e2e/dashboard-marketing-reliability.spec.js`, `tests/e2e/storefront-variant-reliability.spec.js` |
| Report/evidence | This report; ignored local logs, probe scripts, measurements and screenshots under `output/` |

Dependencies, lockfiles, fonts, icon resources, frameworks, authentication, permissions, entitlements, catalog limits, public URLs/slugs, API envelopes and supported field names, persisted schemas, provider/model routing, Firebase rules/indexes and deployment configuration were not changed. Valid variant quantities now obey the existing backend stock rule; no pricing/order destination logic was altered.

Changes exist only in the local branch/worktree. Local built-output preview is verified; no Vercel preview deployment was created or validated. Production remains at the baseline deployment. A release would require a fresh review of the final diff and explicit authorization; this report is not such authorization.

Rollback: revert only this reviewed source/test/report diff on the local branch, preserving any subsequent work. No database, merchant-content, provider or infrastructure rollback is required because none was changed.

Remaining limitations: real authenticated merchant/admin sessions, live provider semantic quality, paid-provider handoffs, message delivery, real-device keyboards/safe-area behavior, field performance and every possible saved customization are **Not verified**. Browser viewport emulation is not physical-device proof. The strict generation factual-grounding issue above remains unresolved. Existing lint warnings and legacy Spanish dashboard strings are recorded rather than presented as newly introduced defects.
