# Dashboard, AI and Latin America growth audit

Audit date: September 9, 2026, America/Mexico_City. Starting commit: `8d49d3681db8c6d939740550276866a4f8dc7336` on `main`, initially clean. Three parallel agents reviewed business creation, AI, and multilingual content; the root reviewed dashboard state, reporting, production health and authenticated Search Console.

The user explicitly approved **any two active businesses**: two online stores, two menus, or one of each. This replaces the old one-of-each free allowance. Paid/admin exceptions and the total active-business cap remain enforced. Application changes were local and uncommitted when this audit concluded; this report records pre-release evidence. The user subsequently authorized committing, pushing and deploying these verified changes. Firebase rules, credentials and merchant records were not changed. External audit actions were a Search Console indexing request for an existing public article and a weekly review automation. Two minimal AI provider smoke calls used the existing local configuration.

## Findings and fixes

| Finding | Result | Evidence |
|---|---|---|
| Second same-type business rejected | API and manual/template/import/AI client checks now permit either type until two active slots are occupied | Active documents determine quota; stale lifetime counters do not block creation; transactional capacity and idempotency regressions |
| Temporary quota lookup failure disables the form | Both creator variants retain type choices on read failure and show localized retry guidance | Eligibility request captured to account; single snapshot shared across type choices |
| Retry action stays visible after successful recovery | Scoped CSS makes the retry button honor its `hidden` state even when shared button styles set `display` | Chrome caught the attribute/layout mismatch; the existing recovery assertion is retained |
| Successful persistence followed by failed dashboard refresh reuses an old creation draft | Clear the durable draft when the API confirms persistence | Regression covers post-save UI failure and opening another creation flow |
| Overview shows one slot per type | Localized total-capacity summary replaces per-type availability | Tests include 0/1/2 slots, paid/admin exceptions, transient errors, changed user, out-of-order requests |
| Guided AI retry and delayed-response bugs | Retry original input; suppress duplicates; cancel obsolete requests; keep deadline through response-body completion; ignore changed account/context | New API/client tests and built-page Chrome scenarios |
| Malformed guided catalog accepted | Validate steps, arrays, usable fields, prices and category references before preview | Empty/null/wrong-type/out-of-range fixtures; no claim that shape validation verifies business facts |
| Production report endpoint emits deprecated parser warning | Use shared URL parser and allowlist report query fields | Observed Vercel warning on `/api/stores/report`; 12 report/helper tests pass including ownership, no-auth and a throwing legacy query getter |
| Ferretería coverage absent | New localized hardware template: 4 categories and 8 products; localized landing pages and contextual acquisition | Real dimensions/units in sample catalog; prices, compatibility and stock explicitly require merchant review |
| Content discovery and locale polish | Nine article pages, three solution pages, direct home/blog links, sitemap and reciprocal alternates | Existing generator retained; English `og:locale` corrected; solution language labels localized; custom-host isolation retained |

## Dashboard coverage ledger

Local browser scenarios use built assets with the repository's synthetic Firebase/API fixture. Unit and emulator checks establish the covered contracts, not live merchant writes. Production dashboard entry redirected to the landing page in the available browser session, so authenticated production dashboard operations remain unverified.

| Feature group | Verification scope | Production boundary |
|---|---|---|
| Authentication, recovery, sign-out, post-auth intent | Existing unit and browser regressions; live signed-out redirect | No live account creation/recovery |
| Overview, business switcher, desktop/mobile navigation, modal focus | Built-page fixture tests and targeted capacity checks | No real merchant session |
| Business creation: manual, template, import, quick/guided AI | Transaction/quota/idempotency tests and actual local creator clicks | No production business was created |
| Products, categories, inventory, variants and image handling | Existing CRUD/import/media suites; hardware localization cases | No live Storage upload or merchant catalog mutation |
| Settings, themes, dirty edits, delayed writes and coupons | Existing reliability regressions rerun | No live settings/coupon writes |
| Orders, customers, status, archive/restore, export and reports | Existing fixtures/API tests; Firestore/inventory emulator coverage | No real orders/payments/messages |
| Publish, preview, domains, QR and store lifecycle | Existing authorization/publication/domain and browser contracts | No live publication, DNS or deletion |
| Reviews, analytics and reports | Existing ownership/data/UI tests; report query fix | Real merchant metrics not inspected |
| Marketing, support and help | Existing assistant/marketing/support tests; AI matrix linked below | Email/Telegram configuration and delivery gap below |
| Storefront and checkout | Existing browser/cart/order/locale/stock suites | No real payment settlement or customer handoff |
| ES/EN/PT, mobile, accessibility | Existing matrices plus new hardware/creator/wizard cases | No physical-device or universal screen-reader certification |

