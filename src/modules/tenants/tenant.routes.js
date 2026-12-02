const express = require("express");
const validate = require("../../middleware/validate");
const { createTenantSchema } = require("./tenant.validator");
const { createTenantController } = require("./tenant.controller");

const router = express.Router();

router.post(
    "/",
    validate(createTenantSchema),
    createTenantController
);

module.exports = router;