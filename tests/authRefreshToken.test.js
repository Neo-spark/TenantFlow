const assert = require("node:assert/strict");
const Module = require("node:module");
const { randomBytes } = require("node:crypto");
const test = require("node:test");
const bcrypt = require("bcrypt");

const loadAuthService = (t) => {
    const tenantId = randomBytes(12).toString("hex");
    const user = {
        _id: randomBytes(12).toString("hex"),
        name: "Test User",
        email: "user@example.test",
        passwordHash: bcrypt.hashSync("correct horse battery staple", 4),
        status: "active"
    };
    const tenant = {
        _id: tenantId,
        name: "Test Tenant",
        slug: "test-tenant",
        status: "active"
    };
    const records = [];
    let updateOneError;
    let createError;
    let transactionTail = Promise.resolve();
    const tenantDb = {
        startSession: async () => ({
            withTransaction: async (callback) => {
                let release;
                const previousTransaction = transactionTail;
                transactionTail = new Promise((resolve) => {
                    release = resolve;
                });
                await previousTransaction;

                const snapshot = records.map((record) => ({ ...record }));
                try {
                    await callback();
                } catch (error) {
                    records.splice(0, records.length, ...snapshot);
                    throw error;
                } finally {
                    release();
                }
            },
            endSession: async () => {}
        })
    };
    const copyRecord = (record) => record && ({
        ...record,
        expiresAt: new Date(record.expiresAt),
        revokedAt: record.revokedAt && new Date(record.revokedAt)
    });
    const RefreshToken = {
        create: async (documents) => {
            if (createError) {
                throw createError;
            }
            const created = (Array.isArray(documents) ? documents : [documents]).map((document) => ({
                ...document,
                revokedAt: null,
                replacedByTokenHash: null
            }));
            records.push(...created);
            return created;
        },
        findOneAndUpdate: async (filter, update) => {
            const record = records.find((item) =>
                item.tokenHash === filter.tokenHash
                && item.revokedAt === null
                && item.expiresAt > filter.expiresAt.$gt
            );
            if (!record) {
                return null;
            }

            const previous = copyRecord(record);
            Object.assign(record, update.$set);
            return previous;
        },
        findOne: async (filter) => copyRecord(
            records.find((record) => record.tokenHash === filter.tokenHash)
        ),
        updateMany: async (filter, update) => {
            let modifiedCount = 0;
            for (const record of records) {
                if (
                    record.userId === filter.userId
                    && record.revokedAt === filter.revokedAt
                ) {
                    Object.assign(record, update.$set);
                    modifiedCount += 1;
                }
            }
            return { modifiedCount };
        },
        updateOne: async (filter, update) => {
            if (updateOneError) {
                throw updateOneError;
            }

            const record = records.find((item) =>
                item.tokenHash === filter.tokenHash
                && item.revokedAt === filter.revokedAt
            );
            if (record) {
                Object.assign(record, update.$set);
                return { modifiedCount: 1 };
            }
            return { modifiedCount: 0 };
        }
    };
    const User = {
        findOne: () => ({ select: async () => user }),
        findById: async () => user
    };
    const stubs = new Map([
        ["../src/modules/tenants/tenant.model", {
            findOne: () => ({ select: async () => tenant })
        }],
        ["../src/modules/users/user.model", () => User],
        ["../src/modules/auth/refreshToken.model", () => RefreshToken],
        ["../src/services/tenantDatabase.service", {
            getTenantDatabase: async () => tenantDb
        }]
    ]);
    const cacheEntries = [];

    for (const [request, exports] of stubs) {
        const filename = require.resolve(request);
        cacheEntries.push([filename, require.cache[filename]]);
        const stub = new Module(filename, module);
        stub.filename = filename;
        stub.loaded = true;
        stub.exports = exports;
        require.cache[filename] = stub;
    }

    const servicePath = require.resolve("../src/modules/auth/auth.service");
    cacheEntries.push([servicePath, require.cache[servicePath]]);
    delete require.cache[servicePath];

    const environment = {
        JWT_SECRET: process.env.JWT_SECRET,
        JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET
    };
    process.env.JWT_SECRET = "access-secret-for-auth-tests-1234567890";
    process.env.JWT_REFRESH_SECRET = "refresh-secret-for-auth-tests-1234567890";

    const service = require(servicePath);
    t.after(() => {
        delete require.cache[servicePath];
        for (const [filename, cachedModule] of cacheEntries) {
            if (cachedModule) {
                require.cache[filename] = cachedModule;
            } else {
                delete require.cache[filename];
            }
        }
        if (environment.JWT_SECRET === undefined) {
            delete process.env.JWT_SECRET;
        } else {
            process.env.JWT_SECRET = environment.JWT_SECRET;
        }
        if (environment.JWT_REFRESH_SECRET === undefined) {
            delete process.env.JWT_REFRESH_SECRET;
        } else {
            process.env.JWT_REFRESH_SECRET = environment.JWT_REFRESH_SECRET;
        }
    });

    return {
        service,
        records,
        user,
        tenant,
        setUpdateOneError: (error) => { updateOneError = error; },
        setCreateError: (error) => { createError = error; }
    };
};

