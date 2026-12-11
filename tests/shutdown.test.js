const assert = require("node:assert/strict");
const test = require("node:test");
const { mongoose } = require("../src/config/database");
const registerGracefulShutdown = require("../src/config/shutdown");

const stubShutdownDependencies = () => {
    const originals = {
        setTimeout: global.setTimeout,
        clearTimeout: global.clearTimeout,
        processOnce: process.once,
        processExit: process.exit,
        processExitCode: process.exitCode,
        disconnect: mongoose.disconnect
    };
    const handlers = {};
    const exitCalls = [];
    const clearedTimers = [];
    let timeoutCallback;
    const timer = {};

    global.setTimeout = (callback, delay) => {
        assert.equal(delay, 250);
        timeoutCallback = callback;
        return timer;
    };
    global.clearTimeout = (value) => clearedTimers.push(value);
    process.once = (signal, handler) => {
        handlers[signal] = handler;
        return process;
    };
    process.exit = (code) => exitCalls.push(code);
    mongoose.disconnect = async () => {};

    return {
        handlers,
        exitCalls,
        clearedTimers,
        timer,
        get timeoutCallback() {
            return timeoutCallback;
        },
        restore() {
            global.setTimeout = originals.setTimeout;
            global.clearTimeout = originals.clearTimeout;
            process.once = originals.processOnce;
            process.exit = originals.processExit;
            process.exitCode = originals.processExitCode;
            mongoose.disconnect = originals.disconnect;
        }
    };
};

test("forces process exit when graceful shutdown exceeds its timeout", () => {
    const stubs = stubShutdownDependencies();

    try {
        const server = { close() {} };
        registerGracefulShutdown(server, 250);
        stubs.handlers.SIGTERM();

        assert.equal(typeof stubs.timeoutCallback, "function");
        stubs.timeoutCallback();
        assert.deepEqual(stubs.exitCalls, [1]);
    } finally {
        stubs.restore();
    }
});

test("clears the shutdown timeout after the server and database close", async () => {
    const stubs = stubShutdownDependencies();

    try {
        const server = { close(callback) { callback(); } };
        registerGracefulShutdown(server, 250);
        stubs.handlers.SIGINT();
        await new Promise((resolve) => setImmediate(resolve));

        assert.deepEqual(stubs.clearedTimers, [stubs.timer]);
        assert.deepEqual(stubs.exitCalls, []);
        assert.equal(process.exitCode, 0);
    } finally {
        stubs.restore();
    }
});
