# CompanyHub Backend Implementation Plan

## Purpose and scope

This is an API-only implementation guide for taking the current repository to a production-ready CompanyHub backend. It follows the intended product in the supplied project description while marking what is already present and what still needs to be built. It does not include a web or mobile frontend. The API can be exercised with Postman or another HTTP client.

The target is one Express application, a central MongoDB registry, and a separate MongoDB database for each tenant. Protected requests must authenticate a user, resolve an active tenant from trusted server-side data, check authorization, and use models connected to that tenant's database.

## Current starting point

The repository already has:

- Express application and server startup under `src/app.js` and `src/server.js`.
- A Mongoose connection configured from `MONGODB_URI`.
- A central `Tenant` model, tenant registration route, controller, service, Zod validator, and validation middleware.
- A helper that finds an active tenant and returns a cached `useDb()` connection.
- Tenant-bound User and Role model factories and a permission constants list.
- A Docker Compose MongoDB service.
- `bcrypt` and `jsonwebtoken` dependencies, although the current source does not yet use them.

The current implementation is an early foundation. There is no complete tenant onboarding, login, JWT middleware, trusted tenant context on requests, RBAC enforcement, user/role API, customer or invoice API, subscription/payment implementation, Stripe integration, Redis integration, or automated test suite.

### Fix first: registration contract mismatch

`src/modules/tenants/tenant.validator.js` currently requires a strict body with `name`, `slug`, and an `owner` object. The controller passes only `name` and `slug` to the service, and the service only creates a tenant registry record. Owner data is accepted by validation but discarded. A request without `owner` is rejected. Choose and implement one clear contract before adding features:

1. Recommended: keep `owner` in the registration body and use it to create the first company administrator in the new tenant database; or
2. Temporarily remove `owner` from the request schema and explicitly defer administrator setup to a separate onboarding operation.

Do not accept owner credentials and then silently ignore them. The plan below assumes option 1, since it gives a useful self-service registration flow.

## Decisions to record before implementation

Use these defaults unless product requirements change them. Record changes in a short decision log so API behavior stays consistent.

| Decision | Plan default |
| --- | --- |
| Tenant isolation | Separate MongoDB database per tenant; never depend on a tenant ID supplied by the caller to select a database. |
| Registry database | Use a clearly named central database (for example `companyhub_main`) and keep the `tenants` collection there. Make the URI/database selection explicit and document it. |
| Tenant database name | Generate it on the server from a stable tenant identifier, such as the current `tenant_<ObjectId>` scheme. Never accept it from an API request. |
| Tenant login identifier | Require tenant slug, email, and password at login. Email is unique within a tenant, not assumed globally unique. |
| Initial administrator | Create a `company_admin` system role on the server and assign it during registration. Never allow registration to grant arbitrary permissions. |
| First billing release | Build core tenant/user/customer/invoice APIs before connecting Stripe. Keep billing behind a later phase. |
| API versioning | Use `/api/v1` for new public endpoints. Keep or redirect the current `/api/tenants` route deliberately during transition. |
| Deletion | Prefer deactivation/archive for tenants and business records. Define a separate, audited retention/deletion procedure for permanent erasure. |

## Target project layout

Grow the existing modular structure; do not move files just to match a diagram. A reasonable eventual layout is:

```text
src/
  app.js
  server.js
  config/
    env.js
    database.js
    security.js
    billing.js
  middleware/
    validate.js
    authenticate.js
    resolveTenant.js
    authorize.js
    notFound.js
    errorHandler.js
    requestId.js
  modules/
    tenants/
    auth/
    users/
    roles/
    permissions/
    customers/
    invoices/
    plans/
    subscriptions/
    payments/
    auditLogs/
  services/
    tenantDatabase.service.js
    tenantProvisioning.service.js
  utils/
    ApiError.js
    asyncHandler.js
tests/
  unit/
  integration/
  security/
```

Each module can contain its model, validator, service, controller, and routes. Keep HTTP parsing in controllers, business rules in services, and tenant database selection in one shared path.

## Phase 0 - Establish a reliable baseline

### Changes

