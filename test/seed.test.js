import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { after, before, describe, it } from "node:test";
import bcrypt from "bcrypt";
import { User } from "../src/models/index.js";
import { closeDatabase, prepareDatabase, request } from "./setup.js";

const run = promisify(execFile);
const seedScript = fileURLToPath(new URL("../scripts/seed.js", import.meta.url));

// Credenciales de prueba documentadas en docs/guia-ejecucion.md.
const SEED_USERS = [
  { email: "admin@hospital.local", password: "Admin123!", role: "ADMIN" },
  { email: "doctor@hospital.local", password: "Doctor123!", role: "DOCTOR" },
  {
    email: "receptionist@hospital.local",
    password: "Receptionist123!",
    role: "RECEPTIONIST",
  },
];

// El script hereda DB_NAME=hospital_test del proceso de tests.
const runSeed = () => run(process.execPath, [seedScript], { env: process.env });

before(prepareDatabase);
after(closeDatabase);

describe("scripts/seed.js (issue #1)", () => {
  it("creates one test user per role with a bcrypt-hashed password", async () => {
    await runSeed();

    const res = await request.get("/api/users");
    const byEmail = Object.fromEntries(res.body.data.map((u) => [u.email, u]));

    for (const seed of SEED_USERS) {
      assert.equal(byEmail[seed.email]?.role, seed.role, seed.email);
      assert.equal("password" in byEmail[seed.email], false);

      const stored = await User.findOne({ where: { email: seed.email } });
      assert.notEqual(stored.password, seed.password);
      assert.match(stored.password, /^\$2[aby]\$12\$/);
      assert.equal(await bcrypt.compare(seed.password, stored.password), true);
      assert.equal(stored.isActive, true);
    }
  });

  it("is idempotent: running it again does not duplicate users or specialties", async () => {
    await runSeed();

    const users = await request.get("/api/users");
    const specialties = await request.get("/api/specialties");

    assert.equal(users.body.data.length, SEED_USERS.length);
    assert.equal(specialties.body.data.length, 5);
  });
});
