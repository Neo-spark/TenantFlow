const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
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

test("sanitizes duplicate-key conflicts outside production", (t) => {
    const originalEnvironment = process.env.NODE_ENV;
    delete process.env.NODE_ENV;
    t.after(() => {
        if (originalEnvironment === undefined) {
            delete process.env.NODE_ENV;
        } else {
            process.env.NODE_ENV = originalEnvironment;
        }
    });

    const result = invokeErrorHandler(Object.assign(
        new Error("E11000 duplicate key error collection: users index: email_1"),
        { code: 11000 }
    ));

    assert.equal(result.statusCode, 409);
    assert.deepEqual(result.body, {
        success: false,
        message: "Conflict"
    });
});

test("forwards rejected async controllers to the shared error handler", async (t) => {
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

    const app = express();
    app.get("/async-error", async () => {
        throw new Error("async controller failure");
    });
    app.use(errorHandler);

    const server = app.listen(0, "127.0.0.1");
    t.after(async () => {
        await new Promise((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve());
        });
    });
    await once(server, "listening");

    const response = await fetch(
        `http://127.0.0.1:${server.address().port}/async-error`
    );
    const body = await response.json();

    assert.equal(response.status, 500);
    assert.equal(body.message, "async controller failure");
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
