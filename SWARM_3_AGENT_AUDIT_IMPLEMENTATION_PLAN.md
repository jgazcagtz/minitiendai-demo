# MiniStoreAI — 3-Agent End-to-End Audit & Implementation Plan

Date: August 23, 2026  
Scope: `C:\Users\gasca\Downloads\breakingmxnewsagent\breakingmx-main\ministoreai`

## Deliverable 1 — Risk Register (ranked)

### 1) P1 — Security policy drift across API route handlers
- **Files/symbols**: route matrix report in [API_ROUTE_POLICY_MATRIX.md](C:/Users/gasca/Downloads/breakingmxnewsagent/breakingmx-main/ministoreai/API_ROUTE_POLICY_MATRIX.md); examples in `api/create-order.js:177`, `api/stores/create.js:177`, `api/storefront.js:53`, `api/track-order.js:39`.
- **Confidence**: High.
- **Impact**: Medium-high security/consistency risk: different request composition logic (CORS/CSRF/auth/rate) across endpoints increases chance of unreviewed exceptions and hard-to-audit trust assumptions.
- **Reproduction / simulation**:  
  1. Run `node scripts/audit-route-policy.mjs`.  
  2. Compare per-route fields for CORS/CSRF/rate in `/api/*` handlers.
- **Minimal safe fix**: Formalize and enforce `enforceApiPolicy()` usage and route-level policy constants for every endpoint (auth-optional/required + rate profile).
- **Owner**: Security agent + API agent.
- **ETA**: 1–2 days.

### 2) P1 — Deployment smoke checks couldn’t validate non-2xx structured failures (implemented fix now in progress)
- **Files/symbols**: `scripts/smoke-deployment.mjs:1-31` (`expectJsonResponse`) and `scripts/smoke-deployment.mjs` checks for `/api/track-order` and `/api/storefront`.
- **Confidence**: High (code-level bug confirmed).
- **Impact**: Medium. Deployment checks could silently miss broken negative-path behavior and structured error contracts for public endpoints.
- **Reproduction / simulation**:  
  1. Call `/api/track-order?orderNumber=PED-UNKNOWN...` (404 expected).  
  2. Previous check logic incorrectly required HTTP 2xx before payload parse.
- **Minimal safe fix**: Added explicit `expectedStatus` in smoke helper; keep structured error checks in release gate.
- **Owner**: Security/Release agent.
- **ETA**: 0.5 day (already patched locally).
- **Status**: Implemented in this pass.

### 3) P2 — Runtime telemetry not yet centralized (console-only security events)
- **Files/symbols**: `api/lib/auth-middleware.js:84, 139, 166, 305, 341` (`logSecurityEvent`, enforcement points).
- **Confidence**: High.
- **Impact**: Low-Medium operational confidence risk: incidents/rejections are emitted only to stdout and are not consistently shipped to structured telemetry.
- **Reproduction / simulation**: trigger denied CORS or CSRF and observe logs.
- **Minimal safe fix**: Add request sink abstraction (console + optional async sink/env-gated backend) with redaction and route policy tags.
- **Owner**: Security + Platform/Release.
- **ETA**: 1 day.

### 4) P2 — Idempotency state cleanup is manual and drift-prone
- **Files/symbols**: `api/create-order.js` and `api/stores/create.js` use `_idempotency`; rules contain `_idempotency` as server-write only (`firestore.rules:262-266`).
- **Confidence**: Medium.
- **Impact**: Data growth risk + possible stale key leakage; operational pressure on storage and slower scans over time.
- **Reproduction / simulation**: repeated idempotency-driven retries for create flows over long periods.
- **Minimal safe fix**: enforce TTL on `_idempotency.createdAt` in Firestore and add a retention monitor.
- **Owner**: API + Backend data.
- **ETA**: 1 day.

