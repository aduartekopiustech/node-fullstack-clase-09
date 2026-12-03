import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  asAdmin,
  badTokens,
  closeDatabase,
  createUser,
  prepareDatabase,
  request,
  resetTables,
  tokenFor,
} from "./setup.js";

// Cuerpos exactos del contrato del issue #3.
const UNAUTHENTICATED_BODY = {
  error: {
    code: "UNAUTHENTICATED",
    message: "Authentication token is required",
  },
};
const INVALID_TOKEN_BODY = {
  error: { code: "INVALID_TOKEN", message: "Invalid or expired token" },
};
const FORBIDDEN_BODY = {
  error: { code: "FORBIDDEN", message: "Insufficient permissions" },
};

before(prepareDatabase);
beforeEach(resetTables);
after(closeDatabase);

// Usuario objetivo: un DOCTOR al que se intenta promover a ADMIN.
const createTarget = () => createUser({ role: "DOCTOR" });

const patchRole = (id, headers = {}) =>
  request.patch(`/api/users/${id}/role`).set(headers).send({ role: "ADMIN" });

// Desde el issue #5 leer usuarios exige token ADMIN.
const storedRole = async (id) => {
  const res = await asAdmin.get(`/api/users/${id}`);
  assert.equal(res.status, 200);
  return res.body.data.role;
};

const assertRejected = async (res, status, body, targetId) => {
  assert.equal(res.status, status);
  assert.deepEqual(res.body, body);
  assert.equal(await storedRole(targetId), "DOCTOR");
};

describe("authenticate on PATCH /api/users/:id/role (issue #3)", () => {
  it("returns 401 UNAUTHENTICATED without Authorization header and keeps the role", async () => {
    const target = await createTarget();

    const res = await patchRole(target.id);

    await assertRejected(res, 401, UNAUTHENTICATED_BODY, target.id);
  });

  for (const authorization of [
    "Basic YWRtaW46c2VjcmV0",
    "Bearer",
    "Bearer ",
    "Token abc",
  ]) {
    it(`returns 401 UNAUTHENTICATED for Authorization ${JSON.stringify(authorization)}`, async () => {
      const target = await createTarget();

      const res = await patchRole(target.id, { Authorization: authorization });

      await assertRejected(res, 401, UNAUTHENTICATED_BODY, target.id);
    });
  }

  it("does not accept a valid token sent with a lowercase scheme", async () => {
    const target = await createTarget();
    const token = await tokenFor("ADMIN");

    const res = await patchRole(target.id, { Authorization: `bearer ${token}` });

    await assertRejected(res, 401, UNAUTHENTICATED_BODY, target.id);
  });

  const invalidKinds = [
    "expired",
    "otherSecret",
    "wrongIssuer",
    "wrongAudience",
    "otherAlgorithm",
    "algNone",
    "malformed",
  ];

  for (const kind of invalidKinds) {
    it(`returns 401 INVALID_TOKEN for a ${kind} token with ADMIN claims and keeps the role`, async () => {
      const target = await createTarget();
      const admin = await createUser({ role: "ADMIN" });
      const token = badTokens[kind]({ sub: String(admin.id), role: "ADMIN" });

      const res = await patchRole(target.id, { Authorization: `Bearer ${token}` });

      await assertRejected(res, 401, INVALID_TOKEN_BODY, target.id);
    });
  }

  it("returns 401 INVALID_TOKEN for a DOCTOR token tampered to role ADMIN (original signature)", async () => {
    const target = await createTarget();
    const doctor = await createUser({ role: "DOCTOR" });
    const token = badTokens.tampered({ sub: String(doctor.id), role: "DOCTOR" });

    const res = await patchRole(target.id, { Authorization: `Bearer ${token}` });

    await assertRejected(res, 401, INVALID_TOKEN_BODY, target.id);
  });

  it("returns 401 INVALID_TOKEN when extra segments follow the token", async () => {
    const target = await createTarget();
    const token = await tokenFor("ADMIN");

    const res = await patchRole(target.id, { Authorization: `Bearer ${token} extra` });

    await assertRejected(res, 401, INVALID_TOKEN_BODY, target.id);
  });
});

describe("authorize on PATCH /api/users/:id/role (issue #3)", () => {
  for (const role of ["DOCTOR", "RECEPTIONIST"]) {
    it(`returns 403 FORBIDDEN for a valid ${role} token and keeps the role`, async () => {
      const target = await createTarget();
      const token = await tokenFor(role);

      const res = await patchRole(target.id, { Authorization: `Bearer ${token}` });

      await assertRejected(res, 403, FORBIDDEN_BODY, target.id);
    });
  }

  it("returns 200 and changes the role with a valid ADMIN token", async () => {
    const target = await createTarget();
    const token = await tokenFor("ADMIN");

    const res = await patchRole(target.id, { Authorization: `Bearer ${token}` });

    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      data: {
        id: target.id,
        name: target.name,
        email: target.email,
        role: "ADMIN",
      },
    });
    assert.equal(await storedRole(target.id), "ADMIN");
  });
});

describe("x-user-role header no longer grants permissions (issue #3)", () => {
  it("returns 401 UNAUTHENTICATED for x-user-role: ADMIN without a token and keeps the role", async () => {
    const target = await createTarget();

    const res = await patchRole(target.id, { "x-user-role": "ADMIN" });

    await assertRejected(res, 401, UNAUTHENTICATED_BODY, target.id);
  });

  it("returns 403 FORBIDDEN for x-user-role: ADMIN with a DOCTOR token and keeps the role", async () => {
    const target = await createTarget();
    const token = await tokenFor("DOCTOR");

    const res = await patchRole(target.id, {
      Authorization: `Bearer ${token}`,
      "x-user-role": "ADMIN",
    });

    await assertRejected(res, 403, FORBIDDEN_BODY, target.id);
  });
});
