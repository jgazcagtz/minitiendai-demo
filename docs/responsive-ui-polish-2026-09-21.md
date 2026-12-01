# Responsive UX/UI polish — 2026-09-21

Scope: the main landing page, merchant dashboard and creation/design tools, generated storefronts, and verification of every current AI feature family. Changes preserve the static HTML/CSS/JavaScript stack and the existing design registry. Existing uncommitted content, prompt and SEO edits were retained.

## What changed

| Surface | User-visible improvements |
| --- | --- |
| Landing, ES/EN/PT | Compact numbered steps and feature cards on phones; coherent guide cards; wrapping demo caption; accessible footer links and keyboard focus; anchor headings clear the actual sticky-header height; short screens retain room for content and floating panels can scroll. The compact analytics banner keeps the creation CTA visible at 390×844 with both consent choices accessible. Removed obsolete consent-panel styling. |
| Dashboard and Store Studio | Fixed previous-step contact fields leaking into later steps, compressed progress labels, and oversized mobile method cards. Compact business options, swatches, preset cards, overview statistics and footer controls. Entire preview cards accept taps while retaining native keyboard buttons. The assistant launcher no longer covers open dialogs. |
| Design preview | Mobile and desktop controls now render actual 390px and 1280px iframe viewports scaled to available space. Preview height adapts to the screen. Improved dark surfaces and ES/EN/PT labels/descriptions, with plain-language preview guidance. |
| Generated storefront | Product details have a separate scrollable body and persistent purchase footer, accessible quantity limits, theme-aware stock labels and a visible close control. Customer list view takes precedence over all five merchant compositions, with correct pressed state. Product photo size hints match rendered cards. Decorative card borders no longer intercept clicks. |
| Store preview resilience | Business details use the renderer's escaped, URL-normalized templates without depending on a remote sanitizer to interpret those trusted templates. Missing CDN access no longer displays literal markup. Removed details are cleared when preview data changes. Hostile text and URL handling were independently reviewed and exercised in regression coverage. |
| AI | Fixed output-budget loss from DeepSeek's default thinking mode, preserved schema instructions for JSON-only providers, continued fallback after empty responses, and repaired empty/trailing-frame streaming handling and circuit tracking. |

## Verification

- Final unit/contract suite: **1,566 passed**, across **134 passing files**. **45 tests skipped** by their explicit live-provider/emulator environment gates; they are not counted as passes.
- Full application build: **57 pages built successfully**, final local build `cfaf16686ac4`.
- ESLint: **0 errors**, with **6 existing cross-script global warnings** in `js/cart-checkout.js` and `js/dashboard.js`.
- `git diff --check`: passed.
- **All 188 unique Chrome scenarios verified across the full run and targeted reruns.** The full run recorded 181 passes, one incorrect fixture expectation, and six dependent cases that did not run. AI demo previews intentionally strip phone numbers; the new resilience test incorrectly expected phone-dependent badges. Its fixture was corrected without changing application behavior, then the complete 11-case storefront suite passed, including all six previously blocked cases.
- After the final analytics-banner refinement, **52/52 landing checks passed** on the final build, including all responsive locale/theme combinations, no-JavaScript behavior and explicit consent. The 390×844 cases assert that the banner does not cover the primary CTA.

Browser coverage includes widths from 320px to 1440px, an additional 1280×720 laptop viewport, short landscape screens, ES/EN/PT, light/dark, keyboard navigation, reduced motion, forced colors and representative Axe accessibility checks. Existing suites exercise dashboard creation/editing/modals, AI interfaces, storefront layouts/search/details/cart, checkout, localization, media/cache behavior and auth recovery. Merchant state and orders in these suites are synthetic fixtures.

The separate [AI verification report](ai-ux-verification-2026-09-21.md) records **20 passing live feature tests**, comprising **25 actual DeepSeek requests and one actual Openverse request** through real application handlers with in-memory auth/quota/database dependencies. It includes every current AI caller family and repeat instructions.

## Evidence and boundaries

- Unit evidence: `output/ux-unit-verification-2026-09-21.log`.
- Browser evidence: `output/ux-browser-verification-2026-09-21.log`, `output/ux-landing-final-2026-09-21.log`, and screenshots under `output/playwright/`. The final storefront rerun passed all 11 cases in 1.4 minutes, using `output/playwright/storefront-final-results`.
- Visually reviewed final captures include `output/playwright/storefront-final-sheet-mobile.png`, `output/playwright/studio-design-768x1024-en.png`, and `output/playwright/gallery/landing-390x844-es-light-viewport.png`. Dashboard captures use synthetic fixtures; external icon/font assets may be stubbed by that harness.
- Lint evidence: `output/ux-lint-verification-2026-09-21.log`.
- Live AI evidence: `output/ai-live-features-fixed-2026-09-21.log`.
- Poe's fallback returned HTTP 402 insufficient quota; Cerebras had no local key. DeepSeek completed all tested AI feature families. Account settings were not changed.
- These checks establish local rendered behavior, fixtures and real provider responses. They do not establish production deployment, actual merchant persistence or authenticated production browser-to-provider completion.
- No commit, push, deployment, real merchant write, order submission, payment or external message was performed.
