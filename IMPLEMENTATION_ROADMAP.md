# CompanyHub / TenantFlow — Detailed Implementation Roadmap

## Purpose

This is the working plan for completing the API-only multi-tenant SaaS backend while learning the engineering concepts behind each feature. Work follows dependencies. Each feature is implemented in small steps, verified, reviewed for security and failure behavior, and only then marked complete.

## Architecture

CompanyHub (repository name TenantFlow) uses Node.js, Express, MongoDB, and Mongoose.

- A central MongoDB registry stores tenant identity, status, and each server-generated tenant database name.
- Each tenant has a separate MongoDB database for users, roles, sessions, and future business records.
- Protected requests verify an access token, resolve the active tenant from trusted registry data, load the active tenant user, authorize the action, then use tenant-bound models.
- The client never chooses a database, supplies authoritative permissions, or controls invoice totals, plan entitlements, or payment status.
- Future billing uses Stripe checkout and signature-verified, idempotent webhooks.

**Core invariant:** a protected request can access only the tenant database and records tied to its verified identity and central registry mapping.

## Current repository status

Present in source:

- Express app, server entry point, MongoDB connection, and Zod-based configuration validation.
- Tenant registration validation, route, controller, and service.
- Tenant database lookup using the central registry and connection-bound model factories.
- Tenant provisioning states, built-in role seeding, and first-admin password hashing.
- Login, access JWTs, refresh-token cookie, token rotation/replay handling, and logout.
- Authentication, tenant-resolution, and user-resolution middleware.
- GET /api/v1/users/me.
- Four test files covering registration rate limiting, tenant provisioning, auth refresh behavior, and auth cookies.
- Docker Compose MongoDB configured as a single-node replica set.

Missing or incomplete:

- Graceful-shutdown helper exists but is not registered by server startup.
- Central 404/error responses, request IDs, and structured request logs are absent.
- Permission catalogue and role seeding exist, but src/middleware/authorize.js is empty.
- User/role management beyond current-user lookup is absent.
- Customers, invoices, plans, subscriptions, payments, Stripe, health checks, metrics, audit logs, backups, migrations, and deployment procedures are absent.
- Existing tests have not been run in this assessment. Test status is unverified.
- The implementation plan's current-state notes are stale in places; inspect code before assuming a feature is missing.

## Progress states

Use these states for every task:

- **Not Started** — no implementation work.
- **In Progress** — actively implementing or reviewing.
- **Implemented** — code exists; verification or review remains.
- **Tested** — focused checks passed; security and failure behavior still need review.
- **Completed** — code, verification, documentation, and review criteria all pass.

Each session starts with the current phase, completed work, remaining work, and one exact task. Teach the needed concepts, let the learner write the first attempt when practical, review with hints, verify, and update the tracker. Never call code complete solely because it compiles.

## Phase overview

| Phase | Focus | Current state |
|---|---|---|
| 0 | Reliable startup, shutdown, and API errors | In Progress |
| 1 | Registration contract and safe failures | Implemented; verification pending |
| 2 | Provisioning and first administrator | Implemented; verification pending |
| 3 | Login and refresh-token sessions | Implemented; verification pending |
| 4 | Tenant/user context on protected routes | Partial |
| 5 | RBAC enforcement | Not Started |
| 6 | User and role administration | Not Started beyond GET current user |
| 7 | Customer management | Not Started |
| 8 | Invoices and financial rules | Not Started |
| 9 | Plans and subscription state | Not Started |
| 10 | Stripe checkout and webhooks | Not Started |
| 11 | Operations and production readiness | Not Started |
| 12 | Release verification | Partial foundation; suite not verified |

**Dependency order:** close baseline reliability gaps; verify onboarding and auth; complete the protected-request boundary; enforce RBAC; build user/role APIs; customers before invoices; plans/subscriptions before Stripe; operations and release gates last.

---

## Phase 0 — Reliable baseline

**Goal:** predictable startup/shutdown and safe, consistent API errors.

