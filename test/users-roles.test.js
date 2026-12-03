import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { User } from "../src/models/index.js";
import {
  asAdmin,
  closeDatabase,
  createUser,
  prepareDatabase,
  request,
  resetTables,
  tokenFor,
} from "./setup.js";

const USER_KEYS = ["id", "name", "email", "role"];

before(prepareDatabase);
beforeEach(resetTables);
after(closeDatabase);

const newUser = (overrides = {}) => ({
  name: "Grace Hopper",
  email: "grace@example.com",
  password: "Password123!",
  ...overrides,
});

const countUsers = async () => {
  const res = await asAdmin.get("/api/users");
  return res.body.data.length;
};

describe("User roles (issue #1)", () => {
  for (const role of ["ADMIN", "DOCTOR", "RECEPTIONIST"]) {
    it(`POST /api/users accepts role ${role}`, async () => {
      const res = await asAdmin.post("/api/users").send(newUser({ role }));

      assert.equal(res.status, 201);
      assert.deepEqual(Object.keys(res.body.data), USER_KEYS);
      assert.equal(res.body.data.role, role);
    });
  }

  for (const role of ["ROLE_ADMIN", "ROLE_USER", "admin", ""]) {
    it(`POST /api/users rejects role ${JSON.stringify(role)} with 400 and creates nothing`, async () => {
      const res = await asAdmin.post("/api/users").send(newUser({ role }));

      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, "VALIDATION_ERROR");
      assert.equal(await countUsers(), 0);
    });
  }

  it("POST /api/users without role returns 400 VALIDATION_ERROR and creates nothing", async () => {
    const res = await asAdmin.post("/api/users").send(newUser());

    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, "VALIDATION_ERROR");
    assert.equal(await countUsers(), 0);
  });

  it("PATCH /api/users/:id/role assigns a new role", async () => {
    const user = await createUser();
    const token = await tokenFor("ADMIN");

    const res = await request
      .patch(`/api/users/${user.id}/role`)
      .set("Authorization", `Bearer ${token}`)
      .send({ role: "DOCTOR" });

    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.body.data), USER_KEYS);
    assert.equal(res.body.data.role, "DOCTOR");
  });

  it("PATCH /api/users/:id/role rejects an old role value with 400 and keeps the role", async () => {
    const user = await createUser({ role: "DOCTOR" });
    const token = await tokenFor("ADMIN");

    const res = await request
      .patch(`/api/users/${user.id}/role`)
      .set("Authorization", `Bearer ${token}`)
      .send({ role: "ROLE_ADMIN" });

    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, "VALIDATION_ERROR");
    const check = await asAdmin.get(`/api/users/${user.id}`);
    assert.equal(check.body.data.role, "DOCTOR");
  });

  it("PATCH /api/users/:id/role still returns 403 FORBIDDEN without the admin role", async () => {
    const user = await createUser({ role: "DOCTOR" });
    const token = await tokenFor("DOCTOR");

    const res = await request
      .patch(`/api/users/${user.id}/role`)
      .set("Authorization", `Bearer ${token}`)
      .send({ role: "ADMIN" });

    assert.equal(res.status, 403);
    assert.deepEqual(res.body, {
      error: { code: "FORBIDDEN", message: "Insufficient permissions" },
    });
    const check = await asAdmin.get(`/api/users/${user.id}`);
    assert.equal(check.body.data.role, "DOCTOR");
  });
});

describe("User active flag (issue #1)", () => {
  it("new users are stored with is_active = true and the flag is not exposed", async () => {
    const created = await createUser();

    const stored = await User.findByPk(created.id);
    assert.equal(stored.isActive, true);

    const [rows] = await User.sequelize.query(
      "SELECT is_active FROM users WHERE id = :id",
      { replacements: { id: created.id } },
    );
    assert.equal(rows[0].is_active, true);

    const res = await asAdmin.get(`/api/users/${created.id}`);
    assert.deepEqual(Object.keys(res.body.data), USER_KEYS);
  });
});
