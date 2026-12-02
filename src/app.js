const express = require("express");
const cors = require("cors");
const tenantRoutes = require("./modules/tenants/tenant.routes");

const app = express();
app.use(cors());
app.use(express.json());
app.use("/api/tenants", tenantRoutes);

app.get("/", (req, res) => {
    res.json({
        message: "CompanyHub SaaS API is running"
    });
});

module.exports = app;