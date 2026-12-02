const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true
        },
        email: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true
        },
        passwordHash: {
            type: String,
            required: true,
            select: false
        },
        roles: [{
            type: mongoose.Schema.Types.ObjectId,
            ref: "Role"
        }],
        status: {
            type: String,
            enum: ["active", "inactive"],
            default: "active"
        }
    },
    {
        timestamps: true,
        collection: "users"
    }
);

const getUserModel = (tenantConnection) => {
    return tenantConnection.models.User
        || tenantConnection.model("User", userSchema);
};

module.exports = getUserModel;