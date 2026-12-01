# Landing creation, dashboard, storefront and legal refinement

## Changes

- Landing creation now loads its local form independently of Firebase authentication, Firestore and third-party sanitizer downloads. Each loader has a bounded timeout and retry path, reuses in-flight scripts, and preserves dependency order without placing unrelated runtimes in a shared blocking script queue.
- Create and login controls expose loading feedback. The most recent action wins when requests overlap. Generation validates the idea before signup; cancelling signup retains the idea. Edits made while authentication loads carry through to signup, and generation reads the latest WhatsApp number once access is ready. Anonymous visitors carrying a guide/template intent see signup instead of bouncing through the guarded dashboard.
- The creator has an accessible recovery message inside the dialog, a persistent header/close control, readable title contrast, normal-height contact input and compact mobile examples. Consent controls yield visually to active dialogs and return afterward without changing the saved preference.
- Dashboard navigation hides closed mobile links from keyboard traversal, traps focus while open, restores focus when dismissed, closes cleanly at desktop breakpoints, and provides visible 44px SVG navigation controls. Short screens scroll the drawer as a whole.
- Store Studio clears removed preview fields and keeps suggested-design selection consistent with the actual color, preset and layout. Mobile menu products retain a native Details action. Clearing storefront filters restores category keyboard state, accessible labeling and search focus; result counts are announced.
- Privacy and terms now describe the current AI providers, optional payment fees, order/contact data, analytics Consent Mode, export/manual deletion requests and consumer rights. Landing ES/EN/PT consent and FAQ text matches the actual analytics behavior. Legal pages have section navigation, keyboard skip links, responsive/dark styles and print styles.

## Verification

- Unit/contract checks: 1,586 verified passes across the full run and focused reruns. The first full run passed 1,581 tests and exposed two old dashboard source-shape assertions. Those assertions now exercise the shared close helper; all six dashboard sidebar/motion tests passed. Three additional regressions cover edits during authentication and in-flight generation; all 53 tests in the three affected files passed. Another 45 tests are explicitly gated on live-provider or emulator environments.
- Creator fault-injection browser checks: ES 390x844, EN dark 1280x720, PT 320x568 and ES landscape 844x390 open and focus the form with the Firebase CDN request deliberately held, without Firestore or sanitizer requests. Each passes WCAG 2/2.1 A/AA Axe checks and restores focus with Escape. Header/close-control geometry remains intact before and after scrolling to Generate. A separate anonymous flow verifies signup, preserved session intent, empty-idea validation and cancellation without losing the draft. Final visual inspection also corrected the clipped Portuguese selector by stacking its label on screens up to 360px.
- Dashboard shell: nine Chrome fixture behavior groups pass with no console errors or merchant writes; light/dark and short-screen captures inspected.
- Storefront/Studio: 40 focused unit tests and all 15 existing browser scenarios pass, including mobile/tablet/desktop/short height, five storefront layouts, keyboard filters, Details, cart/checkout, forced colors and representative accessibility checks.
- Legal pages: both pages checked at 320x568, 390x844, 768x1024, 1440x900 and 844x390. No horizontal overflow or broken section links; navigation targets at least 44px. Four light/dark Axe runs returned zero violations. Consent preferences, keyboard navigation and print behavior checked.
- Integrated browser suite: 185 of 188 scenarios passed in the full run. The remaining failures were a test selector matching both runtime-status regions, a 48-viewport product-options matrix exceeding its shared timeout, and a hosted-payment choice timeout under machine load. The selector now targets the intended landing region. A single-worker run on build `daab627c9197` passed all 16 selected creator/authentication, product-options and hosted-payment scenarios, including all three original failures. All 188 scenarios are therefore verified across the full run and focused rerun; the original full run was not entirely green. The subsequent narrow-phone selector CSS adjustment was checked with the four-viewport creator probe.
- Final build: all 57 pages generated successfully, build `8a591e9973b0`. This includes the non-shrinking creator header, narrow-phone language selector and final authentication/draft race fixes.
- ESLint: zero errors, six existing cross-script global warnings.

## Evidence and boundaries

- Full unit run: output/ux-refinement-unit-2026-09-21.log.
- Creator browser probes: output/ux-creator-browser-2026-09-21.log and output/ux-creator-final-browser-2026-09-21.log; screenshots under output/playwright/creator-*.png.
- Integrated browser suite: output/ux-refinement-browser-2026-09-21.log.
- Final focused browser run: output/ux-refinement-final-browser-2026-09-21.log; final build: output/ux-refinement-final-build-2026-09-21.log.
- Storefront/Studio run: output/ux-store-refinement-browser-2026-09-21.log.
- Legal details and authoritative references: [legal-review-2026-09-21.md](legal-review-2026-09-21.md).
- Operator identity/address omitted at the user's request. This is an implementation/content review, not a claim that every legal notice requirement is satisfied.
- Browser account/store/order state is synthetic; public live landing inspection is read-only. No actual signup, merchant write, order, payment or external message was submitted. Existing AI provider configuration remains Cerebras gpt-oss-120b followed by DeepSeek deepseek-flash.
- Local changes only. No commit, push or deployment performed.
