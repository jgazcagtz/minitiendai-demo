# Isolated payment sandbox and production release

September 20, 2026 continuation: exact source `1d21084` passed 1,558 unit/API tests and 175 Chrome cases, lint and build; exact-main CI also reran and passed all 20 Firestore emulator checks. Two fresh Stripe sandbox payments and their platform fees are fully refunded, and actual recovery/replay checks passed. Same-source Mercado Pago checkout Preview is finalized and a new order is pending synthetic buyer sign-in, with stock 9/one reservation; no payment is proved. PayPal is blocked on authenticated geography. The staged application release passed exact-main CI, production READY/aliases, disabled-checkout preservation and bounded runtime/canonical-browser smoke. Positive authenticated production owner DTO coverage remains untested; overall three-provider completion is not achieved. Financial testing uses only the retained synthetic sandbox fixture, excluding PizzaGO! and all production stores. [Launch status](payment-launch-status.md) records current evidence and explicitly historical September 12–13 receipts; [implementation validation](payment-implementation-validation.md) separates local, browser and provider proof.

The provisioning record below is historical, checked September 12, 2026. The isolated Firebase sandbox and Vercel environment were provisioned, and the Firebase isolation canary passed with cleanup. The reused project is `mimetic-kit-433601-u5`, now named **MiniTiendAI Payments Sandbox**, on Spark without billing, Storage, or automatic TTL. Historical deployment IDs, environment counts and disabled-provider observations below describe initial provisioning and are superseded where the launch-status document records later receipts. Do not rerun initial environment sync as a continuation update: it defaults provider switches to false and is not the current provider configuration. Apply the production release recipe only after the current verification and sandbox gates pass, preserving the approved onboarding scope and disabled live checkout.

## Historical September 12 resources and selected project

| Resource | State |
| --- | --- |
| Vercel team | `team_J377dyMMrmOFlda51Kxwbwzj`, `jorges-projects-d707efc3`, existing Pro plan |
| Production Vercel | `ministoreai`, `prj_mno29oTn1ONM3kzAHMrfOtYbaMVX`; `.vercel/project.json` still points here |
| Sandbox Vercel | `minitiendai-payments-sandbox`, `prj_7OWADvV6z3XVxrtxqC2gIpUXtVte`; Node 24; 14 preview environment variables configured; deployment `dpl_9inVASz9jPUDE4GWGvkvxPfQGjqu` READY |
| Production Firebase | `minitiendai`, project number `252852570267` |
| Sandbox Firebase | `mimetic-kit-433601-u5`, number `998220748491`, display name `MiniTiendAI Payments Sandbox`; Spark; Web app and email/password Auth configured |
| Sandbox Firestore | `(default)`, `nam5`, Native mode, Standard edition; rules match SHA256 `f1c443a0623cd319bab34375b756e98ba0277ce4b8eccffb45b5404273f6c2c8`; all 13 composite indexes **READY** |
| Runtime credential | Dedicated `minitiendai-payments-runtime` service account with only `roles/datastore.user`; credential stored privately; no production credential copied |
| Sandbox origin | `https://sandbox.minitiendai.com` verified on Vercel and authorized in sandbox Firebase Auth; assigned to the verified preview deployment |
| DNS authority | Live NS lookup returned `ns1.vercel-dns.com` and `ns2.vercel-dns.com`; no DNS records were changed |

The original attempt to create `minitiendai-payments-sandbox` returned Google Cloud code `8` with the project-quota error recorded in [the resource receipt](payment-sandbox-resources.json). That attempt created no project. The owner then authorized reuse of an unused existing Cloud project, avoiding another project creation request. Firebase, Auth, Firestore, and a dedicated runtime credential are now provisioned in the selected project. Billing and Storage remain disabled.

The initial inventory found 17 Firebase projects with branded apps, so those were excluded. In particular, `test-54816` belongs to BrighStep AI English and has existing buckets, while `n8n-test-5157d` belongs to SecretSantaMagic and has an active user-managed service credential. Names containing “test” are not evidence that a project is unused.

Before provisioning, the selection audit found no workloads, service accounts, API keys, OAuth clients, or recent traffic in `mimetic-kit-433601-u5`. Maps backend and Sheets APIs were enabled. The older audit search remained incomplete, so reuse was based on **no observed current use**, not proven historical never-use. The pre-provisioning evidence remains in ignored `output/sandbox-mimetic-gcp-audit.json`. Current state comes from `output/payment-sandbox-{provision,auth,runtime,firestore,vercel}-status.json`; the later Auth receipt supersedes the initial provision receipt's configuration-not-found result.

