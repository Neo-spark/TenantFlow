const TENANT_PERMISSIONS = Object.freeze([
    "users.create",
    "users.read",
    "users.update",
    "users.delete",
    "roles.create",
    "roles.read",
    "roles.update",
    "roles.delete",
    "customers.create",
    "customers.read",
    "customers.update",
    "customers.delete",
    "invoices.create",
    "invoices.read",
    "invoices.update",
    "invoices.delete",
    "subscriptions.read",
    "subscriptions.update",
    "payments.read"
]);

module.exports = { TENANT_PERMISSIONS };