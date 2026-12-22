const pino = require("pino");

module.exports = pino({
    level: process.env.LOG_LEVEL || "info",
    redact: {
        paths: [
            'req.headers.authorization',
            'req.headers.cookie',
            'req.headers["set-cookie"]',
            "req.headers.x-api-key",
            "req.body.password",
            "req.body.token",
            "req.body.accessToken",
            "req.body.refreshToken",
            "req.body.cardNumber",
            "req.body.cvv",
            "req.body.paymentToken",
            "req.body.clientSecret"
        ],
        censor: "[REDACTED]"
    }
});