At the September 12 checkpoint, production deployment `dpl_CuUzikwfspj5N3vT4SAnpJWR3wpW` was **READY** for commit `2e99bd1ee2fe433619bfd1fd83548418dd6ab64b`, with `minitiendai.com` and `www.minitiendai.com` aliases. [GitHub verification](https://github.com/jgazcagtz/ministoreai/actions/runs/34717489261) passed for that same commit. That historical production deployment retained `PAYMENT_MODE=live`, its production origin and sensitive encryption/cron secrets, with all three provider enable and live-approval flags `false`. Provider approval and transactions were unverified at that checkpoint; current evidence supersedes it in launch status.

## Historical September 12 deployed sandbox verification

Preview source commit `37376acb392543da554e8961a91b9e87633ffff3` is deployed with the generated sandbox routing file. The stable alias resolves to `dpl_9inVASz9jPUDE4GWGvkvxPfQGjqu`. All three served browser Firebase entrypoints identify the sandbox. The authenticated API canary passed 11 checks: disposable merchant sign-in, manual store creation in the sandbox database, owner-only payment status, 1% agreement, disabled test providers, private payment collection denial, and lack of production/Storage access. Cleanup removed both test users and the test store. Evidence: `output/sandbox-canary-1789248267451-a7f8f96b.json`.

The landing and email/password sign-in UI render on the stable origin. `/dashboard.html` and the Firebase Auth proxy return 200; a GET to the Stripe webhook returns its expected 405, proving public reachability. Reconciliation returns 401 without authentication and 200 with the sandbox secret, with no payments to process. `/api/health` reports Firebase ready but returns 503 because this payment-only sandbox deliberately has no AI credentials. Google sign-in, uploads, AI generation, email, and Telegram are not configured here. Provider checkout/OAuth/refund transactions were pending at that initial checkpoint; current evidence is in launch status.

## Isolation implementation

- `FIREBASE_WEB_CONFIG` contains only the six public Firebase SDK fields. The build injects it into the dashboard client, landing Auth client, and lazy storefront preview Auth client, including bundled and separately served assets.
- Preview builds require matching browser/server project IDs, a separate bucket configuration, a sandbox HTTPS origin, and test payment mode. They reject production Firebase, production buckets, and a production payment origin. Unknown hosts without injected configuration fail closed.
- The Firebase Admin runtime independently rejects a production or unspecified project in preview, mismatched credential/project IDs, and a production bucket configuration. No named database or production Auth fallback is used.
- `sync-vercel-env.mjs` now updates production only. It no longer copies production credentials into preview. Existing remote preview variables were not modified by this task.
- `sync-payment-sandbox-env.mjs` targets only the dedicated sandbox project's **preview** environment. It requires an explicit private env file, validates the approved Firebase project, copies only its whitelist, keeps provider flags false, and suppresses credential values. It does not copy production notification, AI, or payment-provider secrets.
- `prepare-payment-sandbox.mjs` prepares a separate Vercel routing file with the sandbox Firebase Auth proxy, preserved security headers, no scheduled cron, and `X-Robots-Tag: noindex, nofollow, noarchive`. It leaves production `vercel.json` unchanged.
- The same script generates private Firestore deployment configuration and a copy of the production index specification with only `ttl` properties omitted. Composite indexes and field index exemptions remain intact. Production `firebase.json`, `firestore.indexes.json`, and `firestore.rules` remain unchanged.

The source/default production SDK configuration remains valid for the production hosts and localhost. A Vercel production build without an explicit public SDK configuration must identify the existing production Vercel project; the server credential/project identity must match `minitiendai`.

## Cost and test limits

The existing Vercel Pro team permits additional projects; sandbox requests, builds, and functions share its usage billing. No new plan or paid preview-domain-suffix add-on is needed for a normal custom subdomain. [Vercel limits](https://vercel.com/docs/limits), [usage pricing](https://vercel.com/docs/pricing), [deployment addresses](https://vercel.com/docs/deployments/generated-urls).

The approved Firebase sandbox uses Spark and no billing upgrade. Auth/Firestore testing must stay within its available quotas. Cloud Storage currently requires Blaze, so upload testing is excluded and an unprovisioned sandbox bucket must fail without touching production. [Firebase plans](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans), [current Storage requirements](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024).

Automatic Firestore TTL deletion is excluded on Spark. The generated sandbox index file preserves the `_rate_limits.expiresAt` field index exemption but omits its TTL policy. Explicitly clean up synthetic test records, including expired rate-limit records, in the sandbox project after testing; expiration timestamps alone do not delete records.

Vercel scheduled cron runs on production deployments. Keep sandbox deployments in preview so the existing `PAYMENT_MODE=test` production prohibition stays intact. Invoke reconciliation explicitly with the sandbox's own `CRON_SECRET` during tests; scheduled production-cron execution is separate evidence. Never publish that secret in a command log or report. [Managing cron jobs](https://vercel.com/docs/cron-jobs/manage-cron-jobs).

## Deployment and repeatable configuration

1. Preserve the provisioned Spark project, Web app, email/password Auth, and Native Standard Firestore database. `sandbox.minitiendai.com` is already authorized in Auth. Google sign-in is not configured by the email/password setup.
2. Preserve the dedicated runtime service account's `roles/datastore.user` scope and private credential. Keep its credential and env file under ignored `.private/payment-sandbox/` with restricted local access. Test-user administration uses the authorized operator rather than granting extra runtime permissions.
3. Initial provisioning installed 14 preview variables with all providers disabled. Provider credentials and scoped onboarding/checkout configuration were added later; inspect current metadata against [launch status](payment-launch-status.md), preserving secrets and the fixture allowlist. Do not use the initial manifest as the present provider configuration. `FIREBASE_STORAGE_BUCKET=mimetic-kit-433601-u5.firebasestorage.app` remains an isolation guard; the initial setup did not provision a bucket.
4. The following bulk sync/apply commands are for initial provisioning only. They reset checkout switches and must not be used as a general continuation update. Later changes require an exact reviewed environment diff that preserves existing secrets, allowlists, onboarding and checkout state. Regenerate routing separately in the coordinated deployment checkout:

```powershell
node scripts/sync-payment-sandbox-env.mjs --env-file=.private/payment-sandbox/.env.preview.local
node scripts/sync-payment-sandbox-env.mjs --env-file=.private/payment-sandbox/.env.preview.local --apply
node scripts/prepare-payment-sandbox.mjs --write-config
```

5. Deploy Firestore rules/indexes using the generated private config and explicitly named sandbox project, then verify index readiness before creating test stores. The private config uses a relative path to its generated index file and an absolute path to the authoritative root rules, because the Firebase CLI rejects rules paths outside its config directory when expressed with `../`. Regenerate these artifacts in each checkout; do not deploy the production index file to Spark.

```powershell
node scripts/prepare-payment-sandbox.mjs --write-config
node "$env:APPDATA/npm/node_modules/firebase-tools/lib/bin/firebase.js" deploy --config .private/payment-sandbox/firebase.json --project mimetic-kit-433601-u5 --only firestore --non-interactive
```

Use only the retained synthetic owner/buyer accounts and product. Sandbox encryption/cron secrets, provider credentials, pilot allowlist and callback/webhook configuration are installed. Two fresh Stripe financial runs are closed, and Mercado Pago's intended test-user model and sandbox rollout are verified; its new financial acceptance and PayPal's authenticated geography remain outstanding. Installed credentials, account activation and a connection marked ready do not themselves prove a transaction. Preserve the historical provisioning records and encrypted versions; do not replace existing accounts unnecessarily.

```powershell
# Run inside the isolated candidate checkout after setup and coordination.
vercel link --yes --project minitiendai-payments-sandbox --scope jorges-projects-d707efc3
vercel deploy --target=preview --yes --scope jorges-projects-d707efc3
# Substitute only the successful preview URL returned by the previous command.
vercel alias set <verified-preview-url> sandbox.minitiendai.com --scope jorges-projects-d707efc3
```

Always specify `--target=preview`. On this fresh project, omitting the target selected production even without `--prod`; the isolation build guard correctly rejected deployment `dpl_DYzoRS4j4dMPKb5n2CFDNGe4RH9w` with no alias. That failed attempt is not a preview deployment or release.

7. Vercel already verifies `sandbox.minitiendai.com` and `minitiendai-payments-sandbox.vercel.app`; domain configuration reports no conflict or misconfiguration. Existing `all_except_custom_domains` deployment protection was preserved, and DNS records were unchanged. After deployment and alias assignment, verify unauthenticated provider callback/webhook access through the custom domain while preserving app authentication, CSRF checks, and payment signatures. Domain verification alone does not prove deployed endpoint reachability.
8. Verify HTTPS, Auth audience/project identity, hosted checkout, signed webhooks, duplicate events, refunds/fee refunds, failed/expired stock restoration, frozen checkout recovery, and explicit reconciliation against the isolated data. Do not promote this preview to production; live release remains a separate configuration and approval step.

## Production release sequence with payments disabled

The existing GitHub workflow `.github/workflows/verify.yml` runs Node 24, Java 21, `npm ci`, `npm run verify`, and `npm run test:rules` on pull requests and pushes to `main`. `verify` includes unit tests, lint, build, and Chrome E2E. A read-only branch-protection API request returned HTTP 403 asking for GitHub Pro/public visibility; required-check enforcement could not be confirmed. The Vercel Git deployment and GitHub verification can run concurrently, so inspect both for the exact release SHA.

Run the normal release checks when the coordinator releases the shared build/browser slot:

```powershell
npm run verify
npm run test:rules
git diff --check
node scripts/prepare-payment-production.mjs
```

Deploy the additive payment indexes **before** releasing application code. Compare remote indexes first; do not force deletion of unrelated indexes. Wait until the needed indexes report `READY` in Firestore Admin/console; an accepted deploy command alone is insufficient because index construction is asynchronous. Deploy the restrictive payment rules before any public integrated-payment endpoint is enabled. Existing manual orders must still pass their rules tests. [Firestore index deployment and status](https://firebase.google.com/docs/firestore/query-data/indexing).

```powershell
npx --yes firebase-tools@15.24.0 deploy --project minitiendai --only firestore:indexes --non-interactive
# Wait for new payment indexes to become READY, then:
npx --yes firebase-tools@15.24.0 deploy --project minitiendai --only firestore:rules --non-interactive
```

The sandbox task has not executed those production commands. It also has not modified production Storage rules. If the package runner fails with the observed `npm Invalid Version` issue, the already-authenticated installed CLI can run the same arguments through `node "$env:APPDATA/npm/node_modules/firebase-tools/lib/bin/firebase.js"`; do not change the active Firebase project.

After committing the fully verified candidate on `main`, push that exact commit and verify both release systems:

```powershell
git push origin main
gh run list --workflow verify.yml --branch main --limit 5
gh run watch <verify-run-id> --exit-status
vercel inspect <production-deployment-url> --scope jorges-projects-d707efc3
node scripts/smoke-deployment.mjs --base-url=https://minitiendai.com
```

The production `smoke-deployment.mjs` command checks generic HTTP/API/content responses, not canonical lazy-asset execution, hosted checkout, provider acceptance or financial state. Do not use it unchanged as the payment-only sandbox gate: it expects AI-ready `/api/health=200`, while this sandbox intentionally returns AI unavailable/503. Separately exercise the exact fixture `/tienda/:id` and trailing-slash route on desktop/mobile, checking JS/CSS failures, cart opening, frozen recovery and hosted handoff. Keep actual provider financial receipts distinct from mocked browser cases.

The write canary's `--expect-payments-disabled` mode is also unsuitable for the current approved Stripe-onboarding configuration: it assumes all onboarding is unavailable and POSTs connect probes. Do not turn off approved onboarding to satisfy that outdated expectation. Use separate reviewed read-only checkout/connection DTO checks; changing that script is outside this documentation update.

Confirm the deployment's Git SHA equals the pushed commit, its state is `READY`, and both production aliases match. Verify all three checkout flags false, approved onboarding preserved, manual flows supported, rules/index readiness and authenticated runtime logs. Do not promote the sandbox artifact: its Firebase project, Auth domain, secrets and payment mode are intentionally different.

Rollback application code by selecting the last verified production deployment. Keep restrictive payment rules and additive indexes unless a separately reviewed rollback specifically requires otherwise. Turning a provider flag off affects a subsequent deployment's environment; it does not prove an already-running payment or refund was cancelled.

## Local verification for this isolation patch

Firebase canary `sandbox-canary-1789247630793-544eeac3` passed all eight checks, covering synthetic email/password Auth, Firestore transactions, ownership and private-collection isolation, denied Storage access, and no production datastore read/list permission. Cleanup completed without failures: two users, one store, and 12 document delete operations. Receipt: `output/sandbox-canary-1789247630793-544eeac3.json`. Hosted application behavior and provider transactions remain separate checks.

Seven focused suites cover public configuration injection, unknown-host and mixed-project rejection, backend preview guards, strict sandbox destination/credential checks, production-only environment sync, existing Auth startup contracts, and storefront view contracts. They passed before handoff; targeted lint and `git diff --check` passed. No build, `dist` replacement, browser execution, preview deploy, or production release was performed by this sandbox subtask.
