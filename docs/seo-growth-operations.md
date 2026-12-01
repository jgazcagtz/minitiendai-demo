# MiniTiendAI SEO/GEO growth operations

This release keeps the static HTML/CSS/JavaScript, Firebase and Vercel stack. Spanish, English and Portuguese ship each concept together. Grocery means packaged-product online ordering, catalog, stock and pickup/delivery. Hardware-store content covers product specifications, sales units and confirmed orders. POS hardware, accounting and fractional-weight checkout are outside scope.

Content and allowance guidance reviewed against repository source on September 21, 2026. Dated analytics and release records below remain historical observations, not refreshed provider measurements.

## Baseline: March–August 2026

| Month | Google clicks | Google impressions | Retained registrations |
| --- | ---: | ---: | ---: |
| March | 18 | 44 | 27 |
| April | 25 | 91 | 34 |
| May | 26 | 102 | 54 |
| June | 4 | 276 | 13 |
| July | 7 | 490 | 7 |
| August | 38 | 782 | 35 |
| Total | 118 | 1785 | 170 |

All 118 Google clicks landed on the homepage. Registrations are currently retained accounts across all channels, not SEO conversions. Of those 170 accounts, 110 currently own a store and 25 own a currently published store. These proportions do not establish historical funnel conversion rates. GA4 recorded 608 sessions, including 111 Organic Search sessions; its August breakdown had 8 sessions despite 38 Google clicks. The 57 Vercel referrals and unverified hostname filtering require a new clean baseline. AI-labelled sessions (70) and the AI Assistant channel (11) differ; neither represents verified citations or customers. The original blog launched August 25–26 and the indexing report was dated August 27.

## Acquisition and measurement contract

- `content_cta_click` carries an allowlisted topic, template, method and ES/EN/PT locale through the existing 10-minute `postAuthIntent` contract.
- `store_creation_started` is an attempt; `store_created` occurs after API persistence. `store_published` occurs only on the first observed publication of a new milestone-aware store. Local dedupe keys stay out of GA4.
- `store_shared`, `add_to_cart`, `begin_checkout`, `order_created` and `order_channel_open` distinguish shopper actions from persisted orders. An opened payment/WhatsApp channel is not payment revenue.
- `order_received` is **implemented** (js/dashboard-realtime.js: owner dashboard open when the order lands) — its near-zero GA4 counts reflect that firing condition, not a dead allowlist entry. Verified 2026-11-16; kept, not removed.
- `purchase` (with `value`) is **server-only**, emitted through the GA4 Measurement Protocol at the first webhook-verified captured-money transition of a `paymentLedger` (api/lib/ga4-measurement.js; requires `GA4_MP_API_SECRET` and `VERCEL_ENV=production`). Server events are session-less by design: they report verified revenue, not traffic attribution. The browser never emits `purchase`.
- Optional events require consent. Measurement reality (js/gtag-init.js): the Google tag loads for **every** visitor — not only after acceptance — under Consent Mode v2 region-scoped defaults (cookieless pings where opt-in laws apply, cookies elsewhere); only decorative framed previews stay measurement-free. Granting consent flips `analytics_storage`; a stored rejection plus the documented `ga-disable` flag disables collection on withdrawal. `acquisition_entry` is the sole pre-consent event. Functional starter choice survives without analytics consent.
- `surface` separates platform, workspace and merchant activity. `environment` distinguishes production, Vercel preview and other hosts. `source`/`medium` preserve sanitized original labels; `acquisition_channel=ai_assistant` is a derived referral classification, not a claim of citation.
- Optional persisted `acquisition` holds only consented topic, locale, method and template. It excludes arbitrary UTM text, URLs, names, contact details and AI prompts. No historical attribution is backfilled.

In GA4, create event-scoped dimensions for `locale`, `surface`, `environment`, `topic`, `entry_topic`, `template_id`, `acquisition_channel`, `source` and `medium`. Mark `store_published` as the primary key event and `store_created`/`order_created` as supporting events. Keep standard source/medium intact. Segment acquisition to minitiendai.com, platform→workspace, and production; keep merchant commerce and preview traffic separate. Verify stream enhanced-measurement settings: outbound URLs and form interactions must not capture checkout/contact details. Disable automatic form interactions and outbound clicks if enabled, retaining explicit allowlisted events. Record the actual configuration date and collection coverage; custom dimensions are not retroactive.

Acceptance-rate correction when reading the funnel: because the tag loads cookieless for everyone, GA4 sessions include visitors who never granted analytics storage, while consented-only events undercount against that base. Before comparing funnel steps, compute the acceptance rate per locale and surface as consented sessions ÷ total sessions for the same period, then either segment both numerator and denominator to consented sessions or divide pre-consent-exposed step counts by that acceptance rate. A dropping funnel step is a consent artifact until acceptance is ruled out; record the measured rate and the correction applied next to every funnel reading.

