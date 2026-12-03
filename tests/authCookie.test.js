const assert = require("node:assert/strict");
const Module = require("node:module");
const { once } = require("node:events");
const test = require("node:test");

test("auth routes use an HttpOnly cookie and reject body refresh tokens", async (t) => {
    const originalEnvironment = {
        NODE_ENV: process.env.NODE_ENV,
        CLIENT_ORIGIN: process.env.CLIENT_ORIGIN
    };
    process.env.NODE_ENV = "production";
    process.env.CLIENT_ORIGIN = "https://client.example.test";

    const replacementToken = "rotated-refresh-token";
    const calls = [];
    let hasRefreshed = false;
    const servicePath = require.resolve("../src/modules/auth/auth.service");
    const originalService = require.cache[servicePath];
    const stub = new Module(servicePath, module);
    stub.filename = servicePath;
    stub.loaded = true;
    stub.exports = {
        login: async () => ({
            accessToken: "access-token",
            refreshToken: "initial-refresh-token",
            refreshTokenExpiresAt: new Date(Date.now() + 60_000),
            tokenType: "Bearer",
            expiresIn: "15m"
        }),
        refresh: async ({ refreshToken }) => {
            calls.push(["refresh", refreshToken]);
            if (refreshToken !== "initial-refresh-token" || hasRefreshed) {
                return null;
            }
            hasRefreshed = true;
            return {
                accessToken: "new-access-token",
                refreshToken: replacementToken,
                refreshTokenExpiresAt: new Date(Date.now() + 60_000),
                tokenType: "Bearer",
                expiresIn: "15m"
            };
        },
        logout: async ({ refreshToken }) => {
            calls.push(["logout", refreshToken]);
            return true;
        }
    };
    require.cache[servicePath] = stub;

    const appPaths = [
        "../src/modules/auth/auth.controller",
        "../src/modules/auth/auth.routes",
        "../src/app"
    ].map((request) => require.resolve(request));
    const originalAppModules = appPaths.map((filename) => require.cache[filename]);
    for (const filename of appPaths) {
        delete require.cache[filename];
    }

    const app = require("../src/app");
    const server = app.listen(0, "127.0.0.1");
    t.after(async () => {
        await new Promise((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve());
        });
        for (let index = 0; index < appPaths.length; index += 1) {
            const filename = appPaths[index];
            const cachedModule = originalAppModules[index];
            if (cachedModule) {
                require.cache[filename] = cachedModule;
            } else {
                delete require.cache[filename];
            }
        }
        if (originalService) {
            require.cache[servicePath] = originalService;
        } else {
            delete require.cache[servicePath];
        }
        for (const key of ["NODE_ENV", "CLIENT_ORIGIN"]) {
            if (originalEnvironment[key] === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = originalEnvironment[key];
            }
        }
    });

    await once(server, "listening");
    const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1/auth`;
    const origin = "https://client.example.test";
    const loginResponse = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Origin: origin
        },
        body: JSON.stringify({
            tenantSlug: "test-tenant",
            email: "user@example.test",
            password: "password"
        })
    });

    assert.equal(loginResponse.status, 200);
    assert.equal(loginResponse.headers.get("access-control-allow-origin"), origin);
    assert.equal(loginResponse.headers.get("access-control-allow-credentials"), "true");
    const loginBody = await loginResponse.json();
    assert.equal(JSON.stringify(loginBody).includes("initial-refresh-token"), false);
    const loginCookie = loginResponse.headers.get("set-cookie");
    assert.match(loginCookie, /HttpOnly/i);
    assert.match(loginCookie, /Secure/i);
    assert.match(loginCookie, /SameSite=Strict/i);
    assert.match(loginCookie, /Path=\/api\/v1\/auth/i);

    const bodyTokenResponse = await fetch(`${baseUrl}/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ refreshToken: "initial-refresh-token" })
    });
    assert.equal(bodyTokenResponse.status, 400);

    const refreshResponse = await fetch(`${baseUrl}/refresh`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Cookie: "refreshToken=initial-refresh-token",
            Origin: origin
        },
        body: "{}"
    });
    assert.equal(refreshResponse.status, 200);
    assert.deepEqual(calls[0], ["refresh", "initial-refresh-token"]);
    assert.equal(
        JSON.stringify(await refreshResponse.json()).includes(replacementToken),
        false
    );
    assert.match(refreshResponse.headers.get("set-cookie"), /rotated-refresh-token/);

    const replayResponse = await fetch(`${baseUrl}/refresh`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Cookie: "refreshToken=initial-refresh-token",
            Origin: origin
        },
        body: "{}"
    });
    assert.equal(replayResponse.status, 401);
    assert.match(
        replayResponse.headers.get("set-cookie"),
        /refreshToken=;.*Expires=/i
    );

    const bodyTokenLogoutResponse = await fetch(`${baseUrl}/logout`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ refreshToken: replacementToken })
    });
    assert.equal(bodyTokenLogoutResponse.status, 400);

    const logoutResponse = await fetch(`${baseUrl}/logout`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Cookie: "refreshToken=rotated-refresh-token",
            Origin: origin
        },
        body: "{}"
    });
    assert.equal(logoutResponse.status, 200);
    assert.deepEqual(calls[1], ["refresh", "initial-refresh-token"]);
    assert.deepEqual(calls[2], ["logout", "rotated-refresh-token"]);
    assert.match(
        logoutResponse.headers.get("set-cookie"),
        /refreshToken=;.*Expires=/i
    );
});