AI feature paths and detailed limits are in [the AI audit](ai-audit-2026-09-09.md). Local `npm run ai:smoke` succeeded for DeepSeek (`deepseek-flash`) and Poe (`GPT-4o-Mini`). These two short connectivity probes do not evaluate generated catalog quality or prove the production configuration uses the same models. The public health endpoint reports three configured provider keys; that count is not three successful generation calls.

## Content inventory

The blog expands from seven to ten topics (21 to 30 localized articles). Each new article has 501–651 words per translation, practical original examples, related guides and contextual product actions. No invented customer outcomes or traffic claims were added.

| Topic | Spanish article | English/Portuguese |
|---|---|---|
| Hardware specifications and catalog clarity | `/blog/catalogo-ferreteria-vender-whatsapp/` | Complete localized editions linked through alternates |
| Confirm stock before WhatsApp orders | `/blog/controlar-stock-confirmar-pedidos-whatsapp/` | Complete localized editions linked through alternates |
| Local delivery and pickup | `/blog/organizar-entrega-local-recoleccion-negocio/` | Complete localized editions linked through alternates |

Solution pages: `/ferreteria-online/`, `/en/hardware-store-online/`, `/pt/loja-de-ferragens-online/`. The hardware CTA selects the actual editable template. A hardware demo is not advertised because that demo does not exist. Consent-aware acquisition allowlists accept the new hardware topic/template.

## Fresh Google Search Console evidence

Verified through the authenticated browser for **`sc-domain:minitiendai.com`**, not inferred from old reports. Search performance was last updated 12 hours before inspection. Date inputs confirmed August 11–September 7 versus July 14–August 10, 2026; these are complete 28-day periods.

| Metric | Latest 28 days | Previous 28 days |
|---|---:|---:|
| Clicks | 36 | 14 |
| Impressions | 680 | 546 |
| CTR | 5.3% | 2.6% |
| Average position | 5.2 | 5.4 |

All 36 clicks landed on `https://minitiendai.com/` (676 page impressions). The Portuguese homepage had ten impressions and no clicks; terms had 13 impressions and no clicks. No English page appeared in the three-row page table. Page/query breakdown totals need not equal property totals. Visible search terms include `crear tienda online con ia gratis` (3 clicks / 64 impressions), `crear una tienda online gratis con ia` (3 / 49), and `crear tienda online gratis con ia` (2 / 28). This supports prioritizing discovery of useful guides while retaining the homepage's clear store-creation proposition; it does not establish that recent changes caused the increase.

The indexing overview was dated **September 3**: three indexed pages, two redirect exclusions and one alternate with a proper canonical. The sitemap was submitted September 5 and successfully read September 8, with **80 discovered URLs**. The stale overview predates submission and cannot establish current total indexed coverage.

