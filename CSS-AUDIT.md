# MiniTiendAI — 20-Pass Comprehensive Audit Report

**Date**: 2026-05-09
**Scope**: User dashboard, user-generated stores, end-to-end features, AI platform completeness
**Stack**: Vanilla JS + CSS custom properties + Firebase + Vercel Serverless + Cerebras/DeepSeek/Poe AI

---

## Audit Summary

| Severity | Count | Description |
|----------|-------|-------------|
| Critical | 3 | Theme contrast failures, CSS waterfall loading |
| High | 16 | Security (XSS, CSP, state machine), performance (142KB HTML, 34 scripts), AI gaps |
| Medium | 22 | Typography, spacing, motion, auth, import, streaming, SEO |
| Low | 10 | Z-index, PWA manifest, dead code, minor polish |

**Total findings: 51**

---

## Bugs Fixed During This Audit

### BUG-1 (FIXED): Missing `indigo` theme in store-theme.js
- **File:** `js/store-theme.js:15-66`
- **Was:** No `indigo` entry in the `themes` object. AI-generated stores with theme `indigo` silently fell back to `red`.
- **Fix applied:** Added `indigo` theme colors and added `'theme-indigo'` to the `classList.remove()` call.

### BUG-2 (FIXED): Marketing API queries wrong products collection
- **File:** `api/ai-marketing.js:55-59`
- **Was:** Queried `stores/{storeId}/products` (subcollection) instead of top-level `products` collection. Always returned empty results.
- **Fix applied:** Changed to `db.collection('products').where('storeId', '==', storeId)`.

### BUG-3 (FIXED): Duplicated `checkStoreLimit` function
- **Files:** `api/generate-store.js` and `api/ai-wizard.js`
- **Was:** Identical 30-line function copy-pasted in both files.
- **Fix applied:** Extracted to `api/lib/store-limits.js`, imported from both endpoints.

---

## PASS 1 — Typography

### 1-1 High — `--text-2xs` (10.4px) used on body copy
*File:* 12 occurrences across `css/ai-wizard.css:100`, `css/dashboard-premium.css:15,28`, `css/landing/payment-modal.css:1108`, `css/store/mobile.css:240,270,589,634,990`, `css/store/products.css:306`, `css/dashboard/mobile-nav.css:40`
*Why:* 10.4px body copy risks WCAG 1.4.4 non-compliance. Illegible on many mobile devices.
*Fix:* Replace `var(--text-2xs)` with `var(--text-xs)` (12px minimum) for all body/label text. Reserve `--text-2xs` for purely decorative elements.

### 1-2 Medium — Missing `tabular-nums` on cart/checkout totals
*File:* `css/store/cart.css` (`.total-amount`, `.cart-bar-total`), `css/store/products.css` (`.sheet-price`)
*Why:* Monetary values without tabular-nums cause layout jitter when digits change width (e.g., $9.99 → $10.00).
*Fix:*
```css
.total-amount, .cart-bar-total, .sheet-price, .confirm-total {
  font-variant-numeric: tabular-nums;
}
```

### 1-3 Medium — Font preload uses `as="style"` not `as="font"`
*File:* All 7 HTML files — `<link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Outfit...">`
*Why:* Preloads the CSS file, not the actual .woff2 font files. Browser must fetch CSS, parse it, then discover font URLs — defeating the purpose of preloading.
*Fix:* Add `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>` and consider preloading the actual .woff2 files directly.

### 1-4 Medium — 5 hardcoded font-size values bypass type scale
*Files:* `css/store/chatbot.css:23` (1.4rem), `css/store/chatbot.css:84` (1.5rem), `css/dashboard/analytics.css:108` (0.65rem), `css/reset.css:78` (16px root), `css/loading-screen.css:209` (0.5em)
*Why:* Inconsistent type sizes outside the `--text-*` scale.
*Fix:* Map each to nearest token: 1.4rem→`var(--text-lg)`, 1.5rem→`var(--text-2xl)` or `var(--text-xl)`, 0.65rem→`var(--text-xs)`.

