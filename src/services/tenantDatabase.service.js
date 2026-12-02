const mongoose = require("mongoose");
const Tenant = require("../modules/tenants/tenant.model");

const getTenantDatabase = async (tenantId, options = {}) => {
    const { requireActive = true } = options;

    if (!mongoose.isValidObjectId(tenantId)) {
        throw new TypeError("Invalid tenant ID");
    }

    const tenant = await Tenant.findById(tenantId)
        .select("databaseName status");

    if (!tenant) {
        throw new Error("Tenant not found");
    }

    if (requireActive && tenant.status !== "active") {
        throw new Error("Tenant not found or inactive");
    }

    return mongoose.connection.useDb(tenant.databaseName, {
        useCache: true
    });
};

module.exports = { getTenantDatabase };