**Concepts:** Node process signals, Express HTTP server, middleware order, error middleware, 404 fallback, configuration validation, safe logs.

### Small tasks

0.1. In src/server.js, retain the HTTP server returned by app.listen and pass it to the existing helper in src/config/shutdown.js.

0.2. Start the service and stop with Ctrl+C. Confirm the listener closes and MongoDB disconnects. Check SIGTERM where the environment supports it.

0.3. Add a final not-found handler after all routers. Return the documented JSON error shape for unknown routes.

0.4. Add centralized Express error middleware after the not-found handler. Map known validation, conflict, authentication, and server failures to safe status codes. Hide stacks and internals in production responses.

0.5. Confirm async controller errors reach the shared handler. Map duplicate database keys to safe conflicts without leaking MongoDB details.

0.6. Review src/config/env.js against actual app settings. Validate NODE_ENV and CLIENT_ORIGIN as appropriate; retain distinct strong JWT secrets; never log secret values.

0.7. Add request IDs and safe structured logs for route, outcome, and duration. Redact authorization headers, cookies, passwords, tokens, and payment secrets.

0.8. Expand README.md with Node requirements, install/start commands, Mongo replica-set setup, environment variables, API scope, endpoints, and test instructions.

### Verification and exit criteria

- Valid configuration starts; invalid configuration stops with a safe, actionable message.
- SIGINT/SIGTERM close the HTTP server and database cleanly.
- Unknown routes return stable JSON 404 responses.
- Known and unexpected errors follow the documented safe shape.
- Request IDs correlate responses and server logs.
- A new developer can follow README setup instructions.

**State:** In Progress. The first task is 0.1, wiring graceful shutdown.

---

## Phase 1 — Tenant registration

**Goal:** accept one clear registration contract and never discard owner information.

**Current implementation:** the route validates name, slug, and owner; controller passes them to service and provisioning. Duplicate/error behavior and end-to-end verification remain.

**Concepts:** request validation, normalization, unique indexes, duplicate-key errors, safe responses.

### Small tasks

1.1. Trace the existing request through schema, controller, service, and provisioning. Record actual request and response fields.

1.2. Decide whether the API keeps name/slug or adopts companyName/tenantSlug. Document one contract; do not rename just to match an old example.

1.3. Review strict schema behavior, trimming, lowercase normalization, length limits, email validation, and bcrypt password byte limit. Ensure validation errors never echo passwords.

1.4. Confirm database name, status, IDs, roles, and password hashes are server-generated or internal-only.

1.5. Ensure central tenant slug uniqueness is backed by a unique database index, including concurrent registration attempts.

1.6. Map duplicate-slug errors to HTTP 409 through the shared handler. Return only safe tenant details.

1.7. Document valid, invalid, duplicate, rate-limited, and provisioning-failure examples.

### Verification and exit criteria

Valid input creates a tenant and forwards owner data. Invalid data returns 400; duplicate slug returns 409. Unknown fields and privileged values are rejected. Responses expose no password, hash, or database name. Rate limiting is exercised and its multi-instance limitation documented.

**State:** Implemented; verification pending.

---

## Phase 2 — Tenant provisioning and first administrator

**Goal:** create tenant indexes, system roles, and exactly one initial admin with recoverable failures.

**Concepts:** workflow orchestration, idempotency, MongoDB indexes, password hashing, tenant-bound models, partial failure.

### Small tasks

2.1. Draw and explain the provisioning sequence: registry record, tenant database, indexes, roles, first admin, active status.

2.2. Define legal provisioning states and transitions. A tenant becomes active only after every required setup step succeeds.

2.3. Make role seeding safe to repeat. Repeated provisioning must not create duplicate built-in roles.

2.4. Review the existing-admin path. A retry must recognize only the intended registered owner and must not elevate an unrelated user.

2.5. Initialize all tenant indexes, including unique user email and role key. Ensure refresh-token indexes are initialized reliably.

