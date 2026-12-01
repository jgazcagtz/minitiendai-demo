# MiniTiendAI traffic evidence — September 12, 2026

Monthly unique visitors could not be verified through the available API/CLI access. Do not enter a fabricated number, zero, or a database account/store count in a partner application.

## Property identity verified today

An authenticated, read-only Firebase Management API request to `projects/minitiendai/analyticsDetails` returned HTTP 200 using the existing Firebase CLI account. It linked:

| Identifier | Verified value |
| --- | --- |
| Firebase project | `minitiendai` / `252852570267` |
| GA4 property | `494988676`, display name `minitiendai` |
| Analytics account | `326754046` |
| Web stream | `11415737441` |
| Measurement ID | `G-EHLZFT8NY9` |

The measurement ID matches `js/gtag-init.js`. The current implementation loads Google Analytics only after optional analytics consent, so collected Analytics users/sessions must be described with that coverage limitation.

Open the verified [GA4 property](https://analytics.google.com/analytics/web/#/p494988676/reports/intelligenthome) or [Search Console domain property](https://search.google.com/search-console?resource_id=sc-domain%3Aminitiendai.com).

## Current retrieval results

| Read operation on September 12 | Result |
| --- | --- |
| Firebase-linked Analytics property, existing Firebase CLI account | HTTP 200; property identity verified above |
| Same Firebase Analytics-details request, repository service account | HTTP 403, caller lacks permission |
| Search Console inspection of `sc-domain:minitiendai.com`, repository service account | HTTP 403: Search Console API disabled/not previously used in project `252852570267` |
| Analytics Admin API account summaries, repository service account | HTTP 403 `SERVICE_DISABLED` |
| Analytics Data API report for property `494988676`, repository service account | HTTP 403 `SERVICE_DISABLED` |
| Gmail search restricted to MiniTiendAI Google/Search Console reports, August 1–September 12 | No matching monthly report found |
| Existing Chrome session through browser automation | Browser inventory available; opening/selecting the traffic tab timed out, then returned `Debugger unattached`. No analytics report was rendered or read |

The attempted GA4 report requested **August 1–31, 2026**, with `totalUsers`, `activeUsers`, `sessions`, and `screenPageViews`, filtered to hostnames `minitiendai.com` and `www.minitiendai.com`. It returned an access error, not a report with zero values. No GA4 reporting permission conclusion can be drawn beyond the disabled-API error.

No APIs were enabled, IAM/Analytics permissions changed, messages sent, or partner applications submitted during this check. Existing credentials were not copied into this document.

## Historical repository baseline, not refreshed metrics

The existing [SEO growth operations record](seo-growth-operations.md) labels its baseline March–August 2026 and records the following August figures:

| Metric | Recorded August 2026 figure | Qualification |
| --- | ---: | --- |
| Google Search clicks | 38 | Search clicks, not unique visitors |
| Google Search impressions | 782 | Search-result impressions, not website visits |
| GA4 sessions | 8 | Sessions, not users; the record explicitly flags collection/hostname concerns |

These figures were read from the repository today; they were **not independently re-fetched from the providers today**. The same record notes a discrepancy between August sessions and Google clicks, unverified hostname filtering in the historical baseline, and a new production-acquisition comparison configured in September. Do not portray this historical sample as a reliable count of all monthly website visitors.

## Remaining evidence needed

Read or export August 1–31 (or another explicitly named complete period) from the verified GA4 property, with the production hostname filter. Record the metric label exactly, the property timezone, the date range, retrieval date, and any sampling/thresholding or consent coverage notes. `totalUsers` or `activeUsers` can be reported under its exact GA4 label; neither should be silently substituted for sessions or Search Console clicks.

The existing signed-in browser is the least disruptive route. An API route would require separately authorized enablement of the Google Analytics Data API and a credential already granted suitable read access to this property; Search Console likewise requires its API plus property permission. Firebase project access alone is not proof of Analytics reporting access.

API references: [Firebase Analytics details](https://firebase.google.com/docs/reference/firebase-management/rest/v1beta1/projects/getAnalyticsDetails), [GA4 runReport](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runReport), [Search Console Search Analytics query](https://developers.google.com/webmaster-tools/v1/searchanalytics/query).
