const crypto = require("crypto");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const Tenant = require("../tenants/tenant.model");
const getUserModel = require("../users/user.model");
const getRefreshTokenModel = require("./refreshToken.model");
const { getTenantDatabase } = require("../../services/tenantDatabase.service");

const ACCESS_TOKEN_TTL = "15m";
const REFRESH_TOKEN_TTL = process.env.JWT_REFRESH_TTL || "7d";
const ISSUER = "companyhub-api";
const ACCESS_AUDIENCE = "companyhub-client";
const REFRESH_AUDIENCE = "companyhub-refresh";

const getAccessSecret = () => {
    const secret = process.env.JWT_SECRET;
    if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
        throw new Error("JWT_SECRET must be configured with at least 32 bytes");
    }
    return secret;
};

const getRefreshSecret = () => {
    const secret = process.env.JWT_REFRESH_SECRET;
    if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
        throw new Error("JWT_REFRESH_SECRET must be configured with at least 32 bytes");
    }
    if (secret === process.env.JWT_SECRET) {
        throw new Error("JWT_REFRESH_SECRET must differ from JWT_SECRET");
    }
    return secret;
};

const hashToken = (token) => {
    return crypto.createHash("sha256").update(token).digest("hex");
};

const signAccessToken = (userId, tenantId) => {
    return jwt.sign(
        { tenantId: tenantId.toString(), tokenType: "access" },
        getAccessSecret(),
        {
            algorithm: "HS256",
            subject: userId.toString(),
            issuer: ISSUER,
            audience: ACCESS_AUDIENCE,
            expiresIn: ACCESS_TOKEN_TTL,
            jwtid: crypto.randomUUID()
        }
    );
};

const signRefreshToken = (userId, tenantId) => {
    return jwt.sign(
        { tenantId: tenantId.toString(), tokenType: "refresh" },
        getRefreshSecret(),
        {
            algorithm: "HS256",
            subject: userId.toString(),
            issuer: ISSUER,
            audience: REFRESH_AUDIENCE,
            expiresIn: REFRESH_TOKEN_TTL,
            jwtid: crypto.randomUUID()
        }
    );
};

const buildAuthPayload = (accessToken, refreshToken, refreshTokenExpiresAt, user, tenant) => {
    return {
        accessToken,
        refreshToken,
        refreshTokenExpiresAt,
        tokenType: "Bearer",
        expiresIn: ACCESS_TOKEN_TTL,
        refreshExpiresIn: REFRESH_TOKEN_TTL,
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

const issueTokens = async (RefreshToken, user, tenant) => {
    const accessToken = signAccessToken(user._id, tenant._id);
    const refreshToken = signRefreshToken(user._id, tenant._id);
    const decoded = jwt.decode(refreshToken);

    await RefreshToken.create({
        userId: user._id,
        tokenHash: hashToken(refreshToken),
        expiresAt: new Date(decoded.exp * 1000)
    });

    return buildAuthPayload(
        accessToken,
        refreshToken,
        new Date(decoded.exp * 1000),
        user,
        tenant
    );
};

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
    const RefreshToken = getRefreshTokenModel(tenantDb);

    const user = await User.findOne({ email }).select("+passwordHash");

    if (!user || user.status !== "active") {
        return null;
    }

    const passwordMatches = await bcrypt.compare(password, user.passwordHash);

    if (!passwordMatches) {
        return null;
    }

    return issueTokens(RefreshToken, user, tenant);
};

const refresh = async ({ refreshToken }) => {
    if (typeof refreshToken !== "string" || !refreshToken) {
        return null;
    }

    const secret = getRefreshSecret();
    let payload;

    try {
        payload = jwt.verify(refreshToken, secret, {
            algorithms: ["HS256"],
            issuer: ISSUER,
            audience: REFRESH_AUDIENCE
        });
    } catch (error) {
        return null;
    }

    if (payload.tokenType !== "refresh" || !payload.sub || !payload.tenantId) {
        return null;
    }

    const tenant = await Tenant.findOne({
        _id: payload.tenantId,
        status: "active"
    }).select("_id name slug");

    if (!tenant) {
        return null;
    }

    const tenantDb = await getTenantDatabase(tenant._id);
    const User = getUserModel(tenantDb);
    const RefreshToken = getRefreshTokenModel(tenantDb);

    const user = await User.findById(payload.sub);

    if (!user || user.status !== "active") {
        return null;
    }

    const accessToken = signAccessToken(user._id, tenant._id);
    const replacementToken = signRefreshToken(user._id, tenant._id);
    const decoded = jwt.decode(replacementToken);
    const tokenHash = hashToken(refreshToken);
    const replacementTokenHash = hashToken(replacementToken);
    const session = await tenantDb.startSession();
    let rotated = false;

    try {
        await session.withTransaction(async () => {
            rotated = false;
            const now = new Date();
            const stored = await RefreshToken.findOneAndUpdate(
                {
                    tokenHash,
                    revokedAt: null,
                    expiresAt: { $gt: now }
                },
                {
                    $set: {
                        revokedAt: now,
                        replacedByTokenHash: replacementTokenHash
                    }
                },
                { new: false, session }
            );

            if (!stored) {
                const replayed = await RefreshToken.findOne(
                    { tokenHash },
                    null,
                    { session }
                );

                if (replayed && replayed.revokedAt && replayed.replacedByTokenHash) {
                    await RefreshToken.updateMany(
                        { userId: replayed.userId, revokedAt: null },
                        { $set: { revokedAt: now } },
                        { session }
                    );
                }
                return;
            }

            await RefreshToken.create([{
                userId: user._id,
                tokenHash: replacementTokenHash,
                expiresAt: new Date(decoded.exp * 1000)
            }], { session });
            rotated = true;
        });
    } finally {
        await session.endSession();
    }

    if (!rotated) {
        return null;
    }

    return buildAuthPayload(
        accessToken,
        replacementToken,
        new Date(decoded.exp * 1000),
        user,
        tenant
    );
};

const logout = async ({ refreshToken }) => {
    if (typeof refreshToken !== "string" || !refreshToken) {
        return false;
    }

    const secret = getRefreshSecret();
    let payload;

    try {
        payload = jwt.verify(refreshToken, secret, {
            algorithms: ["HS256"],
            issuer: ISSUER,
            audience: REFRESH_AUDIENCE,
            ignoreExpiration: true
        });
    } catch (error) {
        return false;
    }

    if (payload.tokenType !== "refresh" || !payload.tenantId) {
        return false;
    }

    const tenantDb = await getTenantDatabase(payload.tenantId, {
        requireActive: false
    });
    const RefreshToken = getRefreshTokenModel(tenantDb);

    const result = await RefreshToken.updateOne(
        { tokenHash: hashToken(refreshToken), revokedAt: null },
        { $set: { revokedAt: new Date() } }
    );

    return result.modifiedCount > 0;
};

module.exports = { login, refresh, logout };
