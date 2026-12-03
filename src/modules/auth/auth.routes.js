const express = require("express");
const { rateLimit } = require("express-rate-limit");
const validate = require("../../middleware/validate");
const { loginSchema, emptyBodySchema } = require("./auth.validator");
const {
    loginController,
    refreshController,
    logoutController
} = require("./auth.controller");

const router = express.Router();

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false
});

const refreshLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: "draft-8",
    legacyHeaders: false
});

router.post(
    "/login",
    loginLimiter,
    validate(loginSchema),
    loginController
);

router.post(
    "/refresh",
    refreshLimiter,
    validate(emptyBodySchema),
    refreshController
);

router.post(
    "/logout",
    refreshLimiter,
    validate(emptyBodySchema),
    logoutController
);

module.exports = router;
