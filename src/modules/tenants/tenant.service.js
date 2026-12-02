const mongoose = require("mongoose");
const Tenant = require("./tenant.model");
const { provisionTenant } = require("./tenantProvisioning.service");

const createTenant = async ({ name, slug, owner }) => {
    if (typeof name !== "string" || typeof slug !== "string") {
        throw new TypeError("Tenant name and slug must be strings");
    }

    const cleanName = name.trim();
    const cleanSlug = slug.trim().toLowerCase();

    if (!cleanName || !cleanSlug) {
        throw new Error("Tenant name and slug are required");
    }

    const tenantId = new mongoose.Types.ObjectId();

    const tenant = await Tenant.create({
        _id: tenantId,
        name: cleanName,
        slug: cleanSlug,
        databaseName: `tenant_${tenantId.toString()}`,
        ownerEmail: owner && owner.email ? owner.email.trim().toLowerCase() : undefined
    });

    await provisionTenant(tenant, owner);

    return {
        id: tenant._id.toString(),
        name: tenant.name,
        slug: tenant.slug,
        status: tenant.status,
        createdAt: tenant.createdAt
    };
};

module.exports = { createTenant };