1. Confirm the development setup from a clean checkout: documented Node version, `npm install`, MongoDB startup, required environment variables, and server start command.
2. Add environment validation at startup. Fail with a safe, readable message when `MONGODB_URI`, `PORT`, `NODE_ENV`, JWT keys/secrets, or later billing settings are missing or invalid.
3. Keep `.env` ignored and ensure real credentials are never committed. Replace any real development secrets with local placeholders if needed.
4. Add a consistent API prefix and decide how the existing `/api/tenants` endpoint transitions to `/api/v1/tenants`.
5. Add centralized not-found and error middleware. Avoid returning stack traces, database connection strings, password values, or raw provider errors to callers.
6. Add request IDs and structured server-side logs so an API error can be correlated without logging credentials or full authorization headers.
7. Update README with API-only scope, setup, environment variable names, database strategy, and the current implementation status.

### Exit criteria

- A new developer can configure and start the service using written instructions.
- Invalid configuration stops startup clearly and does not expose secrets.
- Unknown routes and known application errors return one documented JSON error shape.
- The application can close the HTTP listener and MongoDB connection cleanly on shutdown.

## Phase 1 - Make tenant registration correct

### Changes

1. Finalize the request contract. Recommended request:

   ```json
   {
     "companyName": "ABC Technologies",
     "tenantSlug": "abc-technologies",
     "owner": {
       "name": "Company Admin",
       "email": "admin@example.com",
       "password": "a-long-unique-password"
     }
   }
   ```

   Rename fields only if the codebase consistently adopts the new names. Do not accept a database name, role list, permissions, tenant status, or password hash from the caller.

2. Update the Zod schema to enforce trimming, length limits, a normalized lowercase email and slug, a password policy, and strict unknown-field rejection. Keep the bcrypt input byte limit in mind when choosing the password policy.
3. Add a unique index for tenant slug and handle duplicate-key errors as a controlled `409 Conflict`, rather than a generic server error.
4. Keep database name generation server-side. Normalize the company name and slug, but do not use either as the only isolation/security control.
5. Make the service accept the validated owner object and pass it into the onboarding/provisioning service. Avoid putting owner password in logs or response payloads.
6. Return only safe registration data: tenant ID, display name, slug, status, creation time, and possibly the admin's email. Never return a password or password hash.
7. Add route-level API documentation and consistent success/error response examples.

### Endpoint

- `POST /api/v1/tenants` - register a tenant and its first administrator.

### Exit criteria

- Valid registration creates one central tenant registry record and eventually one tenant administrator.
- Invalid fields return `400`; duplicate slug returns `409`; server/provisioning errors return a safe error response.
- A repeated request cannot accidentally create duplicate slugs or duplicate administrators.
- The response contains no password or internal database credentials.

## Phase 2 - Provision tenant database and first administrator

### Changes

1. Create a `tenantProvisioning.service.js` that orchestrates the initial setup. Use a clear sequence: validate uniqueness, reserve/create the tenant record, obtain the tenant database, initialize tenant models/indexes, create default roles, hash the owner password, and create the first user.
2. Use `getTenantDatabase()` only after the central tenant record has been created. Keep the database name sourced from the registry record.
3. Register models through the existing connection-bound factories. Add an index-initialization path so every tenant receives the same required indexes.
4. Seed built-in tenant roles, at minimum `company_admin`, `manager`, `user`, and `accountant` if those example roles are part of the product. Mark built-in roles as system-managed and prevent tenants from editing their protected keys/permissions.
5. Assign `company_admin` permissions on the server. Validate role references belong to the same tenant database.
6. Hash the initial password with bcrypt using an agreed work factor supported by the deployment environment. Store only `passwordHash`; preserve the current `select: false` behavior.
7. Handle partial failure. Since registry and tenant databases cannot be updated in one MongoDB transaction across deployments/configurations, define a recoverable provisioning state (for example `provisioning`, `active`, `failed`) and a retry/cleanup operation. Mark a tenant active only when initialization completes.
8. Add rate limiting and abuse controls for public registration before production exposure.

### Data/model updates to consider

- Add an explicit provisioning status and safe failure metadata to Tenant, or keep operational state in a separate internal field not returned publicly.
- Add tenant-local unique indexes for user email and role key.
- Store tenant status and timestamps consistently; define the lifecycle for suspending/reactivating tenants.

