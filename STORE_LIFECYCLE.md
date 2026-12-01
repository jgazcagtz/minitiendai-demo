# Store lifecycle and retention

`stores.lifecycleStatus` is the canonical lifecycle field:

- Missing or `active`: the store occupies an active store slot.
- `archived`: the store is unavailable publicly, does not occupy an active slot, and can be restored.
- `deleting`: permanent cleanup is in progress and can be retried safely.

Archiving and restoring always set the canonical publication state to `draft` (including the legacy publication booleans). A restored store must pass active count/type limits and must be published explicitly afterward.

Permanent deletion is owner/admin-only, requires an archived store, and requires the exact store name as confirmation. Cleanup removes:

- The store document and its Storage prefix (`stores/{storeId}/`).
- Top-level `products` and `categories` owned by the store.
- Store `reviews` and `coupons` subcollections.
- The store-creation notification marker.

The following records are intentionally retained as historical, accounting, delivery-debugging, or replay-protection data:

- `orders`
- `payments`
- `notification_failures`
- `_idempotency`

Cleanup runs in bounded batches. A private `_store_deletions/{storeId}` tombstone exists only while post-delete cleanup is incomplete, so the owner or an admin can retry without leaving an unauthenticated orphaned operation.
