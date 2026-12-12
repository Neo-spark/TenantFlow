const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const tenantRoutes = require("./modules/tenants/tenant.routes");
const authRoutes = require("./modules/auth/auth.routes");
const userRoutes=require("./modules/users/user.routes");
const notFound=require("./middleware/notFound");
const errorHandler = require("./middleware/errorHandler");

const app = express();
app.use(cors({
    origin: process.env.CLIENT_ORIGIN || false,
    credentials: true
}));
app.use(express.json());
app.use(cookieParser());
app.use("/api/tenants", tenantRoutes);
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/users", userRoutes);
app.get("/", (req, res) => {
    res.json({
        message: "CompanyHub SaaS API is running"
    });
});

app.use(notFound);
app.use(errorHandler);
module.exports = app;