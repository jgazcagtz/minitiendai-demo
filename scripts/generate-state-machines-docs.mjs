// Generates docs/state-machines.md + docs/state-machines.json from the
// canonical declarations in js/state-machines.js (+ lifecycle/publication
// modules). Run: npm run docs:state-machines — commit the generated files.
// A contract test (tests/state-machines-contract.test.js) fails when the
// checked-in docs drift from the declarations, so docs cannot rot silently.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Classic scripts: loading them attaches their frozen APIs to globalThis.
await import('../js/state-machines.js');
await import('../js/store-lifecycle.js');
await import('../js/store-publication.js');

const machines = globalThis.MiniTiendAIStateMachines;

// Machines that remain implicit (2026-11 audit) — mapped here so agents and
// developers get one navigable inventory even where no canonical module
// exists yet. Each entry: where state lives and who writes it.
const IMPLICIT_INVENTORY = [
  { machine: 'Order archive/restore/delete', field: 'orders.orderLifecycleStatus + hard delete', writers: 'api/orders/lifecycle.js, api/lib/order-inventory.js' },
  { machine: 'Payment ledger shadow states', field: 'paymentLedger.inventoryState/couponState + review flags + pendingRefund', writers: 'api/lib/payment-state.js (webhook + cron)' },
  { machine: 'Payment connection', field: 'paymentConnections.status (ready|requirements_due|onboarding|disconnected) + enabled/mode', writers: 'api/payments/callback.js, api/lib/payment-providers.js' },
  { machine: 'Storefront checkout steps', field: 'DOM modal chain + checkout-action-status dataset', writers: 'js/cart-checkout.js, js/cart.js' },
  { machine: 'Hosted-payment attempt recovery', field: 'localStorage ministore:payment-attempt / order-key / last-order', writers: 'js/cart.js, js/store-payment-resume.js, js/store-tracking.js' },
  { machine: 'Notification exactly-once', field: 'orders.notificationsSentAt + notification_failures + _notifications.status', writers: 'api/lib/order-notifications.js, api/notify.js' },
  { machine: 'AI fact-review gate', field: 'stores.aiReview.factsConfirmed + products.priceStatus', writers: 'api/stores/review.js, api/stores/create.js, js/ai-assistant.js' },
  { machine: 'Custom domain', field: 'custom_domains.status (11 states) + stores.customDomainStatus mirror', writers: 'api/lib/custom-domain-service.js' },
  { machine: 'Duplicate active-name uniqueness', field: 'normalized name key among owner active stores', writers: 'api/stores/create.js, api/stores/rename.js (client fallback check in js/dashboard.js)' },
  { machine: 'QA firebreak', field: '.test email domain × project identity', writers: 'js/qa-firebreak.js (shared), api/lib/qa-firebreak.js, api/lib/auth-middleware.js' },
  { machine: 'Studio creation-modal steps', field: 'data-studio-step DOM + draft.step 1..4', writers: 'js/dashboard-business.js, js/store-studio.js' },
  { machine: 'StoreCraft wizard conversation', field: 'wizardState (client) + step payloads (server)', writers: 'js/ai-wizard-ui.js, api/ai-wizard.js' },
  { machine: 'AI generation pipeline', field: 'client flags (isGenerating/stageReached/reviewMode) + stateless endpoints', writers: 'js/ai-assistant.js, api/generate-store.js, api/lib/ai-providers.js (cascade + circuit breaker)' },
  { machine: 'postAuthIntent continuation', field: 'sessionStorage.postAuthIntent (10-min TTL)', writers: 'js/growth.js, js/landing-runtime.js, js/app-routing.js, js/dashboard.js' },
  { machine: 'Durable creation draft + preview', field: 'localStorage creation-draft:v2 + sessionStorage ai-store-preview:v1', writers: 'js/store-studio.js, js/ai-assistant.js, js/store.js' },
  { machine: 'Auth session-ticket handoff', field: 'auth_tickets docs (mint/redeem/expired) + ?st URL + signout relay flags', writers: 'api/auth/ticket.js, api/auth/redeem.js, js/app-routing.js' },
  { machine: 'Push opt-in', field: 'localStorage flags + Notification.permission + fcmTokens docs', writers: 'js/push-notifications.js, api/lib/push.js' },
  { machine: 'Analytics consent', field: 'localStorage minitiendai_cookies_accepted + region defaults', writers: 'js/gtag-init.js, js/auth.js' },
  { machine: 'Service-worker update', field: 'SW registration states + cache eras + __swUpdateAccepted', writers: 'sw.js, js/sw-register.js, js/dashboard-feature-loader.js (mtrecovery)' },
  { machine: 'Storefront assistant turn', field: 'localStorage chat history + sending lock + SSE transport states', writers: 'js/store-chatbot.js, api/chatbot.js' },
  { machine: 'Async UI reads', field: 'skeleton/empty/error per section + operationState on modals', writers: 'js/dashboard.js, js/dashboard-realtime.js, js/error-handler.js' },
  { machine: 'Image upload', field: 'pendingUploadedImageUrl dataset + immutable Storage paths', writers: 'js/dashboard-products.js, js/dashboard.js' },
  { machine: 'Dashboard overview stage', field: 'derived: lifecycle × publication × catalog size', writers: 'js/dashboard.js (deriveStoreStage)' },
  { machine: 'Admin cleanup', field: 'dry-run/apply modes + archivedReason/cleanupBatch audit fields', writers: 'scripts/admin_cleanup_stores.js, scripts/lib/store-cleanup.mjs' }
];

