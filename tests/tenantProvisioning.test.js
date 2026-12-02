const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const test = require("node:test");
const bcrypt = require("bcrypt");
const mongoose = require("mongoose");
const Tenant = require("../src/modules/tenants/tenant.model");
const getRoleModel = require("../src/modules/roles/role.model");
const getUserModel = require("../src/modules/users/user.model");
const {
    provisionTenant,
    retryTenantProvisioning,
    BUILT_IN_ROLES
} = require("../src/modules/tenants/tenantProvisioning.service");

const baseMongoUri = process.env.MONGODB_TEST_URI;

test("failed tenant provisioning can be retried without duplicate data", {
    skip: !baseMongoUri
}, async (t) => {
    const registryDatabase = `companyhub_phase2_test_${process.pid}_${randomBytes(4).toString("hex")}`;
    const testUri = new URL(baseMongoUri);
    testUri.pathname = `/${registryDatabase}`;

    let tenantDatabaseName;
    await mongoose.connect(testUri.toString());

    t.after(async () => {
        if (mongoose.connection.readyState === 1) {
            if (tenantDatabaseName) {
                await mongoose.connection
                    .useDb(tenantDatabaseName, { useCache: true })
                    .dropDatabase();
            }

            await mongoose.connection.dropDatabase();
        }

        await mongoose.disconnect();
    });

    const tenantId = new mongoose.Types.ObjectId();
    const owner = {
        name: "Phase Two Test Admin",
        email: `admin-${tenantId.toString()}@example.test`,
        password: "PhaseTwo-Test-Password-123"
    };
    tenantDatabaseName = `tenant_${tenantId.toString()}`;

    const tenant = await Tenant.create({
        _id: tenantId,
        name: "Phase Two Test Company",
        slug: `phase-two-${tenantId.toString()}`,
        databaseName: tenantDatabaseName,
        ownerEmail: owner.email,
        status: "provisioning"
    });

    await assert.rejects(
        provisionTenant(tenant),
        /Owner details are required to complete tenant provisioning/
    );
    assert.equal(tenant.status, "failed");

    const result = await retryTenantProvisioning({
        tenantId: tenant._id,
        owner
    });

    assert.equal(result.tenantId, tenant._id.toString());
    assert.equal(result.adminEmail, owner.email);
    const persistedTenant = await Tenant.findById(tenant._id);
    assert.equal(persistedTenant.status, "active");
    assert.equal(persistedTenant.provisioningAttempts, 2);

    const tenantDb = mongoose.connection.useDb(tenantDatabaseName, {
        useCache: true
    });
    const Role = getRoleModel(tenantDb);
    const User = getUserModel(tenantDb);
    const roles = await Role.find();
    const users = await User.find();

    assert.equal(roles.length, BUILT_IN_ROLES.length);
    assert.equal(users.length, 1);
    const companyAdminRole = roles.find((role) => role.key === "company_admin");
    assert.ok(users[0].roles.some((roleId) => roleId.equals(companyAdminRole._id)));
    assert.equal(users[0].passwordHash, undefined);

    const user = await User.findOne({ email: owner.email }).select("+passwordHash");
    assert.equal(await bcrypt.compare(owner.password, user.passwordHash), true);

    const roleIndexes = await Role.collection.indexes();
    const userIndexes = await User.collection.indexes();
    assert.ok(roleIndexes.some((index) => index.key.key === 1 && index.unique));
    assert.ok(userIndexes.some((index) => index.key.email === 1 && index.unique));

    await assert.rejects(
        retryTenantProvisioning({ tenantId: tenant._id, owner }),
        (error) => error.statusCode === 409
    );
});
