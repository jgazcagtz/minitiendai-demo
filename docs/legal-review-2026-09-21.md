# Privacy and terms review — 21 September 2026

Updated `privacy.html`, `terms.html`, and `css/legal.css` against the current application. This records the implementation and verification limits; it is not a legal-compliance certification.

## Content aligned with the application

- AI processing names only Cerebras and DeepSeek. All features share the provider router; model IDs remain an implementation detail rather than an unnecessary promise in the public policy.
- The privacy policy now describes buyer contact/delivery data, public catalog visibility, AI instructions/history/context, Telegram notifications, WhatsApp handoff, external resources, and optional integrated payment records and encrypted seller authorizations.
- Analytics disclosure reflects the existing advanced Consent Mode behavior: the Google tag loads before consent and can send cookieless signals even after “Solo necesarias.” Consent controls measurement storage and additional usage events. The page includes a working preferences button. No analytics behavior was changed in this review.
- Export and deletion wording reflects the actual JSON export and reviewed support request. Terms no longer imply that closing an account immediately deletes it. The privacy contact also covers people without a registered account and requests to access, correct, cancel, oppose, limit use, or revoke consent.
- Terms distinguish free store creation from optional provider costs and integrated-payment commission. The current merchant agreement is 1% of the captured total after discounts, including shipping and taxes included in the charge; provider fees are additional and confirmed refunds reverse the platform commission proportionally. WhatsApp/manual links do not incur that platform commission.
- Terms explain merchant responsibilities, payment confirmation, AI review, and the dashboard help assistant's read-only role. Blanket liability and automatic-change language was narrowed to preserve applicable non-waivable rights.
- Both pages have section links, a keyboard skip link, a main landmark, visible focus, localized theme labels, readable line lengths, narrow-screen spacing, dark-mode link contrast, and print styles. Dates and copyright reflect 2026.

## Evidence in the repository

| Topic | Inspected implementation |
| --- | --- |
| Provider processing | `api/lib/ai-providers.js`, `api/dashboard-assistant.js`, `api/chatbot.js`, `api/stores/translate.js` |
| Buyer/order fields | `api/create-order.js`, `api/lib/telegram.js` |
| Export and deletion request | `api/account/export.js`, `js/dashboard-support.js`, `tests/account-data-ui.test.js` |
| Analytics and consent | `js/gtag-init.js`, `js/growth.js`, `tests/analytics-consent.test.js` |
| Integrated payments and agreement | `api/lib/payment-config.js`, `api/lib/payment-checkout.js`, `api/payments/connect.js`, `js/dashboard-payments.js` |

## Primary references checked

- [Mexico LFPDPPP, current Cámara de Diputados text](https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPDPPP.pdf): Articles 15 and 28–31 informed the review of notice content and rights-request channels. The official text identifies the reform dated 14 November 2025.
- [Mexico LFPC, current Cámara de Diputados text](https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPC.pdf): Article 1 informed the preservation of non-waivable consumer rights; Articles 7 and 7 Bis informed clarity about conditions and charges. The official text identifies the reform dated 12 December 2025.
- [Google Analytics consent-mode documentation](https://support.google.com/analytics/answer/10000067?hl=en): confirms that advanced mode can send cookieless pings while consent is denied. This does not itself establish legal permission for the site's configuration.

## Boundaries and unresolved facts

- Verified operator/company identity and business address were requested; the user expressly instructed “Omit this part.” No address, legal entity, or placeholder was invented or inserted. These omissions prevent representing this review as completion of all legal-notice requirements.
- No production deployment, provider setting, retention job, consent behavior, or cloud configuration was changed. Policy describes the inspected implementation and conditional availability rather than asserting that every optional integration is live.
- No fixed retention period, provider-training guarantee, international-transfer mechanism, or response-service guarantee was invented. Their legal/operational sufficiency depends on the actual operator and provider arrangements.
- Buyer requests can reach the existing support email; the authenticated JSON export is for the account owner, not an automated guest-order export.

## Verification

- `vitest` passed 29 checks across account-data UI, account export, analytics consent, and affiliate contracts.
- The shared build completed successfully (57 pages, build `154d91b40fb8` for the legal layout/content check).
- Real Chrome checked both pages at 320×568, 390×844, 768×1024, 1440×900, and 844×390: no horizontal document overflow, no broken in-page anchors, and all section-navigation links at least 44px high.
- Axe WCAG 2 A/AA and 2.1 AA checks returned zero violations for each page in light and dark mode at 390px (four checks). This is automated coverage, not a claim of exhaustive accessibility conformance.
- The inline privacy preferences button opened the consent panel and focused its heading; rejecting analytics persisted `false` and closed the panel. Keyboard activation of the skip link focused the main document. The terms payment link reached `#pagos` with its heading visible. Print emulation hid section navigation and used a white document background.
- Browser inspection caught a missing favicon request and an unused font preload; both legal page heads were corrected for the integration build.
- Screenshots inspected: `output/playwright/legal-privacy-mobile.png`, `output/playwright/legal-privacy-dark-mobile.png`, `output/playwright/legal-terms-dark-mobile.png`, and `output/playwright/legal-terms-desktop.png`.
