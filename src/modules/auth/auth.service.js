const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const Tenant = require("../tenants/tenant.model");
const getUserModel = require("../users/user.model");
const { getTenantDatabase } = require("../../services/tenantDatabase.service");

const login = async ({ tenantSlug, email, password }) => {
    const tenant = await Tenant.findOne({
        slug: tenantSlug,
        status: "active"
    }).select("_id name slug");

    if (!tenant) {
        return null;
    }

    const tenantDb = await getTenantDatabase(tenant._id);
    const User = getUserModel(tenantDb);

    const user = await User.findOne({ email }).select("+passwordHash");

    if (!user || user.status !== "active") {
        return null;
    }

    const passwordMatches = await bcrypt.compare(password, user.passwordHash);

    if (!passwordMatches) {
        return null;
    }

    const secret = process.env.JWT_SECRET;
    if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
        throw new Error("JWT_SECRET must be configured with at least 32 bytes");
    }

    const accessToken = jwt.sign(
        { tenantId: tenant._id.toString() },
        secret,
        {
            algorithm: "HS256",
            subject: user._id.toString(),
            issuer: "companyhub-api",
            audience: "companyhub-client",
            expiresIn: "15m"
        }
    );

    return {
        accessToken,
        tokenType: "Bearer",
        expiresIn: "15m",
        user: {
            id: user._id.toString(),
            name: user.name,
            email: user.email
        },
        tenant: {
            id: tenant._id.toString(),
            name: tenant.name,
            slug: tenant.slug
        }
    };
};

module.exports = { login };