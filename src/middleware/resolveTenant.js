
const mongoose = require("mongoose");
const Tenant = require("../modules/tenants/tenant.model");
const { getTenantDatabase } = require("../services/tenantDatabase.service");

const resolveTenant = async (req, res, next) => {
    const tenantId = req.auth?.tenantId;

    if (typeof tenantId !== "string" || !mongoose.isValidObjectId(tenantId)) {
        return res.status(401).json({ message: "Invalid authentication" });
    }

    try {
        const tenant = await Tenant.findOne({
            _id: tenantId,
            status: "active"
        }).select("_id name slug");

        if (!tenant) {
            return res.status(403).json({ message: "Tenant is unavailable" });
        }

        req.tenant = tenant;
        req.tenantDb = await getTenantDatabase(tenantId);

        return next();
    } catch (error) {
        return next(error);
    }
};

module.exports = resolveTenant;