### Exit criteria

- A new tenant has a registry record, tenant database context, required indexes, seeded roles, and exactly one initial administrator.
- The first administrator password is not retrievable from normal model queries or API responses.
- Failure at any provisioning step leaves a tenant that can be safely retried or cleaned up; it is never incorrectly marked active.

## Phase 3 - Add authentication and session behavior

### Changes

1. Add `src/modules/auth/` with login and logout/session validators, service, controller, and routes.
2. Implement `POST /api/v1/auth/login` using tenant slug, email, and password. Resolve the active tenant from the central registry first, select its tenant DB, locate the tenant-local user by normalized email, and compare the submitted password with the stored bcrypt hash.
3. Use generic login failure messages so responses do not reveal whether a tenant, email, or password was wrong.
4. Reject inactive users and inactive/provisioning tenants.
5. Sign a short-lived JWT with configured key material and explicit issuer/audience. Include only necessary claims such as `sub`, `tenantId`, `iat`, `exp`, and a token ID if revocation/session tracking needs it. Do not put password, secrets, or confidential company data in the token.
6. Create `authenticate` middleware that verifies signature, algorithm, issuer, audience, expiry, and required claims. Do not decode-only or accept an algorithm selected by an untrusted token.
7. Decide logout behavior. Stateless access tokens expire naturally; if immediate revocation is required, add refresh-token/session storage and revoke by token/session ID. Do not claim that a stateless logout invalidates an already-issued token.
8. Add password change/reset and invitation flows after login works. Use single-use, expiring tokens and do not email reusable passwords.

### Endpoints

- `POST /api/v1/auth/login`
- `POST /api/v1/auth/logout` only if backed by server-side session/revocation behavior; otherwise document client token disposal.
- Later: `POST /api/v1/auth/refresh`, password reset, invitation acceptance.

### Exit criteria

- Valid active tenant credentials produce a signed token with the expected claims and expiry.
- Wrong password, unknown user, inactive user, invalid tenant, expired token, and tampered token are rejected safely.
- No credential or token is written to normal logs.

## Phase 4 - Resolve tenant context on every protected request

### Changes

1. Add `resolveTenant` middleware after authentication and before authorization/business handlers.
2. Read the tenant ID only from verified JWT claims, then re-read the tenant registry and check active status. Do not trust `tenantId`, slug, or database name from a request body, query, or header for protected operations.
3. Use the approved `databaseName` stored in the registry and `getTenantDatabase()` to select the cached Mongoose connection.
4. Attach a narrowly scoped context such as `req.auth`, `req.tenant`, and `req.tenantDb`; never place an unverified tenant object on the request.
5. Ensure every tenant module gets models from `req.tenantDb`. Do not accidentally call globally registered tenant models on the central Mongoose connection.
6. Add a connection/cache policy: monitor active tenant connections, set safe pool settings/timeouts, and define behavior for inactive tenants, transient outages, and tenant database errors. `useDb({ useCache: true })` reuses handles but still needs a capacity/lifecycle plan.
7. Add a tenant context helper to reduce repeated model factory calls and make scoping obvious in services.

### Middleware order

For protected routes, use the same order consistently:

1. Request ID/log context.
2. Authenticate JWT.
3. Resolve and validate active tenant.
4. Authorize required permission.
5. Validate request data.
6. Run controller/service and tenant-scoped data access.
7. Central error handling.

### Exit criteria

- Every protected route has a verified tenant context.
- A caller cannot switch tenants by editing request headers, body, URL, or query parameters.
- If the tenant DB is unavailable, the request fails safely and never falls back to the central or another tenant database.

## Phase 5 - Complete RBAC and permissions

### Changes