Official references: [Google tag privacy controls](https://developers.google.com/tag-platform/security/guides/privacy), [enhanced measurement settings](https://support.google.com/analytics/answer/9216061), [Google AI search guidance](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide).

## Content review

The blog now has ten concepts, each in Spanish, English and Portuguese. Hardware-store catalogs, WhatsApp stock confirmation and local delivery/pickup join the earlier seven concepts. Grocery and hardware solution pages and localized help hubs provide matching destinations; the grocery demo remains available. Hardware CTAs use the editable `hardware` template, not an unsupported demo route. The cost worksheet runs in browser JavaScript with user-entered values; it estimates contribution, not demand, tax treatment or guaranteed profit. Existing guides own broad intents; avoid duplicate pages for keyword variants.

Review screenshots against the generated product, test every CTA, verify the free allowance (any two active businesses: two online stores, two digital menus or one of each) and optional registrar/payment-provider costs, then update editorial review dates only for substantive review. Active drafts occupy a slot; archived or deleting businesses do not. Existing admin and multiple-store entitlements retain their exceptions. AI usage limits are separate from business capacity: never describe generation, descriptions or SEO requests as unlimited. The current capacity source is `api/lib/store-limits.js`; AI endpoints enforce their own request-rate limits. Translation operates in resumable batches with at most 25 entities and 30,000 source characters per batch. Activating a reviewed catalog is atomic and bounded to 400 entities (store included); larger catalogs receive an explicit limit without partial publication. Prices, IDs and stock are excluded from translation changes.

## Release and discovery checks

1. Run unit, lint, build, generated desktop/mobile journeys and focused Firestore emulator tests. No production order creation is needed for automated testing.
2. Record previous deployment and exact Git SHA. The starting production deployment was `dpl_9jDD5akix5qEw9Dp77tLUDfs4w58`, SHA `025629bf558d0eecdd9971ec4e8388bccf5d92ec`.
3. Release server/client behavior before tightening the corresponding Firestore client-write rules; deploy rules separately after server API verification. See `growth-data-contract.md` for compatibility/rollback.
4. Verify exact deployed SHA, public blog/solution/help/homepage routes, anonymous merchant initial HTML, canonical/alternate metadata, protected drafts and API authentication.
5. Submit the live validated sitemap to Google and to the verified Bing property. Submission does not prove indexing. Inspect representative locale, article, solution and merchant canonical URLs; classify redirects, duplicates and intentional exclusions individually.

Google sitemap submission completed through the verified browser property on September 5, 2026. Search Console showed "Correcto", a same-day last read and 67 discovered URLs. This confirms successful sitemap processing, not indexing of every URL. The submitted URL will continue to serve the expanded sitemap after deployment.

`node scripts/seo-discovery.mjs --env-file=.env.local` is an optional API inspection helper. The service-account path currently returns 403 because Search Console API is disabled in its project. Browser submission succeeded after reconnecting Chrome; no new IAM permissions or API enablement were needed.

GA4 configuration on September 5, 2026 (Mexico City): automatic outbound-click and form-interaction measurement were disabled and saved. All nine event-scoped custom dimensions listed above were saved and verified. `store_published`, `store_created` and `order_created` were registered as code-emitted key events, counted per event, with no assigned default monetary value. First-publication deduplication remains in the application; new-merchant deduplication remains in the cohort report. The existing `purchase` configuration was preserved.

The saved GA4 comparison **Growth - production acquisition** requires `environment` containing `production`, hostname exactly `minitiendai.com`, and `surface` not containing `merchant`. The application allowlists the production/preview/other environment and platform/workspace/merchant surface labels. Text matching allows the comparison to be configured before the new custom-dimension values arrive. This comparison keeps original source/medium reporting and historical data intact; it does not delete excluded traffic. New dimensions and key-event configuration do not backfill historical coverage.

The Bing property for `https://minitiendai.com/` was imported from the existing Search Console connection. Only this property was selected. After the browser connection recovered, `https://minitiendai.com/sitemap.xml` was explicitly submitted and its row verified as **Processing**, with one known sitemap and no reported errors. Bing displayed September 6, 2026 (UTC); the local configuration date was September 5. Processing is not proof of crawl completion or indexing. Repeated browser attachment failures were resolved by a fresh tab; no new IAM permissions or API enablement were needed.

## Reviews at 28, 56 and 84 days after release

Use `node scripts/growth-report.mjs --env-file=.env.local --start=YYYY-MM-DD --end=YYYY-MM-DD` for an aggregate UTC cohort report. Primary outcome: new retained accounts that published a first usable store with an observed milestone. Supporting outcomes: first non-cancelled persisted orders and time to publication. Report each language independently; do not invent attribution for unknown data.

At each checkpoint record:

- GSC/Bing indexed canonical URLs, impressions, clicks, query mix and landing pages, split by locale and topic. Include date range and report freshness.
- GA4 consent/hostname coverage, qualified platform sessions and content-assisted activation, separating AI referrals from organic traffic and citations.
- Available Google Generative AI and Bing citation/topic reports, including coverage limitations.
- Changes implemented, observed outcomes and one next prioritized experiment per language. Avoid promises of ranking or causality from a small sample.

Run a fixed question set in the same search/AI surfaces, recording date, locale, market, prompt, cited URL and a screenshot or response excerpt separately from referral sessions. Use these six intent groups translated naturally into ES/EN/PT: free online store limits; how to create an online store; what an online-store platform provides; choosing products and estimating margin; launching first online sales; packaged grocery online ordering with stock and pickup/delivery. Preserve the question wording across checkpoints and log engine availability or sign-in restrictions. Do not treat the Bing screenshot suggestions as measured demand.
