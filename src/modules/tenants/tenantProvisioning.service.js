const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const getRoleModel = require("../roles/role.model");
const getUserModel = require("../users/user.model");
const { TENANT_PERMISSIONS } = require("../permissions/permission.constants");

const provisionTenant = async (tenant, owner) => {
    try {
        const tenantDb = mongoose.connection.useDb(tenant.databaseName, {
            useCache: true
        });

        const Role = getRoleModel(tenantDb);
        const User = getUserModel(tenantDb);

        const adminRole = await Role.create({
            name: "Company Admin",
            key: "company_admin",
            permissions: TENANT_PERMISSIONS,
            isSystem: true
        });

        const passwordHash = await bcrypt.hash(owner.password, 12);

        const admin = await User.create({
            name: owner.name,
            email: owner.email,
            passwordHash,
            roles: [adminRole._id]
        });

        tenant.status = "active";
        await tenant.save();

        return {
            tenantId: tenant._id.toString(),
            adminId: admin._id.toString(),
            adminEmail: admin.email
        };
    } catch (error) {
        tenant.status = "failed";
        await tenant.save();
        throw error;
    }
};

module.exports = { provisionTenant };