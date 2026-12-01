# Storefront checkout and responsive modal audit

September 9, 2026 (Mexico City). Starting production/main commit: `07cf209c5652a82efda25fe4a565251cea13dccf`. The user authorized fixes, commit/push to main, production deployment, and post-release verification.

## Confirmed defects and fixes

| Defect | Evidence and resulting change |
| --- | --- |
| Checkout Continue was below the visible contact form | At 390×844, after name and phone were filled, Continue started at y1246. Contact and confirmation now have a persistent action footer and one scrollable body. Tests require visible, hit-testable buttons without Playwright scrolling them into view. |
| Delivery-only stores hid the required address | The store auto-selected delivery while address visibility still followed the buyer's old pickup preference. Visibility and required state now follow the selected delivery method, including a first visit. |
| Payment Back label described a different destination | The existing action returns to buyer details; ES/EN/PT text now describes that destination. |
| Import navigation was clipped | At 640×400, the footer ended at y686 inside a panel ending at y392. Removing the body's 400px minimum and reserving header/footer space keeps step navigation reachable. |
| Product reviews could belong to the previous product | Slow initial review loads, delayed feature initialization, and submit refreshes could replace a newer product's reviews. View-specific request guards discard stale rendering and prevent duplicate submissions. |
| Product-sheet close/rating controls were difficult to use | The close control scrolled away, its background conflicted with dark themes, and rating targets shrank on narrow phones. Close remains reachable, rating radios retain keyboard access and 44px targets, and related-product navigation resets the sheet position/focus. |
| Returning visitors could mix new markup with old lazy assets | A regular refresh with an existing service worker retained old checkout CSS. The build now fingerprints storefront markup and lazy dependencies; local lazy asset URLs carry that fingerprint, so an old worker requests the current files without forcing a reload during checkout. |

## Coverage ledger

Three parallel reviewers inspected checkout, shared/dashboard dialogs, and public product details/reviews. The root reviewer traced public storefront delivery, cart/order registration, service-worker caching, release identity, and live browser behavior.

| Area | Evidence scope |
| --- | --- |
| Public store inventory | GET audit of all 45 sitemap store routes, representing 43 unique stores and 583 products returned by the public API; all returned 200, zero invalid returned prices. Twelve stores had empty catalogs. These are merchant content states, not fabricated products or repaired merchant data. |
| Generated layouts, themes, variants, cart, coupon and order contracts | Existing full repository Vitest and Chrome suites, plus focused regressions. Fixtures isolate writes and external providers. |
| Contact/payment/confirmation | Small phones, portrait, 390×420 reduced height, landscape, tablet/laptop and desktop; ES/EN/PT; multi-item carts, address validation, back navigation, Escape, visible action and close controls. |
| Dashboard/import and secondary modals | Synthetic authenticated dashboard; 320×568, 390×844, 640×400, 844×390 and 1280×400; scroll, footer, title/close clearance and step progression. Existing QR, auth and modal lifecycle coverage retained. |
| Reviews and product details | Deferred load/submission tests, closed/replaced sheet guards, rating accessibility and narrow/dark browser inspection. No live reviews submitted. |
| Payments and communication | Provider handoff/failure behavior covered by existing fixtures. No real payment, WhatsApp message, customer email or merchant Telegram notification is part of this audit. |

The initial unrestricted Vitest run overloaded local workers and overlapped independent builds; it was stopped. The controlled two-worker run passed. Release gates use controlled concurrency and sequential builds.

## Release verification

Local gates: 942 unit tests passed (24 environment-gated tests skipped), lint passed with six existing warnings, and the 54-page build passed. All 19 Firestore/inventory emulator tests passed. The 163-scenario Chrome run found two issues (keyboard access to the confirmation scroller and an old URL assertion); both were corrected, and all 22 affected checkout/storefront scenarios passed on the rebuilt app, covering the previously failed and unrun cases. GitHub CI runs the full suite again on the released commit.

The exact production commit/deployment and live results are recorded in the release receipt at `output/production-release-verification.json` and the completion message. This audit document is committed with the implementation so it does not require a second production release just to record its own commit ID.

## Practical limits

Browser viewport tests do not prove every physical device or software keyboard. Authenticated merchant edits use the repository's synthetic fixture. The public store census covers published stores exposed by the sitemap, not unpublished/private businesses. Existing server/client hero layout-shift behavior is outside this modal/checkout patch. Passing the verified scenarios is not a claim that every possible configuration or third-party payment settlement is perfect.
