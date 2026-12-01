# Growth and merchant data contract

This contract describes the local implementation, not a production rollout. No production data, IAM, indexes, rules, or deployments were mutated during this work. Existing historical records are not backfilled or relabeled.

## Merchant reports

`GET /api/stores/report?storeId=STORE&start=2026-03-01&end=2026-08-31&timeZone=America/Mexico_City` requires the current owner's Firebase ID token (or an existing admin claim). Responses are private and must not be cached. The endpoint permits 20 requests per minute per middleware rate-limit identity.

`start` and `end` are inclusive ISO civil dates. `timeZone` is an IANA zone, defaults to UTC, and governs order selection and daily order grouping. The dashboard initially selects the browser's IANA zone. The server returns exact UTC `range.from` and `range.toExclusive`; DST days can contain 23 or 25 hours. Missing dates select the most recent 30 civil dates ending today in the requested zone. Invalid dates/zones, reversed ranges, and ranges longer than 366 dates return 400.

The report reads every retained order with a comparable Firestore `createdAt` in the requested interval, including archived orders. It pages by 250 records using the existing `orders(storeId ASC, createdAt DESC)` composite index. It is independent of the dashboard's 25-order list. A range exceeding 20,000 orders returns 413 `report_range_too_large`; it never silently publishes a truncated report. `complete: true` means this bounded query finished, not that missing historical dates, deleted orders, or payments were reconstructed. Pagination is not a historical snapshot: concurrent edits while the report runs can change the records being read.

| Field | Meaning |
| --- | --- |
| `totalOrders` / `statuses` | All selected orders, with pending, processing, completed, delivered, cancelled and other counted separately. |
| `allOrderValue` | Sum of selected order totals, including cancelled/pending orders; not revenue. |
| `completedCount` / `completedOrderValue` | Orders currently completed or delivered and the sum of their order totals. Grouping uses order creation dates, not completion/payment dates. |
| `averageCompletedOrderValue` | Completed order value divided by completed count; null when there are none. |
| `paidRevenue` | Net captured money from webhook-verified `paymentLedger` rows created in the range (statuses paid / partially_refunded / refunded, net of `refundedMinor`; `disputed` stays excluded while unresolved). With no verified ledgers in range it is `null` and `paidRevenueStatus` is `payment_confirmation_unavailable`. Order status, WhatsApp delivery, and order totals remain non-evidence. A per-currency breakdown (`paidRevenueByCurrency`) accompanies it; no exchange rate is ever invented. |
| `dailyOrders` | Creation-date counts using the requested order timezone, including zero-count dates. |
| `topProducts` | Top five products by quantity from completed/delivered orders only. |
| `recentOrders` | Ten newest selected orders, without customer contact fields. |
| `coverage.ordersWithoutComparableDate` | Store-wide retained orders excluded from timestamp comparison, independent of the requested interval. Their period cannot be inferred. |
| `coverage.deletedOrdersUnavailable` | True: permanently deleted orders are unavailable to this report. |

Views use a separate, explicit UTC contract. `stores/{storeId}/metricsDaily/{YYYY-MM-DD}` holds the server-incremented UTC day's `views`. `views.start` and `views.end` select those UTC dates even when order dates use another timezone; the dashboard labels views UTC. `views.count` is a count of recorded storefront view events, not unique people, GA sessions, or sales. The server records the store's first `metricsStartedAt` without rewriting it. Coverage is `unknown` without that marker, `partial` if measurement began after the selected UTC start, otherwise `complete` for the current instrumentation period. Missing daily documents before measurement are unknown history, not measured zero traffic. `historicalCumulativeCount` exposes the old cumulative counter separately and never substitutes for daily totals. A later instrumentation outage cannot be inferred from these documents alone.

## Publication and acquisition

`POST /api/stores/publish` accepts `{storeId, published: boolean}` with owner/admin authentication. Publishing checks an active business, name, description, an enabled order channel, and at least one available named product with a valid price and usable stock. The transaction sets the existing publication fields atomically. Repeating an already-applied target state returns `changed: false`.

New API-created stores carry `milestoneSchemaVersion: 1` and `firstPublicationStatus: not_yet_published`. Their first observed successful publication sets immutable `firstPublishedAt` and `firstPublicationStatus: observed`. Unpublishing, republishing, archiving, and restoring must preserve that first date. Existing stores without this schema retain unknown first-publication history; a later transition may label `legacy_unknown`, but must not manufacture a first historical date. Current published status is not a monthly first-publication cohort.

The server-owned optional `acquisition` field contains only consented, allowlisted growth context: `{consented: true, topic, locale, templateId?, method?}`. It contains no contact identifiers or arbitrary URL parameters. Lack of consent or context is not inferred attribution. Client rules protect acquisition, milestones, publication fields, view counters, and daily measurement records. Translation draft fields `pendingTranslations` and `translationSourceHashes` are likewise server-owned on stores/products/categories. Store source locale, enabled locales and published store translations are server-managed: creation enables only the source language, and another language requires complete translation review and atomic activation. Existing locale settings remain intact. Product/category copy remains editable through existing catalog editing; an activation review describes that catalog at activation time, not permanent completeness after future edits.

## Order and stock mutations

`POST /api/orders/mutate` requires owner/admin authentication, existing CSRF middleware, and permits 60 requests per minute. All stock/order/operation journal reads precede writes in one Firestore transaction. A product must belong to the selected store. Stock applies to integer product-level units only; unset stock remains untracked. This is not a POS, weighted-goods model, variant stock system, or payment ledger.