2.6. Verify bcrypt storage and safe projections: only passwordHash is persisted; normal queries and responses do not expose it.

2.7. Keep failure metadata bounded and internal. Never store credentials in error metadata or public responses.

2.8. Define the retry boundary. If retry is operator-only, document the operational procedure instead of exposing an unauthenticated endpoint.

2.9. Verify tenant database selection always uses the central Tenant record, never request-supplied database names.

### Verification and exit criteria

A new tenant has the required indexes, roles, and one owner/admin. A forced failure leaves a retryable non-active tenant. Retry completes without duplicates or privilege escalation. Tenant models use the correct tenant connection.

**State:** Implemented; integration test exists but needs MONGODB_TEST_URI and has not been run here.

---

## Phase 3 — Authentication and sessions

**Goal:** short-lived access JWTs and revocable rotating refresh tokens.

**Concepts:** password hashing, JWT signature versus decoding, claims, cookies, CSRF, rotation, replay detection, MongoDB transactions.

### Small tasks

3.1. Trace login from tenant slug lookup through active tenant, tenant DB, normalized email, active user, bcrypt comparison, and token issuance.

3.2. Keep failed-login responses generic so callers cannot infer whether tenant, email, or password was wrong.

3.3. Verify JWT algorithm allow-list, signature, issuer, audience, expiry, subject, tenant ID, and token type. Never trust decoded-but-unverified claims.

3.4. Keep access tokens short-lived and limited to necessary identity claims. Explain that token payloads are readable.

3.5. Verify refresh cookie flags: HttpOnly, Secure in production, SameSite, narrow path, expiry, and credentialed CORS origin. Refresh tokens must not appear in JSON.

3.6. Verify token hashes at rest, atomic rotation, old-token revocation, and replay behavior on a Mongo replica set.

3.7. Document logout: refresh session is revoked; already-issued access tokens remain usable until expiry unless explicit revocation is added.

3.8. Add password reset and invitation acceptance only after the base session flow passes. Use random, single-use, expiring tokens and store hashes.

### Verification and exit criteria

Valid active credentials issue the expected access token and cookie. Invalid, inactive, expired, tampered, and wrong-audience cases fail safely. Refresh rotates once; replay is rejected. Logout revokes and clears the cookie. No credentials or tokens are logged.

**State:** Implemented; auth tests exist but are unverified.

---

## Phase 4 — Protected tenant and user context

**Goal:** make every protected route use trusted tenant and user context.

**Concepts:** middleware order, verified identity, central registry lookup, tenant-bound models, fail-closed behavior.

### Small tasks

4.1. Document the route order: authenticate -> resolveTenant -> resolveUser -> authorize -> validate -> handler.

4.2. Review authenticate: accept expected Bearer format, verify all JWT claims, attach only minimal req.auth.

4.3. Review resolveTenant: use only verified tenant ID, re-read active registry state, attach req.tenant and req.tenantDb.

4.4. Review resolveUser: load the active user from that tenant DB and attach only safe fields.

4.5. Require future modules to build models from req.tenantDb. Never query tenant data through global models.

4.6. Fail closed for inactive/missing tenant, missing user, invalid IDs, or tenant DB outage. Never fall back to a different database.

4.7. Use a shared route-composition pattern if helpful, while keeping middleware order visible.

4.8. Create two-tenant tests that alter tenant values in body, query, header, and URL and prove they cannot change the authenticated context.

### Verification and exit criteria

GET /api/v1/users/me returns only the current tenant user. Request-supplied tenant values cannot switch databases. Inactive users/tenants are denied. Database failures do not fall back.

**State:** Partial; current-user endpoint is the reference route.

---

## Phase 5 — RBAC enforcement

**Goal:** enforce tenant role permissions on every protected action.

**Current implementation:** permission strings and built-in role seeding exist. src/middleware/authorize.js is empty.

**Concepts:** authentication versus authorization, least privilege, role-permission mapping, 401 versus 403, stale permission data.

