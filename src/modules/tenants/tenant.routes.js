const express = require("express");
const { rateLimit } = require("express-rate-limit");
const validate = require("../../middleware/validate");
const { createTenantSchema } = require("./tenant.validator");
const { createTenantController } = require("./tenant.controller");

const router = express.Router();
const tenantRegistrationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        message: "Too many tenant registration attempts. Please try again later."
    }
});

router.post(
    "/",
    tenantRegistrationLimiter,
    validate(createTenantSchema),
    createTenantController
);

module.exports = router;