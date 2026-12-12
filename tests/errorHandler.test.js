const assert = require("node:assert/strict");
const test = require("node:test");
const errorHandler = require("../src/middleware/errorHandler");

const invokeErrorHandler = (error) => {
    let statusCode;
    let body;
    const res = {
        headersSent: false,
        status: (code) => {
            statusCode = code;
            return res;
        },
        json: (payload) => {
            body = payload;
            return res;
        }
    };

    errorHandler(error, {}, res, (nextError) => {
        throw nextError;
    });

    return { statusCode, body };
};

test("maps validation, authentication, and conflict errors", () => {
    assert.equal(
        invokeErrorHandler(Object.assign(new Error("invalid"), { name: "ZodError" })).statusCode,
        400
    );
    assert.equal(
        invokeErrorHandler(Object.assign(new Error("expired"), { name: "TokenExpiredError" })).statusCode,
        401
    );
    assert.equal(
        invokeErrorHandler(Object.assign(new Error("duplicate"), { code: 11000 })).statusCode,
        409
    );
    assert.equal(
        invokeErrorHandler(Object.assign(new Error("already active"), { statusCode: 409 })).statusCode,
        409
    );
});

test("returns a generic production response without internal details", (t) => {
    const originalEnvironment = process.env.NODE_ENV;
    const originalConsoleError = console.error;
    process.env.NODE_ENV = "production";
    console.error = () => {};
    t.after(() => {
        if (originalEnvironment === undefined) {
            delete process.env.NODE_ENV;
        } else {
            process.env.NODE_ENV = originalEnvironment;
        }
        console.error = originalConsoleError;
    });

    const result = invokeErrorHandler(Object.assign(
        new Error("database credentials leaked"),
        { statusCode: 500 }
    ));

    assert.equal(result.statusCode, 500);
    assert.deepEqual(result.body, {
        success: false,
        message: "Internal server error"
    });
});

test("rejects unrecognized status codes and includes details outside production", (t) => {
    const originalEnvironment = process.env.NODE_ENV;
    const originalConsoleError = console.error;
    delete process.env.NODE_ENV;
    console.error = () => {};
    t.after(() => {
        if (originalEnvironment === undefined) {
            delete process.env.NODE_ENV;
        } else {
            process.env.NODE_ENV = originalEnvironment;
        }
        console.error = originalConsoleError;
    });

    const result = invokeErrorHandler(Object.assign(
        new Error("teapot"),
        { statusCode: 418 }
    ));

    assert.equal(result.statusCode, 500);
    assert.equal(result.body.message, "teapot");
    assert.match(result.body.stack, /Error: teapot/);
});
