const getRoleModel = require("../modules/roles/role.model");
const { TENANT_PERMISSIONS } = require("../modules/permissions/permission.constants");

const authorize = (...requiredPermissions) => {
    if (
        requiredPermissions.length === 0
        || requiredPermissions.some(
            (permission) => !TENANT_PERMISSIONS.includes(permission)
        )
    ) {
        throw new Error("authorize requires valid permissions");
    }

    return async (req, res, next) => {
        if (!req.auth || !req.tenantDb || !req.user) {
            return res.status(401).json({ message: "Authentication required" });
        }

        try {
            const Role = getRoleModel(req.tenantDb);
            const roles = await Role.find({
                _id: { $in: req.user.roles }
            }).select("permissions");

            const grantedPermissions = new Set(
                roles.flatMap((role) => role.permissions)
            );

            const isAuthorized = requiredPermissions.every(
                (permission) => grantedPermissions.has(permission)
            );

            if (!isAuthorized) {
                return res.status(403).json({ message: "Insufficient permissions" });
            }

            return next();
        } catch (error) {
            return next(error);
        }
    };
};

module.exports = authorize;