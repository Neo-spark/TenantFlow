const mongoose = require("mongoose");

const roleSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true
        },
        key: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true
        },
        permissions: {
            type: [String],
            default: []
        },
        isSystem: {
            type: Boolean,
            default: false
        }
    },
    {
        timestamps: true,
        collection: "roles"
    }
);

const getRoleModel = (tenantConnection) => {
    return tenantConnection.models.Role
        || tenantConnection.model("Role", roleSchema);
};

module.exports = getRoleModel;