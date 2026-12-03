const mongoose = require("mongoose");

const refreshTokenSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true
        },
        tokenHash: {
            type: String,
            required: true,
            unique: true
        },
        expiresAt: {
            type: Date,
            required: true
        },
        revokedAt: {
            type: Date,
            default: null
        },
        replacedByTokenHash: {
            type: String,
            default: null
        }
    },
    {
        timestamps: true,
        collection: "refresh_tokens"
    }
);

refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const getRefreshTokenModel = (tenantConnection) => {
    return tenantConnection.models.RefreshToken
        || tenantConnection.model("RefreshToken", refreshTokenSchema);
};

module.exports = getRefreshTokenModel;
