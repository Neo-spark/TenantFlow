const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const app = require("../src/app");

test("tenant registration is rate limited", async (t) => {
    const server = app.listen(0, "127.0.0.1");
    t.after(async () => {
        await new Promise((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve());
        });
    });

    await once(server, "listening");
    const { port } = server.address();
    const statuses = [];

    for (let attempt = 0; attempt < 6; attempt += 1) {
        const response = await fetch(`http://127.0.0.1:${port}/api/tenants`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}"
        });
        statuses.push(response.status);
    }

    assert.deepEqual(statuses, [400, 400, 400, 400, 400, 429]);

    const retryResponse = await fetch(
        `http://127.0.0.1:${port}/api/tenants/507f1f77bcf86cd799439011/retry`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}"
        }
    );
    assert.equal(retryResponse.status, 404);
});