const manifest = machines.getManifest();
const json = JSON.stringify(manifest, null, 2) + '\n';

function table(rows, header) {
  const head = `| ${header.join(' | ')} |`;
  const sep = `| ${header.map(() => '---').join(' | ')} |`;
  const body = rows.map(row => `| ${row.join(' | ')} |`).join('\n');
  return [head, sep, body].join('\n');
}

const orderRows = manifest.machines.orderFulfillment.states
  .map(state => [state, state === 'pending' ? '(creation)' : JSON.stringify(manifest.machines.orderFulfillment.transitions[state]),
    manifest.machines.orderFulfillment.terminal.includes(state) ? 'yes' : 'no',
    manifest.machines.orderFulfillment.i18nKeys[state]]);

const paymentRows = manifest.machines.paymentLedger.states
  .map(state => [state,
    manifest.machines.paymentLedger.buyerProcessed.includes(state) ? 'yes' : 'no',
    manifest.machines.paymentLedger.buyerResettable.includes(state) ? 'yes' : 'no',
    manifest.machines.paymentLedger.refundable.includes(state) ? 'yes' : 'no']);

const md = `# MiniTiendAI state machines

Single map of every lifecycle/state machine in the app — for developers, and for AI agents working on this repo. Canonical declarations live in code; this file is **generated** (\`npm run docs:state-machines\`) and pinned by \`tests/state-machines-contract.test.js\`. Never hand-edit the tables below.

## Rules of the road

1. A status vocabulary, transition table, or status set used by more than one file is declared **once** in \`js/state-machines.js\` (or its own module: \`js/store-lifecycle.js\`, \`js/store-publication.js\`) and imported everywhere else — client pages load the script tag; the API imports \`api/lib/state-machines.js\`.
2. Readers derive (labels, filters, badges, button visibility). Writers guard (reject transitions not in the table, fail closed).
3. Never invent a status string at a call site. If a state is missing, add it to the declaration and regenerate this doc.

## Order fulfillment — \`orders.status\`

${table(orderRows, ['state', 'allowed transitions', 'terminal', 'i18n key'])}

Label fallbacks: es/en/pt in \`js/state-machines.js\` (\`ORDER_STATUS_FALLBACK_LABELS\`). \`delivered\` is terminal with no dashboard-offered inbound edge (manual creation only) — but it is a real state and MUST stay in every label map, filter, CSV export, and admin table.

## Payment status — \`paymentLedger.status\` (mirrored to \`orders.paymentStatus\`)

${table(paymentRows, ['state', 'buyer "processed" copy', 'buyer may reset attempt / new order', 'merchant refund form'])}

\`unverified\` (orders mirror only) means **manual verification required** — never render it as "not reported". \`succeeded\` is a refund-response word, never a ledger status.

## Store lifecycle — \`stores.lifecycleStatus\`

States: active | archived | deleting (declared in \`js/store-lifecycle.js\`; unknown values fail closed to archived). \`deleted\` exists only as an API response string; deletion cleanup tombstones live in \`_store_deletions\`.

## Store publication — \`stores.publicationStatus\`

States: draft | published (declared in \`js/store-publication.js\`). \`deployed\`/\`published\` booleans are legacy mirrors — writers must use \`createPublicationUpdate\` (mirrors all three); readers must resolve via \`getStorePublicationStatus\`, never read a single field.

## StoreCraft wizard steps

Domain 1..4; completion is step 4 + \`type: 'generation_complete'\` (no phantom step 5).

## Remaining (still implicit) machines — inventory

Mapped by the 2026-11 state-machine audit. Until a machine gets its own declaration, this table is the map: where the state lives, who writes it.

${table(IMPLICIT_INVENTORY.map(m => [m.machine, m.field, m.writers]), ['machine', 'state carrier', 'writers'])}

## Machine-readable manifest

See \`state-machines.json\` next to this file (same content as above, structured).
`;

await mkdir(resolve(root, 'docs'), { recursive: true });
await writeFile(resolve(root, 'docs/state-machines.json'), json, 'utf8');
await writeFile(resolve(root, 'docs/state-machines.md'), md, 'utf8');
console.log('docs/state-machines.{md,json} regenerated');
