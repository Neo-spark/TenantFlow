const bcrypt = require("bcrypt");
const Tenant = require("./tenant.model");
const getRoleModel = require("../roles/role.model");
const getUserModel = require("../users/user.model");
const { getTenantDatabase } = require("../../services/tenantDatabase.service");
const { TENANT_PERMISSIONS } = require("../permissions/permission.constants");

const BCRYPT_ROUNDS = 12;

const BUILT_IN_ROLES = Object.freeze([
    {
        key: "company_admin",
        name: "Company Admin",
        permissions: TENANT_PERMISSIONS
    },
    {
        key: "manager",
        name: "Manager",
        permissions: [
            "users.read",
            "users.update",
            "roles.read",
            "customers.create",
            "customers.read",
            "customers.update",
            "customers.delete",
            "invoices.create",
            "invoices.read",
            "invoices.update",
            "invoices.delete",
            "subscriptions.read",
            "payments.read"
        ]
    },
    {
        key: "accountant",
        name: "Accountant",
        permissions: [
            "customers.read",
            "invoices.create",
            "invoices.read",
            "invoices.update",
            "subscriptions.read",
            "payments.read"
        ]
    },
    {
        key: "user",
        name: "User",
        permissions: [
            "users.read",
            "customers.read",
            "invoices.read",
            "subscriptions.read"
        ]
    }
]);

const initializeTenantIndexes = async (Role, User) => {
    await Promise.all([Role.init(), User.init()]);
};

const seedBuiltInRoles = async (Role) => {
    const roles = {};

    for (const role of BUILT_IN_ROLES) {
        roles[role.key] = await Role.findOneAndUpdate(
            { key: role.key },
            {
                $set: {
                    name: role.name,
                    permissions: role.permissions,
                    isSystem: true
                }
            },
            {
                upsert: true,
                returnDocument: "after",
                setDefaultsOnInsert: true
            }
        );
    }

    return roles;
};

const ensureAdminUser = async (User, adminRole, owner) => {
    let admin = null;

    if (owner && owner.email) {
        admin = await User.findOne({ email: owner.email });
    }

    if (!admin) {
        admin = await User.findOne({ roles: adminRole._id });
    }

    if (admin) {
        const hasAdminRole = admin.roles.some(
            (roleId) => roleId.equals(adminRole._id)
        );

        if (!hasAdminRole) {
            admin.roles.push(adminRole._id);
            await admin.save();
        }

        return admin;
    }

    if (!owner) {
        throw new Error(
            "Owner details are required to complete tenant provisioning"
        );
    }

    const passwordHash = await bcrypt.hash(owner.password, BCRYPT_ROUNDS);

    try {
        return await User.create({
            name: owner.name,
            email: owner.email,
            passwordHash,
            roles: [adminRole._id]
        });
    } catch (error) {
        if (error.code !== 11000) {
            throw error;
        }

        const existing = await User.findOne({ email: owner.email });

        if (!existing) {
            throw error;
        }

        return existing;
    }
};

const provisionTenant = async (tenant, owner) => {
    tenant.status = "provisioning";
    tenant.provisioningAttempts = (tenant.provisioningAttempts || 0) + 1;
    tenant.lastProvisioningError = null;
    await tenant.save();

    try {
        const tenantDb = await getTenantDatabase(tenant._id, {
            requireActive: false
        });

        const Role = getRoleModel(tenantDb);
        const User = getUserModel(tenantDb);

        await initializeTenantIndexes(Role, User);

        const roles = await seedBuiltInRoles(Role);
        const admin = await ensureAdminUser(User, roles.company_admin, owner);

        tenant.status = "active";
        tenant.provisionedAt = new Date();
        tenant.lastProvisioningError = null;
        await tenant.save();

        return {
            tenantId: tenant._id.toString(),
            adminId: admin._id.toString(),
            adminEmail: admin.email
        };
    } catch (error) {
        tenant.status = "failed";
        tenant.lastProvisioningError = String(error.message || error).slice(0, 500);

        try {
            await tenant.save();
        } catch (saveError) {
            console.error(
                "Failed to persist provisioning failure state:",
                saveError.message
            );
        }

        throw error;
    }
};

const retryTenantProvisioning = async ({ tenantId, owner }) => {
    const tenant = await Tenant.findById(tenantId).select("+ownerEmail");

    if (!tenant) {
        const error = new Error("Tenant not found");
        error.statusCode = 404;
        throw error;
    }

    if (tenant.status === "active") {
        const error = new Error("Tenant is already active");
        error.statusCode = 409;
        throw error;
    }

    if (tenant.status !== "failed" && tenant.status !== "provisioning") {
        const error = new Error("Tenant is not in a retryable state");
        error.statusCode = 409;
        throw error;
    }

    if (
        owner &&
        owner.email &&
        tenant.ownerEmail &&
        owner.email.toLowerCase() !== tenant.ownerEmail.toLowerCase()
    ) {
        const error = new Error(
            "Owner email does not match the registered tenant owner"
        );
        error.statusCode = 403;
        throw error;
    }

    return provisionTenant(tenant, owner);
};

module.exports = {
    provisionTenant,
    retryTenantProvisioning,
    initializeTenantIndexes,
    BUILT_IN_ROLES
};