### 1-5 Low (Positive) — `text-wrap: balance` on all headings
`css/reset.css:17` applies `text-wrap: balance` globally on h1-h6. Body text gets `text-wrap: pretty`. Well implemented.

---

## PASS 2 — Spacing & Rhythm

### 2-1 High — Semantic spacing aliases defined but never used
*File:* `css/tokens.css:164-168`
*Why:* 5 semantic aliases (`--space-section`, `--space-card-padding`, `--space-card-gap`, `--space-input-padding`, `--space-btn-padding`) are defined but have ZERO usages anywhere in the codebase. Dead tokens mislead developers.
*Fix:* Either adopt them across all component CSS or remove them from tokens.css.

### 2-2 Medium — 65 hardcoded pixel spacing values
*Files:* 65 occurrences across 20+ files. Worst offenders: `css/landing/payment-modal.css` (11), `css/ai-wizard.css` (5), `css/store/mobile.css` (4), `css/kb.css` (4)
*Why:* Values like 3px, 5px, 6px, 10px, 14px don't align to the 4px grid. 4.3% violation rate against 1,451 token-based usages.
*Fix:* Replace hardcoded values with nearest `--space-*` token. Priority: payment-modal.css (11 violations).

---

## PASS 3 — Color & Contrast

### 3-1 Critical — Yellow and lime themes fail WCAG contrast on light backgrounds
*File:* `css/themes.css:79-101`
*Why:* `theme-yellow` (#eab308) on white = 1.96:1 contrast ratio. `theme-lime` (#84cc16) on white = 2.26:1. Both fail WCAG AA (minimum 4.5:1) anywhere `color: var(--primary-color)` appears as text on light backgrounds (links, badges, highlights).
*Fix:* Add `--primary-text-on-light` token per theme with adequate contrast. For yellow: use #92400e (dark amber); for lime: use #3f6212 (dark green). Apply to all text-color contexts:
```css
.theme-yellow {
  --primary-text-on-light: #92400e;
}
.theme-lime {
  --primary-text-on-light: #3f6212;
}
```

### 3-2 High — Dark mode missing status color token overrides
*File:* `css/dark-mode.css` — no overrides for `--status-pending-bg`, `--status-processing-bg`, `--status-completed-bg`, `--status-cancelled-bg`
*Why:* Pale pastel backgrounds (e.g., #fff7ed, #ecfdf5) designed for light mode create jarring bright patches on dark `--bg-body: #0b1120`. Status badges in dashboard orders will look broken.
*Fix:* Add dark variants:
```css
[data-theme="dark"] {
  --status-pending-bg: #431407;
  --status-pending-text: #fb923c;
  --status-processing-bg: #172554;
  --status-processing-text: #60a5fa;
  --status-completed-bg: #052e16;
  --status-completed-text: #4ade80;
  --status-cancelled-bg: #450a0a;
  --status-cancelled-text: #f87171;
}
```

### 3-3 Medium — `--text-muted` borderline contrast (4.58:1)
*File:* `css/tokens.css:62` — `--text-muted: #64748b` against `--bg-body: #f8fafc`
*Why:* Passes WCAG AA (4.5:1) but barely. At small sizes (--text-xs), readability suffers.
*Fix:* Darken to `#475569` (6.1:1 ratio) for comfortable readability.

---

## PASS 4 — Layout & Composition

### 4-1 High — dashboard.html: 36 CSS files via @import waterfall
*File:* `dashboard.html` (17 direct `<link>` tags) + `css/dashboard.css` (19 chained `@import` statements)
*Why:* `@import` statements are sequential — browser cannot discover and fetch them in parallel. Each import adds a network round trip. 36 total CSS resources for one page.
*Fix:* Convert all `@import` to direct `<link>` tags, or add a CSS bundling step.

### 4-2 Medium — 8 hardcoded z-index values bypass token scale
*Files:* `css/kb.css:68,213,460`, `css/scroll-animations.css:444,525,815`, `css/store/layout.css:317`, `css/landing/cta.css:160`
*Why:* 91.4% compliance with `var(--z-*)` tokens (85 token-based vs 8 hardcoded). Minor inconsistency.
*Fix:* Replace hardcoded values with corresponding tokens (e.g., `z-index: 100` → `var(--z-dropdown)`).

### 4-3 Low — Container queries limited to store products only
*File:* `css/store/products.css:20-36` uses container queries correctly. No other files use them.
*Fix:* Expand to dashboard stat cards, order lists, and category grids.

---

## PASS 5 — Interaction & Motion

### 5-1 Medium — 225 unguarded :hover states (71%)
*Files:* 317 total `:hover` rules across 51 files, only 92 guarded with `@media (hover: hover)`. Worst: `css/dashboard/dark-mode.css` (15 unguarded), `css/auth.css` (15), `css/ai-assistant.css` (14), `css/store/cart.css` (10).
*Why:* Unguarded hover states trigger sticky hover on touch devices (mobile). Dashboard components are heavily used on mobile.
*Fix:* Wrap hover rules in `@media (hover: hover) { ... }` blocks, prioritizing dashboard and cart CSS.

### 5-2 Medium — Shimmer animation uses layout-triggering `left` property
*File:* `css/animations.css:79-87` (`@keyframes shimmer` animates `left`), `css/loading-screen.css:329-338` (`progressShimmer` animates `right`)
*Why:* `left`/`right` trigger layout recalculation every frame. GPU-composited `translateX()` is 60fps-safe.
*Fix:*
```css
@keyframes shimmer {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(100%); }
}
```

### 5-3 Medium — 153 hardcoded transitions (52% of all transitions)
*Files:* 153 hardcoded transition values across 38 files vs. 139 token-based (`var(--transition*)`) usages.
*Why:* Inconsistent animation timing. Token system exists but adoption is split 50/50.
*Fix:* Migrate hardcoded values to `var(--transition)`, `var(--transition-fast)`, or `var(--transition-medium)`.

### 5-4 Low (Positive) — `prefers-reduced-motion` fully implemented
All 4 key JS files check motion preference. CSS global kill-switch in `reset.css:111-120`. 26 additional targeted media query blocks.

---

## PASS 6 — Modern CSS Hygiene

### 6-1 Medium — `@layer` only in landing page CSS
*File:* `css/main.css` uses `@layer base, components, pages, overrides`. Neither `css/dashboard.css` nor `css/store.css` use layers.
*Why:* Inconsistent cascade architecture. Dashboard loads 19 CSS files without cascade layer management, creating specificity conflict risk.
*Fix:* Add `@layer` declarations to `dashboard.css` and `store.css` matching the pattern in `main.css`.

### 6-2 Medium — 6 duplicate @keyframes definitions
*Files:* `spin` (animations.css + dashboard-premium.css), `particleFloat` (animations.css + loading-screen.css), `fadeInUp`/`confettiFall`/`bounceIn` (animations.css + tutorial-enhanced.css)
*Why:* Redeclared keyframes with potentially different definitions cause unpredictable cascading.
*Fix:* Remove duplicates from tutorial-enhanced.css and dashboard-premium.css; they already load animations.css.

### 6-3 Low — 31 `!important` declarations across 13 files
Most are legitimate (reduced-motion blocks). 6 in scroll-animations.css for transition-delay are questionable but not urgent.

### 6-4 Low — Only 5 deeply nested selectors (4+ classes)
All in `css/store/mobile.css`. Intentional for responsive overrides. Acceptable.

---

## PASS 7 — CSS Performance

### 7-1 Critical — 30-36 CSS files per page via @import waterfalls
| Page | Direct `<link>` | @import cascade | Total |
|------|----------------|-----------------|-------|
| dashboard.html | 17 | 19 | **36** |
| store.html | 16 | 14 | **30** |
| index.html | 16 | 14 | **30** |

*Why:* Each `@import` is sequential. 19 chained imports = 19 sequential HTTP round trips before CSS is fully parsed.
*Fix:* CSS bundling (even simple concatenation) would eliminate the waterfall entirely.

### 7-2 High — 587.8 KB total CSS (uncompressed)
Top files: `ai-assistant.css` (29.8KB), `landing/payment-modal.css` (29.3KB), `scroll-animations.css` (27.2KB), `dashboard/tutorial.css` (23.2KB), `store/mobile.css` (22.6KB).
Per-page estimated: Dashboard ~400KB, Store ~320KB, Landing ~300KB.
*Fix:* Minification + bundling would reduce by 40-60%. Lazy-load modal/tutorial CSS.

### 7-3 Medium — Redundant external animation libraries
*File:* `store.html` loads `animate.css` (80KB) + `aos.css` (14KB) via CDN. The project has its own `animations.css` (53 keyframes) + `scroll-animations.css` + `scroll-animations.js`.
*Fix:* Audit usage — likely these CDN libraries can be removed in favor of the custom implementations.

---

## PASS 8 — Authentication

### 8-1 High — Admin check uses three different mechanisms
*Files:* `js/auth.js:72` (custom claims `claims.admin`), `js/ai-assistant.js:910` (Firestore `isSuperAdmin`), `firestore.rules:17` (Firestore `isSuperAdmin`)
*Why:* Three separate admin detection paths can disagree, creating authorization gaps or privilege leaks.
*Fix:* Standardize on custom claims. Set Firestore `isSuperAdmin` as a read-only cache. Have rules read `request.auth.token.admin`.

### 8-2 Medium — Login error leaks user existence
*File:* `js/auth.js:679` — returns "No existe una cuenta con este correo" for nonexistent emails vs different message for wrong password.
*Fix:* Return generic "Correo o contrasena incorrectos" for all login failures.

### 8-3 Medium — Dashboard allows unverified-email users
*File:* `js/auth.js:562` — email verification sent but never checked before granting dashboard access.
*Fix:* Add `if (!currentUser.emailVerified)` redirect to "verify your email" interstitial.

---

## PASS 9 — Store Creation

### 9-1 Low (Positive) — Store limit enforced at 3 layers
Client-side (`auth.js:864`), server-side (`store-limits.js`), and Firestore rules (`firestore.rules:58-67`). Excellent defense-in-depth.

### 9-2 Low — Store limit error messages are Spanish-only
*File:* `api/lib/store-limits.js:24-34`
*Fix:* Accept `language` parameter and return localized messages.

---

## PASS 10 — Product & Import Management

### 10-1 High — CSV/Excel import writes directly to Firestore without server-side sanitization
*File:* `js/import.js:956-974`
*Why:* Import commits products via `batch.set()` from the client. No `escapeHtml()` or `sanitizePrompt()` applied to imported data. Malicious HTML in a CSV could be stored and rendered later.
*Fix:* Apply `escapeHtml()` to all string fields in `confirmImport()` before writing, or route imports through a server-side API.

### 10-2 Medium — No file size or row count limit on import
*File:* `js/import.js:487-545` (no `file.size` check), lines 921-1016 (no row cap)
*Fix:* Add `file.size > 5MB` check. Cap import at 500 products with a warning.

---

## PASS 11 — Orders

### 11-1 High — Bulk status update bypasses state machine
*File:* `js/dashboard-orders.js:719-741`
*Why:* `bulkUpdateOrderStatus()` writes new status without checking current status against `VALID_STATUS_TRANSITIONS`. Can set cancelled orders to completed.
*Fix:* Check each order's current status before adding to the batch. Skip invalid transitions.

### 11-2 High — Edit order modal bypasses state machine
*File:* `js/dashboard-orders.js:1162-1167, 1227-1262`
*Why:* Dropdown shows all 4 statuses regardless of current state. `handleEditOrder()` writes without validation.
*Fix:* Filter dropdown options to valid transitions, or validate in handler.

### 11-3 High — No server-side state machine enforcement
*File:* `firestore.rules` allows any status update by owner/superadmin. The `VALID_STATUS_TRANSITIONS` map exists only in client JS.
*Fix:* Add Firestore rule validating `request.resource.data.status` transitions, or route all status changes through a server-side API.

### 11-4 Low (Positive) — Server-side price re-verification, idempotency, and atomic stock decrement all well implemented in `api/create-order.js`.

---

## PASS 12 — Order Tracking

### 12-1 Low (Positive) — Order tracking endpoint well-secured
`api/track-order.js` requires both orderNumber AND email, rate-limits by IP, and returns only customer-safe fields.

---

## PASS 13 — Store Frontend & SEO

### 13-1 Medium — middleware.js `esc()` missing single-quote escaping
*File:* `middleware.js:66`
*Why:* Store names with apostrophes (e.g., "Maria's Tacos") could break meta tag attributes.
*Fix:* Add `str.replace(/'/g, '&#39;')`.

### 13-2 Medium — Client-side meta tags may override server-side SSR meta tags
*File:* `js/store-render.js:6-46`
*Why:* Social crawlers see server-injected meta; users see client-injected. They could disagree.
*Fix:* Make Edge middleware authoritative; remove client-side meta tag updates.

### 13-3 Low (Positive) — JSON-LD structured data (Store, BreadcrumbList, Product) properly injected.

### 13-4 Low (Positive) — Sitemap generation with 24h CDN caching and graceful fallback.

---

## PASS 14 — Security

### 14-1 High — CSP allows `unsafe-inline` for script-src
*File:* `vercel.json:99`
*Why:* Negates CSP's XSS protection entirely. Combined with 193 innerHTML assignments, any missed escape is directly exploitable.
*Fix:* Remove `unsafe-inline` from `script-src`. Use nonce-based CSP.

### 14-2 High — 193 innerHTML assignments across 32 JS files
Top offenders: `dashboard.js` (23), `cart-checkout.js` (15), `auth.js` (13), `dashboard-orders.js` (12), `dashboard-products.js` (12), `cart.js` (11).
*Fix:* Audit each assignment for missing `escapeHtml()`. Adopt a template approach that escapes by default.

### 14-3 Medium — Product data stored in DOM attribute as JSON string
*File:* `js/store-render.js:553`
*Why:* Unescaped HTML entities in JSON could break out of the attribute.
*Fix:* Use `encodeURIComponent(JSON.stringify(data))` or store in a JS Map.

---

## PASS 15 — AI Provider Reliability

### 15-1 High — AI timeout misalignment in ai-marketing.js
*File:* `api/ai-marketing.js` uses `timeoutMs: 30_000` with Vercel `maxDuration: 30`. Zero buffer for Firestore reads before the AI call.
*Fix:* Set to `25_000` (leave 5s for Firestore + response serialization).

### 15-2 Medium — Circuit breaker lacks true half-open state
*File:* `api/lib/ai-providers.js:97-105`
*Fix:* Add explicit `state` enum (`closed`, `open`, `half-open`) instead of manipulating failure counter.

### 15-3 Medium — Streaming doesn't handle client disconnects
*File:* `api/lib/ai-providers.js:336-365`
*Why:* If client navigates away, upstream fetch continues consuming tokens.
*Fix:* Wire `req.on('close')` to an `AbortController` to cancel the upstream fetch.

### 15-4 Medium — Poe model name "Claude-Sonnet-4.5" may be stale
*File:* `api/lib/ai-providers.js:48-53`
*Fix:* Verify model IDs against live Poe API catalog.

---

## PASS 16 — AI Content Quality

### 16-1 High — No post-generation validation of AI output structure
*Files:* `api/ai-products.js:57`, `api/ai-seo.js:59`, `api/ai-marketing.js:106`
*Why:* After `extractJson()`, only truthiness is checked. Missing required fields pass through silently. DeepSeek/Poe may not honor `json_schema` mode.
*Fix:* Validate parsed object against schema's `required` fields. Return graceful fallback if validation fails.

### 16-2 High — No content safety filtering on AI outputs
*Why:* Zero filtering on AI-generated text before returning to client or saving to Firestore.
*Fix:* Add lightweight blocklist check on output text. For robust solution, add moderation endpoint call.

### 16-3 Low (Positive) — Prompts are well-structured with clear role definitions, format instructions, bilingual support, and input sanitization.

---

## PASS 17 — AI Feature Gaps (for "100% AI-Powered" Platform)

| Gap | Severity | Current State | Recommendation |
|-----|----------|---------------|----------------|
| No AI product images | High | Products generated with `imageUrl: ""` | Integrate Unsplash/Pexels API for stock photos matched to product names |
| No real payment processing | High | Link-based only (PayPal.me, MercadoPago links) | Integrate MercadoPago Checkout API (free for LATAM) |
| No AI analytics/insights | Medium | Only raw view counts + order totals | Add AI Insights panel with periodic prompt over order history |
| No AI customer recommendations | Medium | No "related products" or "also bought" | Add content-based recommendation in product detail sheet |
| No email marketing | Medium | Only transactional emails via Resend | Add promotional email module for customer outreach |
| No AI pricing intelligence | Medium | One-time price suggestion only | Provide price benchmarking against platform aggregate data |
| Subscription/premium billing | Low | Schema exists, no implementation | Integrate Stripe Billing or MercadoPago subscriptions |
| Custom domains | Low | Stores at `store.html?id=xxx` | Add DNS/SSL management (Vercel Domains API) |
| AI inventory forecasting | Low | Basic stock field only | Add "running low" alerts based on order velocity |

---

## PASS 18 — Page Load Performance

### 18-1 High — 34 script tags on dashboard page
| Page | Local JS | CDN JS | Total scripts |
|------|----------|--------|---------------|
| dashboard.html | 27 | 7 | **34** |
| store.html | 18 | 6 | **24** |
| index.html | 14 | 5 | **19** |

*Fix:* Bundle with esbuild. Single `build` script could cut 27 requests to 3-5.

### 18-2 High — dashboard.html is 142 KB / 3,010 lines of raw HTML
*Why:* All dashboard views embedded as hidden sections. Browser parses entire DOM on load.
*Fix:* Split into separate pages or inject section HTML on tab activation.

### 18-3 Medium — Firebase uses compat SDK (not modular)
*File:* `js/firebase.js` loads `firebase-*-compat.js` v10.14.1
*Why:* Compat SDK is ~250-300KB gzipped vs ~80-100KB modular with tree-shaking.
*Fix:* Migrate to modular SDK (requires ES modules + bundler).

### 18-4 Medium — xlsx.js (500+KB) loaded on every dashboard page
*Why:* Only needed when user opens import modal. Wasted bandwidth on every load.
*Fix:* Lazy-load via dynamic `import()` or deferred script injection when import tab opens.

### 18-5 Medium — No build step whatsoever
`package.json` has only `lint`, `format`, `test`. All 53+ JS and 68+ CSS files served raw.
*Fix:* Add esbuild: `esbuild js/dashboard.js --bundle --outfile=dist/dashboard.bundle.js --minify`.

---

## PASS 19 — Service Worker & PWA

### 19-1 Medium — SW precache list missing dashboard assets
*File:* `sw.js:6-33` — only 22 files precached. Dashboard has 34 script tags alone.
*Fix:* Expand precache list or accept dashboard is online-only.

### 19-2 Medium — Precache failure silently swallowed
*File:* `sw.js:67` — `.catch(() => {})`
*Fix:* Log precache failures. Consider failing install if critical files 404.

### 19-3 Low — manifest.json missing screenshots and PNG icon fallbacks
*Fix:* Add `screenshots` array (narrow + wide). Add PNG fallbacks for broader device support.

### 19-4 Low (Positive) — Offline page functional with retry button. Good degradation.

---

## PASS 20 — Architecture

### 20-1 High — No build/bundle step
49 HTTP requests for dashboard static resources alone. All JS/CSS served raw.
*Fix:* esbuild bundling would cut requests by 80% and payload by 50%+.

### 20-2 Medium — Global namespace pollution
All frontend JS uses `window.*` globals. No ES modules, no IIFEs for encapsulation.
*Fix:* Migrate to ES modules with `type="module"` script tags.

### 20-3 Low (Positive) — Code organization is logical despite no bundler
Feature-sliced JS (`dashboard-*.js`, `store-*.js`), modular CSS directories, clear separation of concerns.

---

## Quick Wins (under 30 minutes total)

| # | Fix | Effort | Impact | File |
|---|-----|--------|--------|------|
| 1 | Add dark-mode status color token overrides | 5 min | High | `css/dark-mode.css` |
| 2 | Add `--primary-text-on-light` for yellow/lime themes | 5 min | Critical | `css/themes.css` |
| 3 | Replace `--text-2xs` with `--text-xs` on body copy | 10 min | High | 6 CSS files |
| 4 | Add `tabular-nums` to cart total selectors | 2 min | Medium | `css/store/cart.css` |
| 5 | Fix shimmer keyframe to use `translateX` | 2 min | Medium | `css/animations.css` |
| 6 | Add single-quote escaping to middleware `esc()` | 1 min | Medium | `middleware.js` |
| 7 | Set ai-marketing timeout to 25_000ms | 1 min | High | `api/ai-marketing.js` |
| 8 | Add file size limit to import | 2 min | Medium | `js/import.js` |

---

## Bigger Refactors (worth doing)

### 1. CSS Bundling (4-6 hours)
Add esbuild or a simple concatenation script. Eliminate @import waterfalls, minify output, cut dashboard from 36 CSS requests to 1-3. Expected impact: 60-70% faster CSS loading.

### 2. JS Bundling + Lazy Loading (6-8 hours)
Bundle dashboard JS into 1 file, store JS into 1 file, landing JS into 1 file. Lazy-load xlsx.js, QR lib, tutorial, AI wizard on demand. Expected impact: 80% fewer HTTP requests, 50%+ smaller initial payload.

### 3. Order State Machine Server-Side (4-6 hours)
Move `VALID_STATUS_TRANSITIONS` enforcement to a server-side API or Firestore rules. Fix bulk update and edit modal to validate transitions. Prevents data integrity violations.

### 4. AI Output Post-Validation (3-4 hours)
After every `extractJson()` call, validate against the schema's required fields. Add content safety blocklist. Prevents partial/broken data from reaching users.

### 5. AI Product Images (1-2 days)
Integrate Unsplash/Pexels API during store generation. Match product names to relevant stock photos. Single biggest visual quality improvement for generated stores.

---

## E-Commerce Completeness Scorecard

| Feature | Status | Score |
|---------|--------|-------|
| AI Store Generation | Fully implemented (one-shot + wizard) | 9/10 |
| AI Product Descriptions | Fully implemented (generate + enhance) | 8/10 |
| AI SEO | Fully implemented | 8/10 |
| AI Marketing Content | Fixed (was broken, now queries correct collection) | 7/10 |
| AI Chatbot | Fully implemented with fallback | 8/10 |
| Product Management | CRUD + import + categories | 8/10 |
| Shopping Cart | Persistent, variant-aware | 7/10 |
| Checkout Flow | 3-step with stock validation | 7/10 |
| Payment Processing | Link-based only (no API integration) | 4/10 |
| Order Management | Real-time, but state machine gaps | 6/10 |
| Notifications | Email (Resend) + Telegram | 8/10 |
| Store Themes | 11 themes (indigo now fixed) | 8/10 |
| Dark Mode | Implemented but status tokens missing | 7/10 |
| SEO & Structured Data | JSON-LD + SSR meta + sitemap | 8/10 |
| Mobile Responsive | Implemented across all pages | 7/10 |
| Security | Good foundation, XSS surface needs tightening | 6/10 |
| Performance | No bundling, excessive HTTP requests | 4/10 |
| PWA | Basic service worker, incomplete precache | 5/10 |
| AI Product Images | Not implemented | 0/10 |
| AI Analytics/Insights | Not implemented | 0/10 |

**Overall Score: 6.5/10** — Solid feature set with good AI integration, held back by performance (no bundling), security surface (innerHTML + unsafe-inline CSP), and missing AI image generation.
