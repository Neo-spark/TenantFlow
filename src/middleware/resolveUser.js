const mongoose = require("mongoose");
const getUserModel = require("../modules/users/user.model");

const resolveUser = async (req, res, next) => {
    const userId = req.auth?.userId;

    if (
        typeof userId !== "string"
        || !mongoose.isValidObjectId(userId)
        || !req.tenantDb
    ) {
        return res.status(401).json({ message: "Invalid authentication" });
    }

    try {
        const User = getUserModel(req.tenantDb);
        const user = await User.findOne({
            _id: userId,
            status: "active"
        }).select("_id name email roles");

        if (!user) {
            return res.status(401).json({ message: "User is unavailable" });
        }

        req.user = user;
        return next();
    } catch (error) {
        return next(error);
    }
};

module.exports = resolveUser;