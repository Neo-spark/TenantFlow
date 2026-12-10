const jwt = require("jsonwebtoken");

const authenticate = (req, res, next) => {
    const match = /^Bearer\s+(\S+)$/i.exec(req.get("authorization") || "");

    if (!match) {
        return res.status(401).json({ message: "Authentication required" });
    }

    const secret = process.env.JWT_SECRET;

    if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
        return next(new Error("JWT_SECRET is not configured correctly"));
    }

    try {
        const payload = jwt.verify(match[1], secret, {
            algorithms: ["HS256"],
            issuer: "companyhub-api",
            audience: "companyhub-client"
        });

        if (
            typeof payload === "string"
            || payload.tokenType !== "access"
            || typeof payload.sub !== "string"
            || typeof payload.tenantId !== "string"
            || typeof payload.exp !== "number"
        ) {
            return res.status(401).json({ message: "Invalid authentication token" });
        }

        req.auth = {
            userId: payload.sub,
            tenantId: payload.tenantId
        };

        return next();
    } catch {
        return res.status(401).json({ message: "Invalid authentication token" });
    }
};

module.exports = authenticate;