### Small tasks

5.1. Review the canonical permission catalogue. Add descriptions and owning module; defer permissions with no designed endpoint.

5.2. Review built-in roles and permission matrix. Keep tenant admin separate from platform administration.

5.3. Implement authorize(permission): require resolved user/tenant context, load the user's roles in the tenant DB, and check the required permission.

5.4. Return 401 for missing/invalid identity and 403 for authenticated users without permission. Route database errors to shared handling.

5.5. Never trust client-supplied permissions or long-lived permission claims. If caching is added later, define TTL and invalidation.

5.6. Prevent role assignment from granting authority the caller does not possess. Protect system roles from tenant mutation.

5.7. Add audit events for role changes and sensitive actions.

5.8. Test allow, deny, missing role, deleted role, cross-tenant role ID, and system-role protection.

### Verification and exit criteria

Each protected action declares a permission. Permission cannot cross tenant boundaries or be manufactured by request data. System roles and platform boundary are protected. RBAC checks pass.

**State:** Not Started. Next major security feature after Phase 0 and auth/context verification.

---

## Phase 6 — User and role administration

**Goal:** manage tenant-local users and roles without leaking credentials or enabling privilege escalation.

**Concepts:** CRUD APIs, projections, pagination, deactivation, invitations, assignment rules, last-admin protection.

### Role tasks

6.1. Define role request/response schemas for name, key, and permissions.
6.2. Implement tenant-scoped list/get/create/update/deactivate service methods.
6.3. Allow only permission keys in the canonical catalogue.
6.4. Protect built-in system roles and handle duplicate role keys.
6.5. Apply roles.* authorization to each endpoint.
6.6. Test CRUD, invalid permissions, duplicate keys, system-role mutation, and tenant isolation.

### User tasks

6.7. Define list/create/update/deactivate contracts with bounded page size, stable sort, and safe fields.
6.8. Implement tenant-scoped listing and detail lookup.
6.9. Implement update/deactivation with normalized email and duplicate handling. Avoid unrestricted body-to-model assignment.
6.10. Protect the last active company administrator or define a recovery procedure.
6.11. Create invitations with random tokens, hashed storage, expiry, intended tenant/email/role, and one-time use.
6.12. Implement invitation acceptance and password setup when delivery behavior is designed.
6.13. Test role limits, duplicate email, inactive users, invitation expiry/replay, and last-admin rules.

### Verification and exit criteria

All operations are tenant-scoped and permission-checked. Passwords and invitation secrets never appear in responses/logs. Users cannot grant higher authority than permitted. Pagination and projections are bounded and safe.

**State:** Not Started beyond GET current user.

---

## Phase 7 — Customer management

**Goal:** tenant-scoped customer CRUD with safe search, pagination, and archive behavior.

**Concepts:** schema design, normalization, indexes, allow-listed filters, object-level authorization, soft deletion.

### Small tasks

7.1. Choose required fields and minimize sensitive customer data.
7.2. Create a tenant-bound Customer model and only business-justified unique indexes.
7.3. Add strict Zod create/patch/list schemas; reject unknown fields and Mongo query operators.
7.4. Implement create/list/get/update/archive service methods.
7.5. Add routes and controllers with customer permissions and tenant context.
7.6. Add stable sorting, bounded pagination, and allow-listed search.
7.7. Return no data for unknown or inaccessible IDs; never use a global model.
7.8. Test CRUD, validation, duplicates, archive, pagination, and cross-tenant IDs.

### Verification and exit criteria

Each operation requires auth, tenant context, and permission. Cross-tenant IDs cannot be read or mutated. Filters cannot inject Mongo operators. Archive and retention behavior are documented.

**State:** Not Started.

---

## Phase 8 — Invoices and financial rules

**Goal:** invoice management with server-computed money and explicit state changes.

**Concepts:** integer minor units or Decimal128, rounding, immutable snapshots, state machines, concurrency, auditability.

### Small tasks