### 5) P3 — Policy audit script includes non-route libs and misses explicit policy details for dynamic rate configs
- **Files/symbols**: `scripts/audit-route-policy.mjs` and report `API_ROUTE_POLICY_MATRIX.md`.
- **Confidence**: High.
- **Impact**: Medium for governance: noisy or incomplete evidence can hide regressions in API handler policy contracts.
- **Reproduction / simulation**: run script and notice `/api/lib/*` rows and `chatbot` row with `rate: ? / window?` due indirect options.
- **Minimal safe fix**: filter scan to HTTP handlers and require route-local policy declaration exported from each endpoint.
- **Owner**: Platform + API.
- **ETA**: 0.5–1 day.

## Deliverable 2 — Implementation Ticket List (ordered by dependency / blast radius)

1. **[P1] Route policy hardening (core API enforcement)**
   - Standardize endpoint prelude to `enforceApiPolicy(...)` in all `/api/*.js` handlers.
   - Add `policyName`, `requireAuth`, `checkCsrfToken`, `rateLimit` per endpoint in a single map.
   - Update all handlers currently using ad-hoc middleware order.

2. **[P1] Add contract tests for security matrix**
   - Create tests for representative routes from each trust class (public/auth-required/auth-optional/admin).
   - Assertions: unknown-origin denied, CSRF token required on protected mutating methods, rate-limit header/retry behavior, request-id present.
   - Gate by matrix generator output.

3. **[P2] Fix and harden smoke gates**
   - Keep updated in `scripts/smoke-deployment.mjs` (already supports expected non-2xx responses).
   - Add `/api/storefront?` negative and `/api/track-order` unknown-number checks in CI.
   - Add route-level check for `sitemap` XML root and `robots` disallow policy.

4. **[P2] Centralize security event telemetry**
- Keep `console.warn` as fallback; add optional async structured emitter behind env gate.
   - Ensure every denied request emits `{event, policy, route, method, requestId, requestOrigin, ip}`.

5. **[P2] Idempotency lifecycle hardening**
   - Add Firestore TTL index for `_idempotency.createdAt`.
   - Add cleanup metrics/alert if idempotency collection growth crosses threshold.

6. **[P3] Route compliance matrix quality**
   - Restrict `scripts/audit-route-policy.mjs` to `api/**/*.js` excluding `api/lib`.
   - Update script to detect helper-defined rate limits (like `rateOpts` in `api/chatbot.js`) from endpoint-level config map.
   - Persist matrix artifact as build/release evidence.

## Deliverable 3 — Pre-merge Validation Checklist (Pass/Fail Gates)

### Security/Governance Gate
- **Pass**: `node scripts/audit-route-policy.mjs` succeeds.
- **Pass**: No `? / window?` rate entries unless explicitly justified in policy metadata.
- **Pass**: `api/lib/auth-middleware.js` endpoints enforce expected policy (CORS/CSRF/auth/rate) per matrix.

### API Behavioral Gate
- **Pass**: targeted API tests for route classes:
  - `POST /api/create-order` duplicate + malformed payload + unknown `orderNumber` tracking path.
  - `POST /api/storefront`, `GET /api/storefront` with missing id.
  - `GET /api/track-order` unknown + missing identifiers.
  - `GET /api/health` contract.
- **Pass**: CSRF bypass or trust-level mismatch tests cover auth-optional and auth-required routes.

### Frontend/Runtime Gate
- **Pass**: smoke deployment checks:
  - `node scripts/smoke-deployment.mjs --base-url=<environment_url>`
  - includes negative-path checks added in script.
- **Pass**: at least one desktop + one mobile width smoke walkthrough for:
  - storefront rendering (`/store.html`),
  - create flow,
  - checkout modal/error states,
  - order lookup.

### Release Gate
- **Pass**: `npm run build`.
- **Pass**: `npm run test` (or explicit subset if full suite too slow).
- **Pass**: no open high-severity findings in this register.

## Notes
- This plan assumes existing stack stays unchanged (Vercel + Firebase + Node endpoints + vanilla frontend).
- Keep releases out of `main` and production rollout until this checklist is fully green.
- No schema migrations or Firebase rule changes are included in this pass; they are intentionally kept to follow-up execution tickets.