1. Review `TENANT_PERMISSIONS` and define one canonical permission catalogue with descriptions and module ownership. Add missing actions deliberately; do not create permissions from arbitrary user input.
2. Add role service operations that validate requested permission keys against the catalogue and prevent changes to protected system roles.
3. Add `authorize(permission)` middleware or a service-level authorization helper. It must load current tenant role assignments (or use a short-lived cache with explicit invalidation), not blindly trust stale permission claims in a long-lived JWT.
4. Implement role assignment rules: a tenant admin can assign only roles in the same tenant and cannot grant platform-level privileges.
5. Keep platform administration separate from tenant administration. If a platform console/API is needed, use a separate identity/role boundary and explicit platform routes.
6. Return `401` for missing/invalid authentication and `403` for authenticated users who lack permission. Use `404` where intentionally hiding cross-tenant resource existence is safer.
7. Add audit records for role creation/changes, role assignment, user deactivation, and sensitive administrative actions.

### Starting permission set

The current constants already include user, role, customer, invoice, subscription read/update, and payment read examples. Review and complete a catalogue such as:

- `users.create`, `users.read`, `users.update`, `users.delete`
- `roles.create`, `roles.read`, `roles.update`, `roles.delete`
- `customers.create`, `customers.read`, `customers.update`, `customers.delete`
- `invoices.create`, `invoices.read`, `invoices.update`, `invoices.delete`
- `subscriptions.read`, `subscriptions.update`
- `payments.read`

Add actions like subscription checkout or payment administration only when the corresponding endpoint and policy are designed.

### Exit criteria

- Every protected business endpoint states the required permission.
- A role with no permission cannot perform the action; valid permissions allow it only within the caller's tenant and resource scope.
- Tenant administrators cannot gain platform authority through tenant role changes.

## Phase 6 - Build tenant user and role APIs

### Changes

1. Build role CRUD first, with system-role protections and catalogue validation.
2. Build user listing/creation/update/deactivation with tenant-scoped models, normalized email, duplicate handling, safe projections, and pagination.
3. Create an invitation flow rather than setting employee passwords directly. Invitation token should be random, one-time, expiring, stored hashed, and tied to the intended tenant/email/role.
4. Restrict which roles a caller can assign. Do not permit a user to assign permissions above their authority.
5. Keep `passwordHash` excluded from query results. Ensure logs and validation errors never echo submitted passwords.
6. Use soft deactivation for ordinary offboarding. Protect the last active company administrator from accidental removal or define a recovery path.

### Endpoints

- `GET /api/v1/roles`, `POST /api/v1/roles`, `PATCH /api/v1/roles/:roleId`, `DELETE /api/v1/roles/:roleId` (deactivate/guard system roles as designed).
- `GET /api/v1/users`, `POST /api/v1/users/invitations`, `PATCH /api/v1/users/:userId`, `DELETE /api/v1/users/:userId` (prefer deactivation).
- Later: invitation acceptance and password setup endpoint.

### Exit criteria

- User/role APIs are tenant-scoped and permission-checked.
- A user cannot assign a role from another tenant or mutate a protected system role.
- API responses never disclose password hashes or invitation secrets.

## Phase 7 - Add customer management

### Changes

1. Add a tenant-bound Customer schema and model factory.
2. Define required fields and normalization (for example company/person name, email, phone, billing address, status, timestamps). Minimize sensitive fields and define retention needs.
3. Add validators, service, controller, and routes for create, list, get, update, and archive.
4. Add tenant-local unique constraints only where the business requires them. Handle duplicate index errors cleanly.
5. Add pagination, stable sorting, filter allow-lists, and input limits. Do not allow arbitrary Mongo query operators from request JSON.
6. Check object ownership by querying only through the tenant model/context; never fetch globally by ID and assume access is safe.

### Endpoints

- `POST /api/v1/customers`
- `GET /api/v1/customers`
- `GET /api/v1/customers/:customerId`
- `PATCH /api/v1/customers/:customerId`
- `DELETE /api/v1/customers/:customerId` as archive/deactivate unless permanent deletion is explicitly designed.

### Exit criteria

- Customer operations require authentication, tenant context, and the matching permission.
- Guessed IDs from another tenant return no data and cannot be updated or deleted.

## Phase 8 - Add invoices and tenant-scoped business rules

### Changes