8.1. Decide currency, precision, tax/discount rules, due dates, and allowed states before schema work.
8.2. Choose a safe money representation; do not use floating-point totals.
8.3. Create tenant-bound Invoice schema with customer reference, line items, totals, currency, status, and audit fields.
8.4. Validate quantities/prices and calculate totals on the server.
8.5. Confirm the referenced customer belongs to the same tenant.
8.6. Implement draft CRUD with permissions and pagination.
8.7. Define issue/send/void/pay transitions as explicit service operations.
8.8. Decide whether issued invoices are immutable or require amendments/credit notes.
8.9. Test rounding, negative/oversized inputs, illegal transitions, concurrent updates, and cross-tenant customer references.

### Verification and exit criteria

Totals are deterministic and server-calculated. Ownership is enforced for invoices and customers. State transitions are auditable and invalid transitions fail safely.

**State:** Not Started.

---

## Phase 9 — Plans and subscription state

**Goal:** define plans and tenant subscription lifecycle before taking payment.

**Concepts:** entitlements, subscription state machine, price versions, grace periods, platform versus tenant roles.

### Small tasks

9.1. Decide where global plans live and who can administer them.
9.2. Define plan key/version, features, limits, interval, currency, price, and active state.
9.3. Define allowed subscription states and transitions.
9.4. Store plan/price snapshots so later edits do not rewrite historical agreements.
9.5. Add tenant subscription service and protected read/update endpoints.
9.6. Define entitlement checks and behavior during grace, delinquency, cancellation, and expiry.
9.7. Separate platform plan administration from tenant roles.
9.8. Test transitions, date boundaries, upgrades/downgrades, cancellation, and tenant isolation.

### Verification and exit criteria

Subscription state is server-controlled. Historical terms remain interpretable. Platform and tenant permissions are distinct. Entitlement behavior is documented.

**State:** Not Started.

---

## Phase 10 — Stripe checkout and webhooks

**Goal:** accept payment without trusting client prices or webhook delivery order.

**Concepts:** provider APIs, signature verification, idempotency, durable processing, retries, raw request bodies, eventual consistency.

### Small tasks

10.1. Consult current Stripe documentation during implementation for current SDK, API version, and webhook requirements.
10.2. Add validated billing configuration and separate test/live secrets.
10.3. Create checkout sessions from server-approved plans and prices.
10.4. Persist provider customer/subscription IDs with tenant association and suitable uniqueness constraints.
10.5. Configure raw-body handling for the webhook route without weakening other JSON routes.
10.6. Verify signatures before processing; reject invalid signatures safely.
10.7. Persist provider event ID and processing state; make duplicate delivery idempotent.
10.8. Handle retries, out-of-order events, and recoverable failures.
10.9. Update subscription/payment state according to provider event semantics.
10.10. Redact secrets and payment information; audit sensitive changes.
10.11. Test bad signature, duplicate event, retry, out-of-order event, unknown tenant, and test-mode checkout outcomes.

### Verification and exit criteria

Checkout uses server-approved pricing. Invalid signatures cannot change state. Duplicate events produce one durable outcome. Retries and event ordering are recoverable.

**State:** Not Started; depends on Phase 9 decisions and current provider documentation.

---

## Phase 11 — Operations and production readiness

**Goal:** operate, monitor, restore, and safely update the service and tenant databases.

**Concepts:** readiness versus liveness, observability, connection pools, scaling, backup/restore, migrations, secret rotation, rollback.

### Small tasks

11.1. Add liveness/readiness endpoints without exposing secrets or tenant data.
11.2. Add structured logs with request IDs, route, status, duration, and safe identifiers.
11.3. Add metrics for latency/errors, database pools, tenant selection, auth failures, authorization denials, and webhook retries.
11.4. Bound cached tenant connection growth; document pool/timeouts and lifecycle policy.
11.5. Review body-size limits, security headers, CORS, proxy trust, TLS, and rate limits.
11.6. Define tenant backup, restore, export, retention, archive, and permanent deletion. Practice a restore.
11.7. Define versioned, repeatable tenant database/index migrations and recovery from interrupted rollout.
11.8. Document deployment, scaling assumptions, secret storage, and rollback.
11.9. Define JWT, database, and Stripe secret rotation.
11.10. Add dependency update and vulnerability review to release procedures.

