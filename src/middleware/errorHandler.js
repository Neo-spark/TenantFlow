const clientErrorStatuses = new Set([400, 401, 403, 404, 409, 422, 429]);

const publicMessages = {
    400: "Invalid request",
    401: "Authentication required",
    403: "Access denied",
    404: "Resource not found",
    409: "Conflict",
    422: "Validation failed",
    429: "Too many requests",
    500: "Internal server error"
};

const getStatusCode = (error) => {
    if (error.code === 11000) {
        return 409;
    }

    if (
        error.name === "ZodError"
        || error.name === "ValidationError"
    ) {
        return 400;
    }

    if (
        error.name === "JsonWebTokenError"
        || error.name === "TokenExpiredError"
        || error.name === "NotBeforeError"
    ) {
        return 401;
    }

    const statusCode = error.statusCode || error.status;
    return clientErrorStatuses.has(statusCode) ? statusCode : 500;
};

const isDuplicateKeyError = (error) => error.code === 11000;

const errorHandler = (error, req, res, next) => {
    if (res.headersSent) {
        return next(error);
    }

    const statusCode = getStatusCode(error);
    const isProduction = process.env.NODE_ENV === "production";
    const duplicateKeyError = isDuplicateKeyError(error);

    if (statusCode === 500) {
        console.error("Unhandled request error:", error);
    }

    const response = {
        success: false,
        message: duplicateKeyError
            ? publicMessages[409]
            : isProduction
                ? publicMessages[statusCode]
                : error.message || publicMessages[statusCode]
    };

    if (!isProduction && !duplicateKeyError && error.stack) {
        response.stack = error.stack;
    }

    return res.status(statusCode).json(response);
};

module.exports = errorHandler;