test("login issues a refresh token and rotation revokes it atomically", async (t) => {
    const { service, records, setCreateError } = loadAuthService(t);
    const login = await service.login({
        tenantSlug: "test-tenant",
        email: "user@example.test",
        password: "correct horse battery staple"
    });

    assert.ok(login.refreshToken);
    assert.equal(records.length, 1);
    assert.equal(records[0].revokedAt, null);

    const insertError = new Error("replacement insert failed");
    setCreateError(insertError);
    await assert.rejects(
        service.refresh({ refreshToken: login.refreshToken }),
        (error) => error === insertError
    );
    assert.equal(records.length, 1);
    assert.equal(records[0].revokedAt, null);
    setCreateError(null);

    const rotated = await service.refresh({ refreshToken: login.refreshToken });
    assert.ok(rotated.refreshToken);
    assert.notEqual(rotated.refreshToken, login.refreshToken);
    assert.equal(records.length, 2);
    assert.ok(records[0].revokedAt);
    assert.equal(records[0].replacedByTokenHash.length, 64);
    assert.equal(records[1].revokedAt, null);

    const replay = await service.refresh({ refreshToken: login.refreshToken });
    assert.equal(replay, null);
    assert.ok(records[1].revokedAt);
    assert.equal(await service.refresh({ refreshToken: rotated.refreshToken }), null);
});

test("refresh tokens require a distinct refresh secret", async (t) => {
    const { service } = loadAuthService(t);
    const originalRefreshSecret = process.env.JWT_REFRESH_SECRET;
    delete process.env.JWT_REFRESH_SECRET;
    await assert.rejects(
        service.login({
            tenantSlug: "test-tenant",
            email: "user@example.test",
            password: "correct horse battery staple"
        }),
        /JWT_REFRESH_SECRET must be configured/
    );

    process.env.JWT_REFRESH_SECRET = process.env.JWT_SECRET;
    await assert.rejects(
        service.login({
            tenantSlug: "test-tenant",
            email: "user@example.test",
            password: "correct horse battery staple"
        }),
        /JWT_REFRESH_SECRET must differ/
    );
    process.env.JWT_REFRESH_SECRET = originalRefreshSecret;
});

test("logout revokes the refresh token and propagates database errors", async (t) => {
    const { service, records, setUpdateOneError } = loadAuthService(t);
    const login = await service.login({
        tenantSlug: "test-tenant",
        email: "user@example.test",
        password: "correct horse battery staple"
    });

    assert.equal(await service.logout({ refreshToken: login.refreshToken }), true);
    assert.ok(records[0].revokedAt);
    assert.equal(await service.logout({ refreshToken: login.refreshToken }), false);

    const secondLogin = await service.login({
        tenantSlug: "test-tenant",
        email: "user@example.test",
        password: "correct horse battery staple"
    });
    const databaseError = new Error("database unavailable");
    setUpdateOneError(databaseError);
    await assert.rejects(
        service.logout({ refreshToken: secondLogin.refreshToken }),
        (error) => error === databaseError
    );
});