### Verification and exit criteria

Health signals distinguish process from database readiness. Logs/metrics aid diagnosis without sensitive data. Restore has been practiced. Migrations are recoverable. Connection/scaling behavior and deployment rollback are documented.

**State:** Not Started.

---

## Phase 12 — Release verification

**Goal:** verify feature, integration, isolation, failure, and operational behavior.

**Concepts:** test pyramid, disposable databases, fixtures, security testing, deterministic checks, release gates.

### Small tasks

12.1. Map existing tests to requirements and identify skipped cases.
12.2. Add unit checks for validators, JWT claims, permission logic, invoice calculations, and state transitions.
12.3. Add integration checks for models, indexes, provisioning, auth, middleware composition, and routes.
12.4. Add two-tenant security checks for reads, writes, nested references, roles, tenant switching, and guessed IDs.
12.5. Add failure checks for MongoDB outage, partial provisioning, duplicate registration, transaction errors, invalid webhooks, duplicates, and provider outage.
12.6. Add bounded load checks for pagination, auth, tenant connection growth, and webhook bursts.
12.7. Ensure disposable tenant and registry databases are cleaned even when checks fail.
12.8. Create a repeatable release checklist with supported Node/Mongo versions and required configuration.
12.9. Review API docs, setup docs, known limitations, and tracker state.

### Release gates

- Registration creates exactly one initial administrator and handles duplicates safely.
- Passwords and refresh-token hashes are handled safely; secrets are never returned or logged.
- JWT validation checks signature, algorithm, issuer, audience, expiry, and claims.
- Protected routes resolve tenant/user from verified identity and registry data.
- Business endpoints enforce permission and ownership.
- Cross-tenant attempts reveal no records and mutate nothing.
- Financial totals and subscription states are server-controlled.
- Webhook signatures and idempotency are verified.
- Errors are safe and correlated by request ID.
- Backup, restore, migrations, deployment, rollback, and secret rotation are documented.
- Required checks pass; intentional skips have explicit reasons.

**State:** Partial foundation; full release suite not verified.

---

## Current tracker

| Work item | State | Next evidence needed |
|---|---|---|
| Express/MongoDB foundation | Implemented | Baseline startup review |
| Graceful shutdown | In Progress | Wire in server.js and verify signals |
| Central errors, 404, request IDs | Not Started | Implement Phase 0 |
| Tenant registration | Implemented | Verify duplicates, errors, safe response |
| Tenant provisioning | Implemented | Run Mongo-backed integration test; review retry safety |
| Authentication/session | Implemented | Run auth tests and review cookie/token behavior |
| Tenant/user request context | Partial | Two-tenant isolation checks |
| RBAC | Not Started | Implement authorize middleware and tests |
| User/role management | Not Started | CRUD and invitation flows |
| Customers/invoices | Not Started | Implement in dependency order |
| Plans/subscriptions | Not Started | Define server-controlled lifecycle |
| Stripe/webhooks | Not Started | Implement after subscription design |
| Production operations | Not Started | Health, logs, metrics, backup, migration, deployment |
| Release verification | In Progress | Run and expand suite |

## Exact first task

**Task 0.1: wire graceful shutdown in src/server.js.**

Learning focus: Express app versus the HTTP server, and how SIGINT/SIGTERM let the process stop accepting requests before disconnecting MongoDB.

Implementation boundary: retain the server returned by app.listen and pass it to the existing helper in src/config/shutdown.js. First explain the flow, then make the small change and verify by starting the app and stopping it with Ctrl+C. Do not start the next task until the check passes and the tracker is updated.

