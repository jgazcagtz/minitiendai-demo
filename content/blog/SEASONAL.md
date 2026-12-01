# Seasonal content operations

Operational checklist for dated, event-driven posts. Reviewed 2026-11-20
against `content/blog/*.json`. Numbers below come from the posts themselves
and AMVO's published editions; refresh them at each checkpoint instead of
carrying them forward.

## Current state (2026-11-20)

- **El Buen Fin 2026 is over.** The edition ran **November 13–17, 2026**
  (five days; free merchant registration closed November 12), per
  `buen-fin-2026-sales-figures.json`. All four Buen Fin posts are now
  expired-event content and must not ship as-is to a new edition:
  - `buen-fin-2026-guide` (published/updated 2026-10-05)
  - `buen-fin-2026-prep-checklist` (2026-10-18)
  - `buen-fin-2026-sales-figures` (2026-10-18)
  - `buen-fin-2026-whatsapp-offers` (2026-10-18)
- **Christmas is the next seasonal window**: `christmas-gift-sales.json`
  (published 2026-10-05, all three locales) is live. The effective selling
  window runs through December 24, 2026, but delivery/pickup cutoffs land
  earlier — review the post's cutoff advice before December 1.
- The pre-event sales figure quoted in the figures post (219 mil millones de
  pesos, AMVO) refers to the previous edition's result. Replace it with the
  official 2026 figure once AMVO publishes it; until then label it
  explicitly as the prior edition.

## Post-event checklist (run within 7 days after each event)

1. Replace pre-event estimates in the figures post with official results
   (AMVO for Buen Fin; note the source and publication date). If official
   numbers are not out yet, keep the prior-edition label — never present
   last edition's result as this edition's.
2. Mark what actually expired: dates, registration deadlines, and
   edition-specific offers in the guide, checklist, and offers posts.
3. Decide per post: **refresh for the next edition** (bump `updatedAt`,
   keep `publishedAt`), **retire** (remove from `relatedIds`, stop
   interlinking), or **generalize** (strip the edition year into evergreen
   advice under a new id). Do not leave an expired edition dated as current.
4. Sweep `relatedIds` in both directions so live posts stop recommending
   expired ones (each post's `relatedIds` must reference existing ids in all
   locales).
5. Re-run the build and verify the seasonal slugs still resolve in es/en/pt
   with their canonical URLs intact before the next sitemap submission.

## Next-edition rules

- **Buen Fin 2027**: dates are set by AMVO mid-year; do not publish a
  guessed window. Prepare the refreshed posts once the official dates land,
  at least 4 weeks before the event (the 2026 prep window of early October
  worked; registration historically closes ~2 weeks before).
- **Christmas 2026**: the live post is evergreen-seasonal; review its
  product suggestions and cutoffs each November.
- New seasonal events get: one guide, one action post maximum per concept —
  duplicate keyword variants split performance (see
  `docs/seo-growth-operations.md` content review).

## reviewedAt rules

- `publishedAt` never changes after publication.
- `updatedAt` bumps on **any** content change (it feeds the sitemap
  `lastmod`); `reviewedAt` bumps only on a **substantive editorial review**
  (numbers verified, advice still correct) — not on rebuilds, links, or
  formatting. `reviewedAt` is optional and must be `YYYY-MM-DD` when
  present (validated by `api/lib/blog-content.js`).
- An expired-event post that stays live with stale numbers is a factual
  error: either refresh and bump both dates, or retire it. Bumping only
  `reviewedAt` without touching stale figures is forbidden.