1. Add tenant-bound Invoice schema and indexes. Model invoice number, customer reference, line items, currency, totals, status, issue/due dates, and timestamps according to the business rules.
2. Calculate monetary totals on the server using an integer minor-unit representation or a carefully chosen decimal type. Never trust client-supplied totals as authoritative.
3. Validate every customer reference through the same tenant database. Reject references to customers from another tenant or nonexistent IDs.
4. Define invoice state transitions (for example draft -> issued -> paid/void) and prevent invalid transitions in a service layer.
5. Define numbering uniqueness and concurrency strategy per tenant. Add indexes before exposing creation in production.
6. Add list filtering and pagination; avoid unbounded report queries.
7. Add audit history for issue/void/payment status changes.

### Endpoints

- `POST /api/v1/invoices`
- `GET /api/v1/invoices`, `GET /api/v1/invoices/:invoiceId`
- `PATCH /api/v1/invoices/:invoiceId` for permitted editable states/actions.
- Explicit issue/void endpoints if state changes need distinct permissions/audit actions.

### Exit criteria

- Totals, numbering, state transitions, and customer ownership are enforced server-side.
- Invoice data is inaccessible across tenants, including when an ID is guessed or passed as a nested reference.

## Phase 9 - Add plans and subscription state (before taking payment)

### Changes

1. Define platform plan data centrally: plan key, display name, included limits/features, billing interval, currency, price reference, and active/retired status.
2. Decide which subscription fields are canonical in CompanyHub versus copied from the billing provider. Do not let a client directly set paid/active status.
3. Add tenant subscription records and lifecycle states such as trialing, active, past_due, canceled, and expired.
4. Enforce tenant and platform permissions separately. Subscription plan changes must validate a real active plan.
5. Add a manual/admin test path or mock billing provider before live payment integration.

### Endpoints

- `GET /api/v1/plans` for active plans.
- `GET /api/v1/subscription` for the caller's tenant subscription.
- Checkout/change endpoints are added with the Stripe phase, not as a fake local status update.

### Exit criteria

- Subscription state has an explicit source of truth, transitions, and tenant association.
- Users cannot grant themselves paid entitlements by changing request fields.

## Phase 10 - Integrate Stripe and durable webhook processing

### Changes

1. Add the official Stripe SDK and configure API keys and webhook secrets through environment/secret management. Keep test and live credentials separate.
2. Create checkout sessions server-side from an approved plan and the authenticated tenant. Do not accept client-calculated price or arbitrary Stripe customer IDs as authoritative.
3. Configure the webhook route to receive the raw request body as required for signature verification; ensure its middleware placement does not replace the body before verification.
4. Verify Stripe signatures before trusting event data.
5. Persist each event ID in a central webhook/event collection with a unique index, status, attempts, timestamps, and safe error information. Use a durable state machine such as received -> processing -> succeeded/failed/retryable.
6. Make event handlers idempotent. Update the correct tenant subscription/payment records based on trusted Stripe metadata that maps to a registry tenant ID.
7. Return success for already-completed duplicate events; make retryable failures recoverable. Never mark an event permanently complete before the business update succeeds.
8. Add Redis only if deployment needs fast atomic coordination or queues. Treat Redis as an optimization, not the only durable event record. Define behavior when Redis is unavailable.
9. Verify event types, signature failures, duplicates, out-of-order delivery, provider retries, and database outages.

### Endpoints

- `POST /api/v1/subscriptions/checkout`
- `POST /api/v1/webhooks/stripe` (provider callback; authenticated by Stripe signature, not a user JWT).
- `GET /api/v1/subscription` and `GET /api/v1/payments` under tenant permissions.

### Exit criteria

- A verified checkout event updates only the mapped tenant.
- Re-delivery or concurrent delivery of one event produces one durable business effect.
- Invalid signatures are rejected and do not mutate billing state.

## Phase 11 - Observability, operations, and production hardening

### Changes

