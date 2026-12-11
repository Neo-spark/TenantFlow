const express = require("express");
const authenticate = require("../../middleware/authenticate");
const resolveTenant = require("../../middleware/resolveTenant");
const resolveUser = require("../../middleware/resolveUser");
const { getCurrentUserController } = require("./user.controller");
const { authorize } = require("../../middleware/authorize");
const router = express.Router();

router.get(
    "/me",
    authenticate,
    resolveTenant,
    resolveUser,
    authorize("read:users"),
    getCurrentUserController
);

module.exports = router; 