```json
{
  "action": "create",
  "storeId": "store-1",
  "operationKey": "order-client-generated-unique-key",
  "order": {
    "customerName": "Customer",
    "status": "pending",
    "deliveryType": "pickup",
    "items": [{"id": "product-1", "quantity": 2, "price": 15}]
  }
}
```

Create uses a deterministic server order ID scoped to user/store/operation key. Product names and product ownership come from the catalog; merchant-entered unit prices remain supported, and the server computes totals. There must be 1–100 item lines with integer quantities 1–10,000. New orders receive `creationSource: manual`, `clientOperationId`, server timestamps, `inventoryRevision: 1` and `inventoryAccounting: {version: 1, balances: {productId: reservedUnits}}`. Online checkout writes the same accounting marker in its existing stock transaction and reads its checkout idempotency record inside that transaction, so racing retries cannot reserve twice.

For updates, send `action: update`, `orderId`, the current integer `expectedRevision` (0 for an unversioned legacy record), and only the intended `order` patch. Supported fields are customer name/phone/email/address/notes, tracking carrier/number, delivery type, status, and catalog item lines. Allowed status transitions remain pending → processing/cancelled, processing → completed/cancelled, cancelled → pending; completed and delivered are terminal. A same-status metadata edit is permitted. Item edits on existing coupon/shipping/discount-priced orders return `priced_order_edit_unsupported` until their pricing can be recomputed consistently.

Reservations are reconciled as the difference between the server marker's prior balances and desired non-cancelled item quantities. Cancellation releases tracked reservations once. Reactivation and quantity increases reserve only the delta and reject insufficient stock. Metadata/status changes that do not affect reservation state do not invent a legacy marker. Product deletion or changing tracking while a balance is outstanding produces an explicit conflict, not a guessed adjustment. A stale `expectedRevision` returns 409 `order_changed`, so another tab's successful changes cannot be overwritten.

Every mutation carries a unique `operationKey`; retry an uncertain response using the *identical request*, including revision, stock decision, and confirmation. `_order_operations` durably records a fingerprint and result in the same transaction. An identical replay returns its original result with `deduplicated: true`; changing payload under the same key returns 409 `operation_conflict`. Use a fresh key for a genuinely new edit after refreshing the order. The journal has no TTL and must not be removed by a generic cleanup job: deleting it can re-enable an old manual request. The journal is server-readable only and contains no customer contact fields.

Legacy records without accounting markers require an explicit `legacyInventory` decision for a stock-affecting change: `already_deducted` means those original quantities are currently deducted from stock; `not_deducted` means no outstanding deduction exists. Without a decision the server returns 409 `legacy_inventory_decision_required`, with no writes. The decision is recorded with the authenticated actor and server date. It describes the current stock baseline, not a reconstructed event history. If the merchant cannot establish the baseline, they must leave the operation pending and reconcile their stock. No name-based product matching or inferred historical inventory backfill runs.

Permanent deletion requires an already archived order, `action: delete`, its expected revision, `confirmed: true`, `confirmation` equal to its exact order number (or ID when no number exists), and `stockDisposition`. `retain` leaves current stock unchanged and preserves known retained balances in the operation journal; it works even if a referenced product no longer exists and needs no legacy stock assumption. `restore` releases accounted quantities before deleting; a legacy order requires the same explicit baseline decision. The operation journal survives deletion, so replay cannot delete/restock twice. Existing online idempotency records are retained. Archive/restore visibility operations continue through `/api/orders/lifecycle` and have no stock effect. Its permanent-delete compatibility branch delegates to this same contract.

## Rollout and rollback

The user approved the implementation plan, including its release and rules stages. No production mutation has been performed yet. Validate the complete patch locally with unit tests, the Firestore emulator (including rules and real transaction contention), and fixture browser journeys before the authorized release. Emulator tests refuse non-local emulator hosts and do not load production credentials.

1. Confirm the existing order composite index is ready. No additional index is required for the current report query or UTC daily subcollection. Do not migrate legacy history.
2. Make the new API handlers and the matching dashboard assets available together. Smoke-test authenticated create, report, publish, cancel/reactivate, stale-revision, and exact retry behavior. Server Admin writes bypass client rules.
3. Activate the matching Firestore rules immediately in the controlled release window: deny all direct browser order writes; protect store publication/milestones/acquisition/views and translation draft fields; deny client access to mutation journals/daily metrics. Before these rules are active, a stale or malicious client can bypass the accounting contract. If rules go first, older dashboard tabs will fail their old direct writes until refreshed; choose this temporary fail-closed window over silently permitting mixed inventory writers.
4. Verify a refreshed dashboard uses the new endpoints and publication event, then monitor 4xx/5xx codes, unknown/partial coverage labels, failed legacy decisions and idempotency conflicts. Historical comparison begins only when the new markers are observed.

Rolling dashboard assets back to direct-write code while keeping restrictive rules causes write failures; rolling rules back to old order permissions breaks the inventory invariants. Prefer a forward fix or disable affected mutations while preserving restrictive rules. Retain server journals, accounting balances, revisions, acquisition and publication milestones on rollback; do not clear counters or markers to imitate an old schema. Reverting the daily-view writer stops new measurement and makes a continuous-coverage claim unsafe until that outage is explicitly accounted for. A restored historical deployment does not undo cloud data written after release, and cancelled/deleted order inventory must never be blindly replayed or backfilled.