1. Add health endpoints that distinguish process health from MongoDB readiness. Do not include secrets or sensitive tenant data in health responses.
2. Add structured logs with request ID, route, outcome, duration, and safe tenant identifier where appropriate. Redact authorization headers, passwords, tokens, webhook secrets, and payment details.
3. Add metrics for request latency/error rate, MongoDB connectivity/pool usage, tenant database selection, authentication failures, authorization denials, and webhook retries.
4. Define deployment configuration for connection limits, timeouts, reverse proxy behavior, TLS termination, graceful shutdown, and horizontal scaling.
5. Establish tenant database backup and restore procedures; periodically verify restores. Document tenant export, deletion, and retention handling.
6. Review indexes, Mongo query patterns, pagination bounds, request body size limits, rate limits, CORS allow-list, and security headers.
7. Add audit logs for sensitive actions and define retention/access to those logs.
8. Create a production secrets process and rotation plan. Ensure `.env` is ignored and never needed in deployed source control.
9. Document schema/index migrations and rollout/rollback steps for all tenant databases. Version provisioning so newly created tenants and existing tenants converge on the same schema.
10. Add dependency update and vulnerability review to the release process.

### Exit criteria

- Operators can see service/database health without exposing secrets.
- A tenant database can be restored and the API can recover from MongoDB or provider outages without cross-tenant fallback.
- Connection growth, backup/restore, migrations, retention, and secret rotation have documented procedures.

## Phase 12 - Automated verification and release readiness

Build tests as each feature is added; do not leave all verification until the end. Use isolated test databases and disposable test tenants.

### Test layers

1. Unit tests for validators, password utilities, JWT claim handling, permission checks, invoice calculations, state transitions, and webhook idempotency logic.
2. Integration tests for MongoDB models, indexes, tenant provisioning, login, middleware order, and API routes.
3. Security tests with at least two tenants (Tenant A and Tenant B) to attempt cross-tenant reads, updates, deletes, nested customer references, role assignment, and tenant switching.
4. Failure tests for MongoDB unavailable, provisioning interruption, duplicate registration, invalid Stripe signature, duplicate/out-of-order event, and Redis unavailable if Redis is used.
5. Load checks for connection/cache growth, paginated list endpoints, authentication, and webhook bursts before scaling decisions.

### Minimum release checklist

- [ ] Tenant registration creates the initial admin and cannot silently discard owner details.
- [ ] JWT validation checks signature, expiry, issuer, audience, and expected claims.
- [ ] Protected APIs resolve an active tenant from verified claims and registry data.
- [ ] Tenant models always come from the resolved tenant database.
- [ ] Permission checks and resource ownership checks are separate and both enforced.
- [ ] Cross-tenant access attempts disclose no records and mutate nothing.
- [ ] Password hashes, JWTs, invitation tokens, webhook secrets, and payment data are not logged or returned.
- [ ] Duplicate webhook events produce one durable result.
- [ ] Errors are safe and consistent; logs provide a request ID for investigation.
- [ ] Backup restore, migration, deployment, rollback, and secret rotation procedures are documented.

## Recommended execution order

For the next few development sessions, follow this sequence and finish each phase's exit criteria before starting dependent work:

1. Resolve the registration schema/controller/service mismatch and make tenant registration return controlled errors.
2. Provision the initial company admin, password hash, and server-created system roles.
3. Add environment validation, centralized error handling, and graceful MongoDB/server shutdown if they are not already complete.
4. Build login and JWT verification.
5. Add verified tenant-resolution middleware and prove the request cannot choose another tenant.
6. Implement RBAC and separate platform administration from tenant administration.
7. Add user/role management APIs.
8. Add customers, then invoices with ownership and business rules.
9. Add plans and subscription state.
10. Integrate Stripe webhooks and optional Redis coordination.
11. Complete operations, security tests, backup/restore, migration, and deployment readiness.

## Important implementation rules

- The attached description describes the intended system. It is not evidence that an item exists in the current code.
- MongoDB database-per-tenant replaces the reference image's PostgreSQL schema-per-tenant design. Do not use PostgreSQL `search_path` concepts in this project.
- Never choose a tenant database from request-supplied data. The trusted mapping is the verified tenant identity plus the central registry.
- Do not trust frontend-supplied permissions, roles, invoice totals, plan entitlements, payment status, or database names.
- Keep tenant-scoped Mongoose model creation explicit. A global model accidentally used in a route can break tenant isolation.
- A permission check does not prove that a referenced resource belongs to the caller's tenant or allowed scope.
- Add tests for each security boundary as it is built. A working happy path alone is not sufficient evidence of multi-tenant isolation.

