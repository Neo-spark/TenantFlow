# CompanyHub / TenantFlow — Complete Application Design Plan (A-to-Z)

> **Scope:** This document is the **complete end-to-end design** of the CompanyHub backend, from the current implementation through every planned phase (0–12) in `BACKEND_IMPLEMENTATION_PLAN.md` to final production readiness. It covers architecture, multi-tenancy, modules, APIs, data models, authentication, RBAC, billing, security, deployment, operations, and testing — all **diagramatically**.

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Technology Stack](#2-technology-stack)
3. [High-Level System Architecture](#3-high-level-system-architecture)
4. [Multi-Tenancy Model: Database-per-Tenant](#4-multi-tenancy-model-database-per-tenant)
5. [Complete Project Layout & Module Map](#5-complete-project-layout--module-map)
6. [Request Lifecycle & Middleware Pipeline](#6-request-lifecycle--middleware-pipeline)
7. [Authentication & Session Architecture](#7-authentication--session-architecture)
8. [Tenant Registration & Provisioning Architecture](#8-tenant-registration--provisioning-architecture)
9. [Complete Data Models (ER Diagrams)](#9-complete-data-models-er-diagrams)
10. [RBAC & Permissions Architecture](#10-rbac--permissions-architecture)
11. [Complete API Surface](#11-complete-api-surface)
12. [Key Sequence Diagrams (Full Flows)](#12-key-sequence-diagrams-full-flows)
13. [Security Boundaries & Invariants](#13-security-boundaries--invariants)
14. [Deployment & Infrastructure](#14-deployment--infrastructure)
15. [Configuration / Environment](#15-configuration--environment)
16. [Testing Strategy](#16-testing-strategy)
17. [Phase-by-Phase Roadmap to Completion](#17-phase-by-phase-roadmap-to-completion)
18. [Appendix: File Responsibilities & Glossary](#18-appendix-file-responsibilities--glossary)

---

## 1. Executive Summary

CompanyHub (codebase name **TenantFlow**) is an **API-only** multi-tenant SaaS backend. Its core architectural trait is **strong tenant isolation via a dedicated MongoDB database per tenant**, with a central registry database that maps tenants to their databases and tracks status.

**End-state capabilities:**

- Tenant self-service registration with first administrator provisioning
- Dual-token authentication (short-lived access JWT + rotating refresh token in HttpOnly cookie)
- Full RBAC with tenant-scoped roles and permissions
- User management with invitation flow
- Customer management
- Invoicing with server-computed totals and state transitions
- Plans + subscription state (pre-payment)
- Stripe checkout + durable, idempotent webhook processing
- Observability, graceful shutdown, backups/migrations, and automated security tests

**Non-goals (out of scope per plan):** no web/mobile frontend; API is exercised via Postman/HTTP clients; no PostgreSQL `search_path` concepts (database-per-tenant replaces schema-per-tenant).

---

## 2. Technology Stack

```mermaid
flowchart TB
    subgraph Client["Client Layer"]
        C1[Postman / HTTP Client]
        C2[Future Web/Mobile Frontend]
    end

    subgraph Edge["Edge / Transport"]
        LB[TLS Termination / Reverse Proxy]
        CORS[CORS allow-list]
        RATE[Rate Limiting]
    end

    subgraph App["Express Application (Single Process)"]
        GW[Express Router · Middleware]
        CTL[Controllers · HTTP parsing]
        SVC[Services · Business rules]
    end

    subgraph Data["Data Layer"]
        REG[(Central Registry DB<br/>companyhub_main)]
        TD1[(tenant_<ObjectId> · Tenant A)]
        TD2[(tenant_<ObjectId> · Tenant B)]
        TD3[(tenant_<ObjectId> · Tenant C)]
        REDIS[(Redis · optional coordination)]
    end

    subgraph External["External Providers"]
        STR[Stripe API + Webhooks]
        SMTP[Transactional Email]
    end

    C1 & C2 --> LB --> CORS --> RATE --> GW
    GW --> CTL --> SVC
    SVC --> REG
    SVC --> TD1 & TD2 & TD3
    SVC -. optional .-> REDIS
    SVC --> STR & SMTP

    style REG fill:#fff3cd,stroke:#e0a800
    style TD1 fill:#d1e7dd,stroke:#198754
    style TD2 fill:#d1e7dd,stroke:#198754
    style TD3 fill:#d1e7dd,stroke:#198754
    style App fill:#e7f1ff,stroke:#0d6efd
    style External fill:#f8d7da,stroke:#dc3545
```

| Layer | Technology | Purpose |
| --- | --- | --- |
| Runtime | Node.js (CommonJS) | Server runtime |
| Web | Express 5 | HTTP routing & middleware |
| Database | MongoDB 7 (replica set) | Central registry + per-tenant DBs |
| ODM | Mongoose 9 | Schemas, connection-bound factories, transactions |
| Auth | `jsonwebtoken` + `bcrypt` | JWT signing/verify, password hashing |
| Validation | Zod 4 | Request body schemas |
| Security | `express-rate-limit`, `cors`, `cookie-parser` | Abuse control, CORS, HttpOnly cookies |
| Cache/Queue | Redis (optional) | Atomic coordination / webhook bursts (optimization only) |
| Payments | Stripe SDK | Checkout sessions + webhook events |
| Config | `dotenv` + Zod | Environment loading & validation |
| Container | Docker Compose | Local MongoDB replica set |
| Tests | Node `node --test` | Unit / integration / security |

---

## 3. High-Level System Architecture

```mermaid
flowchart TB
    subgraph Client["API Client"]
        C1[Bearer access token (Authorization header)]
        C2[HttpOnly refresh cookie]
    end

    subgraph Edge["Edge"]
        LB[TLS Reverse Proxy]
        WAF[CORS · rate limit · body limits]
    end

    subgraph Express["Express Application"]
        dir LR
        subgraph GlobalMW["Global Middleware"]
            GM1[request ID / structured log]
            GM2[error handler · 404 · safe JSON]
        end
        subgraph Routes["Route Routers"]
            TENR[tenants · /api/tenants]
            AUTHR[auth · /api/v1/auth]
            USRR[users · /api/v1/users]
            ROLR[roles · /api/v1/roles]
            CUSR[customers · /api/v1/customers]
            INVR[invoices · /api/v1/invoices]
            PLR[plans · /api/v1/plans]
            SUBR[subscriptions · /api/v1/subscription]
            PAYR[payments · /api/v1/payments]
            WHR[stripe webhooks · /api/v1/webhooks/stripe]
            HLTH[health · metrics]
        end
        GlobalMW --> Routes
    end

    subgraph Shared["Shared Services"]
        TDB[tenantDatabase.service · getTenantDatabase()]
        PROV[tenantProvisioning.service]
        AU[auth.service]
    end

    subgraph Registry["Central Registry DB · companyhub_main"]
        TEN[(tenants)]
    end

    subgraph Tenants["Tenant Databases · tenant_<ObjectId>"]
        TD_A[(Tenant A)]
        TD_B[(Tenant B)]
        TD_N[(Tenant N)]
    end

    C1 --> LB --> WAF --> Express
    C2 --> LB --> WAF --> Express
    Routes --> Shared
    Shared --> Registry
    Shared --> Tenants
    Express -. provider .-> STR[Stripe]

    style Registry fill:#fff3cd,stroke:#e0a800
    style Tenants fill:#d1e7dd,stroke:#198754
    style Express fill:#e7f1ff,stroke:#0d6efd
    style Shared fill:#e2e8f0,stroke:#64748b
```

**Core invariant:** One Express process, one Mongoose default connection to the registry, and **many cached tenant database connections** obtained only through `getTenantDatabase()` using data from the verified JWT + registry — never from client input.

---

## 4. Multi-Tenancy Model: Database-per-Tenant

```mermaid
flowchart LR
    subgraph Registry["Central Registry Connection (default)"]
        M[(Mongoose default connection)]
        T1[tenants collection]
        M --- T1
    end

    subgraph Cache["useDb() Connection Cache (in-process)"]
        DB1["tenant_64f1...a  · Tenant A"]
        DB2["tenant_64f2...b  · Tenant B"]
        DB3["tenant_64f3...c  · Tenant C"]
    end

    T1 -- "databaseName: tenant_64f1...a" --> DB1
    T1 -- "databaseName: tenant_64f2...b" --> DB2
    T1 -- "databaseName: tenant_64f3...c  --> DB3

    DB1 --> A1[users / roles / refresh_tokens / customers / invoices / ...]
    DB2 --> B1[users / roles / refresh_tokens / customers / invoices / ...]
    DB3 --> C1[users / roles / refresh_tokens / customers / invoices / ...]

    style Registry fill:#fff3cd,stroke:#e0a800
    style Cache fill:#d1e7dd,stroke:#198754
```

### Database selection flow (tenant resolution)

```mermaid
sequenceDiagram
    autonumber
    participant H as Handler / Service
    participant S as tenantDatabase.service.js
    participant R as Registry (Tenant model)
    participant MDB as MongoDB

    H->>S: getTenantDatabase(tenantId, { requireActive })
    S->>S: mongoose.isValidObjectId(tenantId)?
    alt invalid
        S-->>H: throw TypeError("Invalid tenant ID")
    end
    S->>R: Tenant.findById(tenantId).select("databaseName status")
    R->>MDB: query central registry
    MDB-->>R: tenant document
    alt missing
        S-->>H: throw "Tenant not found"
    end
    alt requireActive && status !== "active"
        S-->>H: throw "Tenant not found or inactive"
    end
    S->>MDB: mongoose.connection.useDb(databaseName, { useCache: true })
    MDB-->>S: cached Db handle
    S-->>H: tenantDb (isolated connection)
```

**Rules:**
- `databaseName` is generated server-side as `tenant_<ObjectId>` at registration and stored in the registry.
- It is **never** accepted from an API request (body/query/header).
- Tenant models are obtained **only** from `req.tenantDb` / connection-bound factories.
- If a tenant DB is unavailable, the request fails safely — no fallback to central or another tenant.

---

## 5. Complete Project Layout & Module Map

```text
src/
  app.js                          # Express app + global middleware + route mounting
  server.js                       # startup: validateEnv → connectDB → listen
  config/
    env.js                        # Zod env schema + validateEnv()
    database.js                   # mongoose.connect + exported mongoose
    security.js                   # CORS, rate limits, helmet-style headers (planned)
    billing.js                    # Stripe config + webhook secret (planned)
  middleware/
    validate.js                   # generic Zod body validation (400)
    authenticate.js               # JWT verify → req.auth
    resolveTenant.js              # registry lookup → req.tenant, req.tenantDb
    resolveUser.js                # tenant user lookup → req.user
    authorize.js                  # permission gate → 401/403 (planned enforcement)
    notFound.js                   # 404 handler (planned)
    errorHandler.js               # centralized safe JSON errors (planned)
    requestId.js                  # request ID + structured logs (planned)
  modules/
    tenants/                      # registration + provisioning
    auth/                         # login / refresh / logout / password reset / invites
    users/                        # user CRUD + me
    roles/                        # role CRUD
    permissions/                  # TENANT_PERMISSIONS catalogue
    customers/                    # customer CRUD (planned)
    invoices/                     # invoice CRUD + issue/void (planned)
    plans/                        # plan catalogue (planned)
    subscriptions/                # subscription state (planned)
    payments/                     # payment records (planned)
    auditLogs/                    # immutable audit trail (planned)
  services/
    tenantDatabase.service.js     # getTenantDatabase()
    tenantProvisioning.service.js # provisioning orchestrator
  utils/
    ApiError.js                   # standardized application error
    asyncHandler.js               # async route wrapper
tests/
  unit/                           # validators, hashing, JWT, permissions, calculations
  integration/                    # models, indexes, provisioning, login, routes
  security/                       # two-tenant cross-access attempts
```

```mermaid
flowchart TB
    subgraph Entry["Entry / Lifecycle"]
        APP[src/app.js]
        SRV[src/server.js]
        SH[src/config/shutdown.js]
    end

    subgraph Config["Configuration"]
        ENV[config/env.js]
        DBC[config/database.js]
        SEC[config/security.js · planned]
        BIL[config/billing.js · planned]
    end

    subgraph MW["Middleware Pipeline"]
        RID[requestId · planned]
        LOG[structured log · planned]
        VAL[validate]
        AUTH[authenticate]
        RT[resolveTenant]
        RU[resolveUser]
        AZ[authorize · planned]
        NF[notFound · planned]
        EH[errorHandler · planned]
    end

    subgraph Modules["Feature Modules"]
        TEN[tenants]
        AUT[auth]
        USR[users]
        ROL[roles]
        PER[permissions]
        CUS[customers · planned]
        INV[invoices · planned]
        PLN[plans · planned]
        SUB[subscriptions · planned]
        PAY[payments · planned]
        AUD[auditLogs · planned]
    end

    subgraph Shared["Shared Services"]
        TDB[services/tenantDatabase.service.js]
        PROV[services/tenantProvisioning.service.js]
    end

    Entry --> Config
    SRV --> MW
    MW --> Modules
    Modules --> TDB & PROV
    style AZ fill:#f8d7da,stroke:#dc3545,stroke-dasharray: 5 5
    style CUS fill:#f8f9fa,stroke:#adb5bd,stroke-dasharray: 5 5
    style INV fill:#f8f9fa,stroke:#adb5bd,stroke-dasharray: 5 5
    style PLN fill:#f8f9fa,stroke:#adb5bd,stroke-dasharray: 5 5
    style SUB fill:#f8f9fa,stroke:#adb5bd,stroke-dasharray: 5 5
    style PAY fill:#f8f9fa,stroke:#adb5bd,stroke-dasharray: 5 5
    style AUD fill:#f8f9fa,stroke:#adb5bd,stroke-dasharray: 5 5
    style SEC fill:#f8f9fa,stroke:#adb5bd,stroke-dasharray: 5 5
    style BIL fill:#f8f9fa,stroke:#adb5bd,stroke-dasharray: 5 5
    style SH fill:#f8f9fa,stroke:#adb5bd,stroke-dasharray: 5 5
```

**Module file convention (every feature module):**

```text
modules/<feature>/
  <feature>.model.js       # Mongoose schema + connection-bound model factory
  <feature>.validator.js   # Zod request schemas (strict, unknown-field rejection)
  <feature>.service.js     # business rules + tenant-scoped data access
  <feature>.controller.js  # HTTP parsing / responses only
  <feature>.routes.js      # Express router + middleware wiring
```

HTTP parsing stays in controllers; business rules stay in services; tenant DB selection stays in `getTenantDatabase()`.

---

## 6. Request Lifecycle & Middleware Pipeline

### Global + protected pipeline (final target state)

```mermaid
flowchart TB
    REQ([Incoming HTTP Request]) --> G1[CORS · JSON · cookie-parser]
    G1 --> G2[request ID + structured log]
    G2 --> G3{Route match?}
    G3 -- No --> N404[notFound → 404 JSON]
    G3 -- Yes --> PUB{Public route?}
    PUB -- Yes --> PH[Public handler<br/>registration / login / webhook]
    PUB -- No --> A1[authenticate · verify JWT]
    A1 --> A2[resolveTenant · registry + active check]
    A2 --> A3[resolveUser · load tenant user]
    A3 --> A4[authorize · permission check]
    A4 --> V1[validate · Zod body]
    V1 --> CTL[controller → service → tenant-scoped model]
    CTL --> EH[centralized error handler]
    EH --> RES([Safe JSON response])
    PH --> EH
    N404 --> EH

    style A4 fill:#d1e7dd,stroke:#198754
    style G2 fill:#e2e8f0,stroke:#64748b
```

### Middleware ordering contract for protected routes

| Order | Middleware | Responsibility |
| --- | --- | --- |
| 1 | `requestId` | Assign correlation ID; add to logs |
| 2 | `authenticate` | Verify JWT (alg, iss, aud, exp, claims) → `req.auth` |
| 3 | `resolveTenant` | Look up active tenant from registry → `req.tenant`, `req.tenantDb` |
| 4 | `resolveUser` | Load tenant-local active user → `req.user` |
| 5 | `authorize` | Check permission against tenant role → 403 if missing |
| 6 | `validate` | Zod body schema → `req.body` sanitized |
| 7 | controller/service | Business logic with tenant-scoped models |
| 8 | `errorHandler` | Consistent JSON error shape; no secrets/stack traces |

> `authorize.js`, `notFound.js`, `errorHandler.js`, `requestId.js` are planned (currently placeholders or missing). They are required before production release.

### Authenticate contract (final)

```mermaid
flowchart TD
    Start([Authorization header]) --> Q1{Matches "^Bearer\\s+(\\S+)"?}
    Q1 -- No --> R401[401 Authentication required]
    Q1 -- Yes --> Q2{JWT_SECRET ≥ 32 bytes?}
    Q2 -- No --> ERR[next(Error) → 500 safe]
    Q2 -- Yes --> Q3{jwt.verify(HS256,<br/>issuer=companyhub-api,<br/>audience=companyhub-client)}
    Q3 -- Invalid / expired --> R401b[401 Invalid authentication token]
    Q3 -- Valid --> Q4{payload: tokenType=access,<br/>sub string, tenantId string,<br/>exp number?}
    Q4 -- No --> R401b
    Q4 -- Yes --> OK["req.auth = { userId: sub, tenantId }"]
    OK --> Next([next()])
```

---

## 7. Authentication & Session Architecture

### Token model (final)

```mermaid
flowchart TB
    subgraph Access["Access Token (stateless)"]
        AT1[JWT · HS256 · 15 min]
        AT2[aud: companyhub-client]
        AT3[claims: sub, tenantId, iat, exp, jti, tokenType=access]
        AT4[Sent: Authorization: Bearer]
    end
    subgraph Refresh["Refresh Token (stateful, rotating)"]
        RT1[JWT · HS256 · 7 days]
        RT2[aud: companyhub-refresh]
        RT3[claims: sub, tenantId, tokenType=refresh, jti]
        RT4[Sent: HttpOnly cookie refreshToken · SameSite=Strict · path=/api/v1/auth]
        RT5[Stored: SHA-256 hash in tenant DB refresh_tokens]
    end
    RT5 -->|rotation| RT1
    style AT1 fill:#cfe2ff,stroke:#0d6efd
    style RT1 fill:#d1e7dd,stroke:#198754
```

### Login flow

```mermaid
sequenceDiagram
    autonumber
    actor U as User / Client
    participant R as POST /api/v1/auth/login
    participant RL[rate limit 10/15m]
    participant VAL[Zod loginSchema]
    participant AS as auth.service.login
    participant Reg as Registry Tenant
    participant TDB as Tenant DB
    participant DB as MongoDB

    U->>R: { tenantSlug, email, password }
    R->>RL: rate limit check
    RL-->>R: pass / 429
    R->>VAL: validate + strict
    VAL-->>R: sanitized body / 400
    R->>AS: login(body)
    AS->>Reg: findOne({ slug, status: "active" })
    alt no active tenant
        AS-->>R: null
        R-->>U: 401 generic ("Invalid tenant slug, email, or password")
    end
    AS->>TDB: getTenantDatabase(tenantId)
    AS->>DB: User.findOne({ email }).select("+passwordHash")
    alt missing / inactive / wrong password
        AS-->>R: null → 401 generic
    end
    AS->>AS: sign access (15m) + refresh (7d)
    AS->>DB: RefreshToken.create({ tokenHash, expiresAt })
    AS-->>R: tokens + user + tenant
    R->>U: 200 { accessToken, ... } + Set-Cookie(refreshToken HttpOnly)
    note right of R: Generic failure messages never reveal<br/>whether tenant/email/password was wrong
```

### Refresh-token rotation (with replay defense)

```mermaid
sequenceDiagram
    autonumber
    actor C as Client
    participant R as POST /api/v1/auth/refresh
    participant AS as auth.service.refresh
    participant DB as Tenant DB (transaction)

    C->>R: cookie: refreshToken
    R->>AS: refresh({ refreshToken })
    AS->>AS: jwt.verify(refresh secret, aud=refresh, HS256)
    AS->>DB: verify tenant active + user active
    AS->>DB: startSession() → withTransaction
    DB->>DB: findOneAndUpdate(old hash, revokedAt=null, expiresAt>now)<br/>→ set revokedAt, replacedByTokenHash
    alt valid & active token
        DB->>DB: create replacement refresh token
        DB-->>AS: rotated = true
    else token already revoked (replay attack)
        DB->>DB: revoke ALL active tokens for that user (replay defense)
        DB-->>AS: rotated = false
    end
    AS-->>R: new access + replacement refresh (or null)
    R->>C: 200 new tokens + rotated cookie (or 401 + clear cookie)
```

### Logout

- Verifies refresh token (ignoring expiry), marks it `revokedAt` in the tenant DB.
- Clears the HttpOnly cookie.
- Access tokens remain valid until natural expiry (stateless); immediate invalidation requires refresh-token revocation.

### Planned: password reset & invitations

```mermaid
sequenceDiagram
    autonumber
    actor R as Requester
    participant S as Service
    participant DB as Tenant DB
    participant SMTP[Email Provider]

    R->>S: request password reset / invitation (email)
    S->>DB: generate single-use expiring token; store hashed
    S->>SMTP: send magic link / invite email (token never reusable)
    SMTP->>R: email received
    R->>S: accept reset / set password + token
    S->>DB: verify token single-use + unexpired; set passwordHash; invalidate token
    S-->>R: 200
```

---

## 8. Tenant Registration & Provisioning Architecture

### Registration contract (final)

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

### Provisioning state machine

```mermaid
stateDiagram-v2
    [*] --> provisioning: Tenant.create()\n(default status)
    provisioning --> active: indexes OK + roles seeded + admin created
    provisioning --> failed: any step throws
    failed --> provisioning: retryTenantProvisioning()\n(owner email must match registry)
    active --> suspended: operator deactivation (planned)
    suspended --> active: operator reactivation (planned)
    active --> [*]: permanent deletion (audited, planned)
```

### Provisioning sequence

```mermaid
sequenceDiagram
    autonumber
    actor Caller
    participant RT as POST /api/tenants
    participant RL[rate limit 5/15m]
    participant VAL[Zod createTenantSchema]
    participant C as tenant.controller
    participant TS as tenant.service
    participant Reg as Registry Tenant
    participant PS as tenantProvisioning.service
    participant TDB as Tenant DB

    Caller->>RT: { companyName, tenantSlug, owner{name,email,password} }
    RT->>RL: rate limit
    RT->>VAL: validate (strict, bcrypt 72-byte limit)
    RT->>C: createTenantController
    C->>TS: createTenant({ name, slug, owner })
    TS->>TS: generate ObjectId; databaseName = tenant_<ObjectId>
    TS->>Reg: Tenant.create({ status: provisioning, ownerEmail })
    TS->>PS: provisionTenant(tenant, owner)
    PS->>PS: status=provisioning; attempts++
    PS->>TDB: getTenantDatabase(id, { requireActive: false })
    PS->>TDB: Role.init(); User.init()  (indexes)
    PS->>TDB: upsert built-in roles (company_admin, manager, accountant, user)
    PS->>TDB: bcrypt.hash(owner.password, 12) → create admin User
    alt success
        PS->>Reg: status=active; provisionedAt=now
        PS-->>TS: { tenantId, adminId, adminEmail }
        TS-->>C: safe summary (no password)
        C-->>Caller: 201 { id, name, slug, status, createdAt }
    else failure
        PS->>Reg: status=failed; lastProvisioningError
        PS-->>TS: throw
        TS-->>C: error → error handler
    end
```

### Provisioning steps (detail)

```mermaid
flowchart LR
    S1[Validate uniqueness / slug] --> S2[Reserve tenant record<br/>status = provisioning]
    S2 --> S3[getTenantDatabase<br/>databaseName from registry only]
    S3 --> S4[Initialize indexes<br/>Role.init · User.init]
    S4 --> S5[Seed built-in roles<br/>upsert by key · isSystem=true]
    S5 --> S6[Hash owner password<br/>bcrypt rounds = 12]
    S6 --> S7[Create first admin<br/>roles = [company_admin]]
    S7 --> S8[Mark tenant active<br/>provisionedAt = now]
    S8 --> Done([Done])
    style S1 fill:#e7f1ff
    style Done fill:#d1e7dd
```

**Idempotency / recovery:**
- `seedBuiltInRoles` uses `findOneAndUpdate(..., { upsert: true })`.
- `ensureAdminUser` detects existing users and handles `E11000` duplicate-key to avoid double admins on retry.
- `retryTenantProvisioning` allows retry from `failed`/`provisioning` states; rejects if `active` or owner email mismatch.

---

## 9. Complete Data Models (ER Diagrams)

### Central Registry database (`companyhub_main`)

```mermaid
erDiagram
    TENANTS {
        ObjectId _id PK
        string name
        string slug UK "unique, lowercase"
        string databaseName UK "tenant_<ObjectId>"
        string status "provisioning | active | failed | suspended (planned)"
        string ownerEmail "select:false"
        number provisioningAttempts default 0
        string lastProvisioningError "select:false"
        date provisionedAt
        date createdAt
        date updatedAt
    }
```

### Per-tenant database (`tenant_<ObjectId>`) — identical schema in every tenant DB

```mermaid
erDiagram
    USERS {
        ObjectId _id PK
        string name
        string email UK "unique within tenant"
        string passwordHash "select:false"
        ObjectId[] roles FK "→ ROLES"
        string status "active | inactive"
        date createdAt
        date updatedAt
    }
    ROLES {
        ObjectId _id PK
        string name
        string key UK "unique, lowercase"
        string[] permissions
        bool isSystem default false
        date createdAt
        date updatedAt
    }
    REFRESH_TOKENS {
        ObjectId _id PK
        ObjectId userId FK "→ USERS"
        string tokenHash UK "sha256"
        date expiresAt "TTL index expireAfterSeconds=0"
        date revokedAt
        string replacedByTokenHash
        date createdAt
        date updatedAt
    }
    CUSTOMERS {
        ObjectId _id PK
        string name
        string email
        string phone
        object billingAddress
        string status "active | archived"
        date createdAt
        date updatedAt
    }
    INVOICES {
        ObjectId _id PK
        string number UK "unique per tenant"
        ObjectId customerId FK "→ CUSTOMERS"
        object[] lineItems
        int totalMinorUnits "server-computed"
        string currency
        string status "draft | issued | paid | void"
        date issueDate
        date dueDate
        date createdAt
        date updatedAt
    }
    PLANS {
        ObjectId _id PK
        string key UK
        string displayName
        object limitsFeatures
        string interval "month | year"
        int priceMinorUnits
        string currency
        bool active
        date createdAt
        date updatedAt
    }
    SUBSCRIPTIONS {
        ObjectId _id PK
        ObjectId tenantId FK "→ registry tenant"
        ObjectId planId FK "→ PLANS"
        string state "trialing | active | past_due | canceled | expired"
        date currentPeriodStart
        date currentPeriodEnd
        string stripeSubscriptionId UK
        date createdAt
        date updatedAt
    }
    PAYMENTS {
        ObjectId _id PK
        ObjectId invoiceId FK "→ INVOICES"
        string stripePaymentIntentId UK
        int amountMinorUnits
        string currency
        string status
        date createdAt
        date updatedAt
    }
    AUDIT_LOGS {
        ObjectId _id PK
        ObjectId userId
        string action
        object metadata "safe fields only"
        string ipAddress
        string userAgent
        date createdAt
    }

    USERS }o--o{ ROLES : assigned
    USERS ||--o{ REFRESH_TOKENS : owns
    CUSTOMERS ||--o{ INVOICES : billed_to
    SUBSCRIPTIONS }o--|| PLANS : on_plan
    INVOICES ||--o{ PAYMENTS : paid_by

    style USERS fill:#d1e7dd,stroke:#198754
    style ROLES fill:#d1e7dd,stroke:#198754
    style REFRESH_TOKENS fill:#d1e7dd,stroke:#198754
    style CUSTOMERS fill:#f8f9fa,stroke:#adb5bd,stroke-dasharray: 5 5
    style INVOICES fill:#f8f9fa,stroke:#adb5bd,stroke-dasharray: 5 5
    style PLANS fill:#f8f9fa,stroke:#adb5bd,stroke-dasharray: 5 5
    style SUBSCRIPTIONS fill:#f8f9fa,stroke:#adb5bd,stroke-dasharray: 5 5
    style PAYMENTS fill:#f8f9fa,stroke:#adb5bd,stroke-dasharray: 5 5
    style AUDIT_LOGS fill:#f8f9fa,stroke:#adb5bd,stroke-dasharray: 5 5
```

**Legend:** Solid = implemented (`USERS`, `ROLES`, `REFRESH_TOKENS`). Dashed = planned (`CUSTOMERS`, `INVOICES`, `PLANS`, `SUBSCRIPTIONS`, `PAYMENTS`, `AUDIT_LOGS`).

### Connection-bound model factory pattern (all tenant models)

```mermaid
classDiagram
    class TenantConnection {
        +models.Map<string, Model>
        +model(name, schema)
    }
    class getUserModel {
        +getUserModel(conn): Model<User>
    }
    class getRoleModel {
        +getRoleModel(conn): Model<Role>
    }
    class getRefreshTokenModel {
        +getRefreshTokenModel(conn): Model<RefreshToken>
    }
    class getCustomerModel {
        +getCustomerModel(conn): Model<Customer> · planned
    }
    class getInvoiceModel {
        +getInvoiceModel(conn): Model<Invoice> · planned
    }
    TenantConnection <|-- getUserModel
    TenantConnection <|-- getRoleModel
    TenantConnection <|-- getRefreshTokenModel
    TenantConnection <|-- getCustomerModel
    TenantConnection <|-- getInvoiceModel
```

> **Invariant:** Never import globally registered tenant models. Always bind via `req.tenantDb` / connection-bound factories to preserve isolation.

---

## 10. RBAC & Permissions Architecture

### Permission catalogue (final)

```mermaid
flowchart TB
    CAT[(TENANT_PERMISSIONS<br/>frozen allow-list)]
    subgraph DomainGroups
        U[users: create/read/update/delete]
        R[roles: create/read/update/delete]
        C[customers: create/read/update/delete]
        I[invoices: create/read/update/delete]
        S[subscriptions: read/update]
        P[payments: read]
    end
    CAT --> U & R & C & I & S & P
    style CAT fill:#e7f1ff,stroke:#0d6efd
```

### System roles seeded per tenant

```mermaid
flowchart TB
    CAT[Catalogue]
    subgraph Seeded["Seeded per tenant (isSystem = true)"]
        CA[company_admin<br/>all permissions]
        MG[manager<br/>users/roles read-update<br/>+ customers + invoices full<br/>+ subscriptions.read + payments.read]
        AC[accountant<br/>customers.read + invoices<br/>create/read/update + subs.read + pay.read]
        US[user<br/>users.read · customers.read<br/>· invoices.read · subs.read]
    end
    CAT --> CA & MG & AC & US
    style CAT fill:#e7f1ff,stroke:#0d6efd
    style CA fill:#d1e7dd,stroke:#198754
```

### Role → permission matrix

| Permission | company_admin | manager | accountant | user |
|---|:---:|:---:|:---:|:---:|
| users.create | ✓ | | | |
| users.read | ✓ | ✓ | | ✓ |
| users.update | ✓ | ✓ | | |
| users.delete | ✓ | | | |
| roles.create | ✓ | | | |
| roles.read | ✓ | ✓ | | |
| roles.update | ✓ | | | |
| roles.delete | ✓ | | | |
| customers.create | ✓ | ✓ | | |
| customers.read | ✓ | ✓ | ✓ | ✓ |
| customers.update | ✓ | ✓ | | |
| customers.delete | ✓ | ✓ | | |
| invoices.create | ✓ | ✓ | ✓ | |
| invoices.read | ✓ | ✓ | ✓ | ✓ |
| invoices.update | ✓ | ✓ | ✓ | |
| invoices.delete | ✓ | ✓ | | |
| subscriptions.read | ✓ | ✓ | ✓ | ✓ |
| subscriptions.update | ✓ | | | |
| payments.read | ✓ | ✓ | ✓ | |

### Authorization decision flow (planned enforcement)

```mermaid
flowchart TD
    REQ([Protected Request]) --> AUTH{Authenticated?}
    AUTH -- No --> E401[401 Unauthorized]
    AUTH -- Yes --> TEN{Active tenant?}
    TEN -- No --> E403[403 Tenant unavailable]
    TEN -- Yes --> PERM{User role has permission?}
    PERM -- No --> E403b[403 Forbidden]
    PERM -- Yes --> OWN{Resource belongs to<br/>caller's tenant?}
    OWN -- No --> E404[404 (hide cross-tenant existence)]
    OWN -- Yes --> EXEC[Execute service logic]
    EXEC --> AUD[Write audit log (planned)]
    EXEC --> RES([200 JSON])
    style E401 fill:#f8d7da,stroke:#dc3545
    style E403 fill:#f8d7da,stroke:#dc3545
    style E404 fill:#f8d7da,stroke:#dc3545
```

**Rules:**
- Platform administration is separate from tenant administration (explicit boundary if a platform console is added).
- Tenant admins cannot grant platform-level privileges.
- `passwordHash` excluded from all query results; never logged or returned.
- System roles (`isSystem`) cannot have protected keys/permissions edited by tenants.

---

## 11. Complete API Surface

```mermaid
flowchart LR
    subgraph Public["Public (no JWT)"]
        P1[POST /api/tenants<br/>register + provision]
        P2[POST /api/v1/auth/login]
        P3[POST /api/v1/auth/refresh]
        P4[POST /api/v1/auth/logout]
        P5[POST /api/v1/auth/password-reset · planned]
        P6[POST /api/v1/auth/invitations · planned]
        P7[POST /api/v1/webhooks/stripe · Stripe-signed]
        P0[GET /]
    end
    subgraph Protected["Protected (Bearer + tenant + user)"]
        G1[GET /api/v1/users/me]
        G2[roles CRUD · /api/v1/roles · planned]
        G3[users CRUD · /api/v1/users · planned]
        G4[customers CRUD · /api/v1/customers · planned]
        G5[invoices CRUD · /api/v1/invoices · planned]
        G6[invoices issue/void · planned]
        G7[GET /api/v1/plans · planned]
        G8[GET/PATCH /api/v1/subscription · planned]
        G9[POST /api/v1/subscriptions/checkout · planned]
        G10[GET /api/v1/payments · planned]
        G11[GET /health · GET /metrics · planned]
    end
    style Public fill:#d1e7dd,stroke:#198754
    style Protected fill:#e7f1ff,stroke:#0d6efd
```

### Complete endpoint table

| Method | Path | Auth | Phase | Description |
|---|---|---|---|---|
| GET | `/` | Public | 0 | API banner |
| POST | `/api/tenants` | Public (rate-limited) | 1 | Register tenant + first admin |
| GET | `/api/v1/tenants` | Protected | planned | List tenant (registry) |
| POST | `/api/v1/auth/login` | Public (rate-limited) | 3 | Issue access + refresh tokens |
| POST | `/api/v1/auth/refresh` | Refresh cookie | 3 | Rotate refresh token |
| POST | `/api/v1/auth/logout` | Refresh cookie | 3 | Revoke refresh + clear cookie |
| POST | `/api/v1/auth/password-reset` | Public / token | planned | Password reset flow |
| POST | `/api/v1/auth/invitations` | Protected | planned | Create invitation |
| GET | `/api/v1/users/me` | Protected | current | Current user |
| GET/POST | `/api/v1/users` | Protected | planned | User list + create |
| POST | `/api/v1/users/invitations` | Protected | planned | Send invitation |
| PATCH/DELETE | `/api/v1/users/:id` | Protected | planned | Update / deactivate |
| GET/POST/PATCH/DELETE | `/api/v1/roles/*` | Protected | planned | Role CRUD (system-role guarded) |
| GET/POST/PATCH/DELETE | `/api/v1/customers/*` | Protected | planned | Customer CRUD |
| GET/POST/PATCH/DELETE | `/api/v1/invoices/*` | Protected | planned | Invoice CRUD + issue/void |
| GET | `/api/v1/plans` | Protected | planned | Active plan catalogue |
| GET/PATCH | `/api/v1/subscription` | Protected | planned | Tenant subscription state |
| POST | `/api/v1/subscriptions/checkout` | Protected | planned | Stripe checkout session |
| POST | `/api/v1/webhooks/stripe` | Stripe signature | 10 | Durable idempotent webhook |
| GET | `/api/v1/payments` | Protected | planned | Payment history |
| GET | `/health`, `/metrics` | Public / ops | 11 | Health + metrics |

**Response envelopes (final):**

```text
Success:  { "message": "...", "data": { ... } }
Error:    { "message": "...", "errors": [{ "field": "...", "message": "..." }] }
```

---

## 12. Key Sequence Diagrams (Full Flows)

### Protected business request (e.g., `PATCH /api/v1/invoices/:id`)

```mermaid
sequenceDiagram
    autonumber
    actor C as Client
    participant GW as Global Middleware
    participant AU as authenticate
    participant RT as resolveTenant
    participant RU as resolveUser
    participant AZ as authorize (planned)
    participant VAL as validate
    participant SVC as invoice.service
    participant TDB as Tenant DB

    C->>GW: PATCH /api/v1/invoices/:id (Bearer + body)
    GW->>AU: verify JWT → req.auth
    AU-->>GW: req.auth { userId, tenantId }
    GW->>RT: registry lookup active tenant → req.tenant, req.tenantDb
    RT-->>GW: tenant context
    GW->>RU: load user → req.user
    RU-->>GW: req.user
    GW->>AZ: check permission invoices.update
    AZ-->>GW: allowed / 403
    GW->>VAL: Zod body → req.body
    VAL-->>GW: sanitized
    GW->>SVC: update invoice within tenantDb
    SVC->>TDB: verify invoice belongs to this tenant
    SVC->>TDB: compute totals server-side; validate transitions
    SVC-->>GW: result
    GW-->>C: 200 JSON
```

### Invoice creation with server-computed totals

```mermaid
sequenceDiagram
    autonumber
    actor C as Client
    participant SVC as invoice.service
    participant TDB as Tenant DB

    C->>SVC: POST /api/v1/invoices { customerId, lineItems[...] }
    SVC->>TDB: Customer.findById(customerId) within same tenantDb
    alt missing or cross-tenant
        SVC-->>C: 404 / 400
    end
    SVC->>SVC: compute totalMinorUnits server-side<br/>(ignore client-supplied totals)
    SVC->>TDB: Invoice.create({ number, customerId, lineItems,<br/> totalMinorUnits, status: draft })
    TDB-->>SVC: saved invoice
    SVC-->>C: 201 { invoice } (no internal fields leaked)
```

### Stripe checkout + durable webhook (idempotent)

```mermaid
sequenceDiagram
    autonumber
    actor C as Client
    participant R as POST /api/v1/subscriptions/checkout
    participant SVC as subscription.service
    participant STR[Stripe API]
    participant WH as POST /api/v1/webhooks/stripe
    participant REG as Registry Tenant
    participant SUB as Tenant DB subscriptions

    C->>R: choose plan
    R->>SVC: create checkout session (server-side, approved plan)
    SVC->>STR: Stripe.checkout.sessions.create
    STR-->>SVC: session URL
    SVC-->>C: redirect URL

    note over WH: Stripe sends webhook (signature-authenticated,<br/>NOT user JWT)
    STR->>WH: event (raw body for signature verification)
    WH->>WH: verify Stripe signature
    alt invalid signature
        WH-->>STR: 400 (no mutation)
    end
    WH->>REG: persist event ID (unique index) status=processing
    alt duplicate event ID
        WH-->>STR: 200 (idempotent, no double effect)
    end
    WH->>SVC: update subscription/payment by registry tenant ID
    SVC->>SUB: set state active / past_due / etc.
    WH->>REG: mark event succeeded
    WH-->>STR: 200
```

### Cross-tenant isolation security test (two tenants)

```mermaid
flowchart TB
    subgraph TA["Tenant A (attacker context)"]
        TA1[JWT tenantId=A]
    end
    subgraph TB["Tenant B (victim)"]
        TB1[invoice_64f...b]
    end
    TA1 --> Attempt[Attempt: GET /invoices/invoice_64f...b<br/>with tenant A token]
    Attempt --> Resolve[resolveTenant uses JWT tenantId=A<br/>→ tenantDb = tenant_<A>]
    Resolve --> Query[Query invoice_64f...b in tenant_<A>]
    Query --> Result[Not found → 404 (no cross-tenant leak)]
    style Result fill:#d1e7dd,stroke:#198754
    style Attempt fill:#f8d7da,stroke:#dc3545
```

---

## 13. Security Boundaries & Invariants

```mermaid
mindmap
  root((Security<br/>Invariants))
    Tenant Isolation
      databaseName server-generated tenant_<id>
      never trust client tenantId/slug/dbName
      models only from req.tenantDb
      no fallback to central/other tenant
      404 hides cross-tenant existence
    Authentication
      HS256 fixed algorithm
      issuer + audience enforced
      tokenType claim enforced
      access 15m / refresh 7d rotating
      refresh stored SHA-256 hashed
      replay revokes all user sessions
    Secrets & Logging
      passwordHash select:false
      never log passwords/tokens/headers
      secrets ≥ 32 bytes, distinct
      safe JSON errors (no stack traces)
    Input Validation
      Zod strict schemas everywhere
      reject unknown fields
      bcrypt 72-byte password limit
      rate limit public routes
    Business Integrity
      server-computed invoice totals
      nested refs validated within tenant
      system roles isSystem protected
      subscription state not client-settable
    Operations
      graceful shutdown (SIGINT/SIGTERM)
      replica set for transactions
      backups + restore per tenant DB
      migrations versioned across tenants
```

| # | Invariant | Enforced at |
|---|---|---|
| 1 | Tenant DB chosen only from verified JWT + registry | `resolveTenant.js`, `tenantDatabase.service.js` |
| 2 | `databaseName` generated server-side as `tenant_<id>` | `tenant.service.js` |
| 3 | JWT verifies algorithm, issuer, audience, claims | `authenticate.js`, `auth.service.js` |
| 4 | `passwordHash` never selected by default | `user.model.js` (`select:false`) |
| 5 | Refresh tokens stored hashed; atomic rotation | `auth.service.js`, `refreshToken.model.js` |
| 6 | Revoked refresh-token replay revokes all sessions | `auth.service.js` transaction |
| 7 | Env secrets validated (≥32 bytes, distinct) | `config/env.js` |
| 8 | Unknown body fields rejected | Zod `.strict()` |
| 9 | Public registration/login rate-limited | `tenant.routes.js`, `auth.routes.js` |
| 10 | Invoice totals server-computed | `invoices.service.js` (planned) |
| 11 | Webhook idempotency via unique event ID | `webhooks/stripe` (planned) |

---

## 14. Deployment & Infrastructure

```mermaid
flowchart TB
    subgraph Dev["Local Development"]
        APP["Node process<br/>npm start → src/server.js"]
        ENV[".env<br/>MONGODB_URI · JWT_SECRET<br/>JWT_REFRESH_SECRET · PORT · CLIENT_ORIGIN"]
    end
    subgraph Docker["Docker Compose"]
        MONGO[("mongo:7<br/>--replSet rs0<br/>single-node replica set")]
        VOL[(mongo_data volume)]
        MONGO --- VOL
    end
    subgraph Prod["Production (target)"]
        LB[TLS Reverse Proxy<br/>termination + CORS allow-list]
        APP[Express (horizontal replicas)]
        MG[MongoDB replica set / sharded]
        RED[Redis · optional coordination]
        STR[Stripe test/live keys separate]
        BKP[Tenant DB backups + restore]
    end

    APP --> MONGO
    ENV --> APP
    LB --> APP
    APP --> MG & RED & STR & BKP
    note["Replica set REQUIRED for<br/>refresh-token rotation transactions"]

    style Dev fill:#e7f1ff,stroke:#0d6efd
    style Docker fill:#d1e7dd,stroke:#198754
    style Prod fill:#fff3cd,stroke:#e0a800
```

### Startup & graceful shutdown (final wiring)

```mermaid
sequenceDiagram
    autonumber
    participant N as Node process
    participant ENV as validateEnv()
    participant DB as connectDB()
    participant SRV as HTTP server

    N->>ENV: Zod validate environment
    alt invalid
        ENV-->>N: throw → log + exit(1)
    end
    N->>DB: mongoose.connect(MONGODB_URI)
    DB-->>N: connected
    N->>SRV: app.listen(PORT)
    Note over N,SRV: serving requests…

    N-->>N: SIGINT / SIGTERM
    N->>SRV: server.close() (stop accepting)
    N->>DB: mongoose.disconnect()
    N-->>N: process exit code
    Note over N: Force exit(1) if shutdown exceeds SHUTDOWN_TIMEOUT_MS
```

> `registerGracefulShutdown` is wired into `server.js`; `SHUTDOWN_TIMEOUT_MS` bounds the graceful shutdown period.

---

## 15. Configuration / Environment

| Variable | Required | Validation | Purpose |
|---|---|---|---|
| `MONGODB_URI` | yes | non-empty | Central registry + base Mongo connection |
| `JWT_SECRET` | yes | ≥ 32 bytes | Access-token signing |
| `JWT_REFRESH_SECRET` | yes | ≥ 32 bytes, ≠ JWT_SECRET | Refresh-token signing |
| `JWT_REFRESH_TTL` | no | default `7d` | Refresh token lifetime |
| `PORT` | no | positive int, default 5000 | HTTP listen port |
| `SHUTDOWN_TIMEOUT_MS` | no | positive int, default 10000 | Maximum graceful shutdown duration |
| `NODE_ENV` | no | — | `production` → Secure cookies |
| `CLIENT_ORIGIN` | no | exact origin | Credentialed CORS allow-list |
| `STRIPE_SECRET_KEY` | yes (Phase 10) | — | Stripe API key (test/live separate) |
| `STRIPE_WEBHOOK_SECRET` | yes (Phase 10) | — | Webhook signature verification |

```mermaid
flowchart LR
    D[dotenv.config] --> V[Zod envSchema.safeParse]
    V -->|success| OK[validated env → server starts]
    V -->|failure| FAIL[aggregate all issues → throw<br/>"Invalid environment configuration: ..."]
```

> `.env` is ignored; real credentials never committed. Production uses secret management, not `.env`.

---

## 16. Testing Strategy

```mermaid
flowchart TB
    subgraph Existing["Existing (node --test)"]
        T1[authCookie.test.js]
        T2[authRefreshToken.test.js]
        T3[tenantProvisioning.test.js]
        T4[tenantRegistrationLimiter.test.js]
    end
    subgraph Target["Complete test layers"]
        U[Unit: validators · hashing · JWT claims ·<br/>permission checks · invoice math · state transitions]
        I[Integration: models · indexes · provisioning ·<br/>login · middleware order · API routes]
        SEC[Security: Tenant A vs Tenant B cross-access<br/>attempts (IDs, headers, body, query, roles)]
        F[Failure: DB down · provisioning interrupt ·<br/>duplicate registration · bad Stripe signature ·<br/>duplicate/out-of-order webhook · Redis down]
        L[Load: connection-cache growth · pagination ·<br/>auth bursts · webhook bursts]
    end
    SEC --> ISO{Isolation holds?<br/>zero cross-tenant leaks}
    style SEC fill:#fff3cd,stroke:#e0a800
```

**Minimum release checklist:**
- Tenant registration creates initial admin; never discards owner details.
- JWT validates signature, expiry, issuer, audience, claims.
- Protected APIs resolve active tenant from verified claims + registry.
- Tenant models always come from resolved tenant DB.
- Permission checks and resource-ownership checks both enforced.
- Cross-tenant access discloses nothing and mutates nothing.
- Passwords, JWTs, invitation tokens, webhook secrets, payment data never logged/returned.
- Duplicate webhook events → one durable result.
- Errors safe & consistent; logs carry request ID.
- Backup restore, migrations, deployment, rollback, secret rotation documented.

---

## 17. Phase-by-Phase Roadmap to Completion

```mermaid
flowchart LR
    subgraph P0["Phase 0 · Baseline"]
        P0a[Env validation · shutdown wiring]
        P0b[Centralized errors · 404 · request IDs]
    end
    subgraph P1["Phase 1 · Registration"]
        P1a[Finalize registration contract]
        P1b[Zod strict schema · 409 duplicate slug]
    end
    subgraph P2["Phase 2 · Provisioning"]
        P2a[Tenant DB + indexes + roles + admin]
        P2b[Provisioning state machine + retry]
    end
    subgraph P3["Phase 3 · Auth"]
        P3a[Login / refresh rotation / logout]
        P3b[Password reset · invitations]
    end
    subgraph P4["Phase 4 · Tenant Context"]
        P4a[resolveTenant on every protected route]
    end
    subgraph P5["Phase 5 · RBAC"]
        P5a[authorize middleware + enforcement]
    end
    subgraph P6["Phase 6 · Users/Roles"]
        P6a[Role CRUD · user CRUD · invitations]
    end
    subgraph P7["Phase 7 · Customers"]
        P7a[Customer CRUD]
    end
    subgraph P8["Phase 8 · Invoices"]
        P8a[Invoice CRUD · money/state rules]
    end
    subgraph P9["Phase 9 · Plans/Subscriptions"]
        P9a[Plan catalogue · subscription state]
    end
    subgraph P10["Phase 10 · Stripe"]
        P10a[Checkout · idempotent webhooks]
    end
    subgraph P11["Phase 11 · Ops"]
        P11a[Health · metrics · logs · backups]
    end
    subgraph P12["Phase 12 · Testing"]
        P12a[Unit/integration/security/load tests]
    end

    P0 --> P1 --> P2 --> P3 --> P4 --> P5 --> P6 --> P7 --> P8 --> P9 --> P10 --> P11 --> P12
    style P0 fill:#d1e7dd
    style P1 fill:#d1e7dd
    style P2 fill:#d1e7dd
    style P3 fill:#d1e7dd
    style P4 fill:#d1e7dd
    style P5 fill:#fff3cd
    style P6 fill:#fff3cd
    style P7 fill:#fff3cd
    style P8 fill:#fff3cd
    style P9 fill:#fff3cd
    style P10 fill:#fff3cd
    style P11 fill:#fff3cd
    style P12 fill:#fff3cd
```

### Phase summary table

| Phase | Theme | Implemented | Remaining |
|---|---|---|---|
| 0 | Baseline (env, errors, shutdown) | Partial | wire shutdown, error handler, 404, request IDs |
| 1 | Tenant registration | ✅ | none |
| 2 | Provisioning + first admin | ✅ | none |
| 3 | Authentication + sessions | ✅ | password reset, invitations |
| 4 | Tenant context on protected routes | ✅ | none |
| 5 | RBAC & permissions | Catalogue + seeding done | `authorize` enforcement |
| 6 | User & role APIs | `/me` only | full CRUD + invitations |
| 7 | Customers | — | full CRUD |
| 8 | Invoices | — | full CRUD + money/state |
| 9 | Plans & subscriptions | — | catalogue + state |
| 10 | Stripe + webhooks | — | checkout + idempotent webhooks |
| 11 | Observability & hardening | — | health, metrics, logs, backups |
| 12 | Automated verification | Partial tests | full suite + security tests |

---

## 18. Appendix: File Responsibilities & Glossary

### File responsibilities (target state)

| File | Responsibility |
|---|---|
| `src/app.js` | Express app, global middleware, route mounting |
| `src/server.js` | validateEnv → connectDB → listen; wire graceful shutdown |
| `src/config/env.js` | Zod env schema + `validateEnv()` |
| `src/config/database.js` | `mongoose.connect` + exported `mongoose` |
| `src/config/shutdown.js` | Graceful SIGINT/SIGTERM handler |
| `src/config/security.js` | CORS, rate limits, security headers (planned) |
| `src/config/billing.js` | Stripe keys + webhook secret (planned) |
| `src/middleware/validate.js` | Generic Zod validation → 400 |
| `src/middleware/authenticate.js` | JWT verify → `req.auth` |
| `src/middleware/resolveTenant.js` | Registry lookup → `req.tenant`, `req.tenantDb` |
| `src/middleware/resolveUser.js` | Tenant user lookup → `req.user` |
| `src/middleware/authorize.js` | Permission gate → 401/403 (planned) |
| `src/middleware/notFound.js` | 404 handler (planned) |
| `src/middleware/errorHandler.js` | Centralized safe JSON errors (planned) |
| `src/middleware/requestId.js` | Request ID + structured logs (planned) |
| `src/services/tenantDatabase.service.js` | `getTenantDatabase()` → cached `useDb()` |
| `src/services/tenantProvisioning.service.js` | Provisioning orchestrator + retry |
| `src/modules/tenants/*` | Registration + provisioning |
| `src/modules/auth/*` | Login, refresh rotation, logout, resets, invites |
| `src/modules/users/*` | User model factory + CRUD |
| `src/modules/roles/*` | Role model factory + CRUD |
| `src/modules/permissions/permission.constants.js` | Frozen permission catalogue |
| `src/modules/customers/*` | Customer CRUD (planned) |
| `src/modules/invoices/*` | Invoice CRUD + money/state (planned) |
| `src/modules/plans/*` | Plan catalogue (planned) |
| `src/modules/subscriptions/*` | Subscription state (planned) |
| `src/modules/payments/*` | Payment records (planned) |
| `src/modules/auditLogs/*` | Immutable audit trail (planned) |

### Glossary

- **Tenant** — a customer organization with its own isolated MongoDB database.
- **Registry** — central `tenants` collection mapping tenant → database name + status.
- **`getTenantDatabase()`** — single trusted path from tenant ID → tenant DB connection.
- **Access token** — short-lived JWT in `Authorization: Bearer` header.
- **Refresh token** — long-lived token in HttpOnly cookie, stored hashed, rotated on use.
- **Provisioning** — one-time setup of a new tenant (indexes, roles, first admin).
- **System role** — immutable built-in role (`isSystem: true`) seeded per tenant.
- **Idempotency** — processing the same event multiple times produces one durable effect.

---

*This document is the single source of truth for the complete CompanyHub backend design, covering current implementation through final production-ready completion. Diagrams use Mermaid and render in GitHub, VS Code Markdown preview, and most modern markdown viewers.*