A direct inspection of `/blog/validar-idea-negocio-antes-de-abrir-tienda/` reported unknown/not indexed. The live Google test on September 9 at 18:50 reported **available to Google, indexable, one valid breadcrumb item**. An indexing request was submitted and the confirmation explicitly said the URL entered the priority crawl queue. This is a successful request, not an indexing guarantee. [Google's sitemap documentation](https://developers.google.com/search/docs/crawling-indexing/sitemaps/overview) distinguishes discovery from indexing; [localized-page guidance](https://developers.google.com/search/docs/specialty/international/localized-versions) supports the retained reciprocal alternates.

Core Web Vitals has no field data in the overview. No field INP/LCP/CLS pass is claimed. The prior audit's published-store server/browser layout shift remains a separate documented issue; this patch does not fix all storefront performance.

The service-account Search Console helper still returns 403 because the API is disabled in its project. Browser access worked; no API enablement or IAM expansion was needed.

## Monitoring and remaining production gaps

Created active heartbeat **MiniTiendAI weekly SEO and UX review**, Mondays at 09:00 Mexico City. It compares completed periods, treats each language separately, saves evidence, and makes bounded local improvements with tests. It stays quiet for unchanged/non-actionable results and asks for new access needs only when actionable. Publishing/deployment and merchant/provider mutations need separate authorization. Existing **MiniTiendAI 28/56/84-day growth reviews** was already paused and was preserved unchanged.

Production GET probes passed health, sitemap and all three blog hubs; unauthenticated report requests returned 401. Health reported Firebase ready and AI keys configured, but `emailConfigured:false` and `telegramConfigured:false`. Actual message delivery cannot be called working; provider settings were not changed and no messages were sent. Existing AI-generated prices, hours/location and commercial claims still require merchant review before publication.

## Consolidated validation

Baseline: 877 unit tests passed, 24 emulator-gated cases skipped. Current ordinary unit inventory: **932 tests**. The consolidated run passed 927 and timed out in five unchanged CLI synchronization tests; isolated rechecks passed all 11 CLI tests with a 30-second test deadline instead of five seconds. The store-design and dashboard-capacity suites also passed their isolated recheck. Thus the ordinary unit inventory passed across the consolidated run and targeted rechecks; this is not a claim that the default `npm run verify` completed in one uninterrupted green run. Focused report checks: 12 passed. Focused AI: 165 passed. Focused SEO: 42 passed, then 23 overlapping help/growth checks passed after final copy edits. Lint: zero errors, six existing cross-file-global warnings. `git diff --check` passed.

An initial consolidated run found one outdated inventory assertion expecting 21 templates after the valid hardware template increased the inventory to 22; the count was updated while all theme/preset validity assertions were retained. This was a test inventory update, not a disabled validation.

The initial Firestore/inventory emulator run hit 30-second initialization/first-request timeouts while other validation was active. Browser verification was restarted with one worker and a 120-second per-test ceiling because several processes on the shared host were slow. These runtime allowances do not alter application behavior or test assertions and are not evidence of production response times.

Chrome: **148 of 149 passed** in the complete run (23.5 minutes). The sole failure exposed the real retry-button CSS issue described above. After that scoped CSS correction, the app was rebuilt and **all five business-capacity Chrome scenarios passed with the normal test timeout** (42.6 seconds). This validates all 149 scenarios across the complete run and the targeted final rerun. No assertions were removed. Coverage includes the six ES/EN/PT desktop/mobile guide → creation → publication → order journeys; all three new hardware solution routes, localized blog pages, and 320px containment; both guided-AI viewports; both creation variants and lifecycle/retry edge cases; and the existing dashboard/storefront matrices.

Final build ID after the CSS repair: **`40d5b125a3f7`**. The preceding full browser run used build `849999238602`. The final source difference between those browser builds is the narrowly scoped `#business-plan-retry[hidden]` rule. The build produced 54 pages, including the 12 added localized content pages.

Final emulator rerun: **24/24 passed across Firestore rules, real inventory transactions and Storage rules**, with one worker and the original test deadlines (20.85 seconds). The cached local emulators shut down successfully. Their project contexts and SDK emulator hosts kept all writes local; no rules were deployed. The metadata-lookup warning did not fail these tests. Together these cover the 24 cases skipped by ordinary unit execution. Final lint passed with zero errors and the same six existing warnings; final diff checks passed. Manifests/dependencies, Firebase/Vercel configuration, rules and indexes are unchanged.

Log files: `output-audit-2026-09-09-final-unit.log`, `output-audit-2026-09-09-unit-recheck.log`, `output-audit-2026-09-09-cli-recheck.log`, `output-audit-2026-09-09-lint.log`, `output-audit-2026-09-09-rules.log`, `output-audit-2026-09-09-rules-recheck.log`, `output-audit-2026-09-09-ai-live.log`, `output-audit-2026-09-09-e2e.log`, `output-audit-2026-09-09-capacity-recheck.log`. Browser traces and screenshots use `output/playwright/`.

Status at audit completion: local changes only; no commit, push, merge or Vercel/Firebase deployment had occurred. Subsequent user approval authorizes the application release; its Git SHA, Vercel deployment and production checks are recorded separately under `output/growth-release/`. Rules remain server-only for store creation, so this policy change does not require a rules deployment. Rollback is limited to this source/test/content diff; no merchant-data migration is involved.
