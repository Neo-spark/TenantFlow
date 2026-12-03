const express = require("express");
const { rateLimit } = require("express-rate-limit");
const validate = require("../../middleware/validate");
const { loginSchema } = require("./auth.validator");
const { loginController } = require("./auth.controller");

const router = express.Router();

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false
});

router.post(
    "/login",
    loginLimiter,
    validate(loginSchema),
    loginController
);

module.exports = router;