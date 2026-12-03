# TenantFlow
A scalable multi-tenant SaaS platform built with Node.js, Express.js, MongoDB, and Mongoose. Features secure JWT authentication, RBAC, tenant isolation, user and customer management, invoicing, subscription billing, and payment processing with a modular backend architecture.

Configure `JWT_SECRET` and a distinct `JWT_REFRESH_SECRET`, each with at least 32 bytes. Set `CLIENT_ORIGIN` to the exact browser client origin to enable credentialed CORS for the HttpOnly refresh-token cookie. The cookie is HttpOnly, SameSite=Strict, scoped to `/api/v1/auth`, and Secure in production. Refresh-token rotation uses MongoDB transactions, so use a replica set; the local Compose database initializes a single-node replica set.
