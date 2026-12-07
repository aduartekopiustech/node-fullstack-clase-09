import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { after, before, beforeEach, describe, it } from "node:test";
import { User } from "../src/models/index.js";
import {
  closeDatabase,
  prepareDatabase,
  request,
  resetTables,
} from "./setup.js";

const run = promisify(execFile);
const bootstrapScript = fileURLToPath(
  new URL("../scripts/bootstrap-admin.js", import.meta.url),
);

const ADMIN = {
  email: "first-admin@hospital.local",
  password: "Bootstrap123!",
};

// Credenciales del bootstrap: nunca deben salir por stdout/stderr.
const ADMIN_ENV = {
  ADMIN_EMAIL: ADMIN.email,
  ADMIN_PASSWORD: ADMIN.password,
};

/**
 * Ejecuta el script con las variables del bootstrap reemplazadas. Hereda
 * DB_NAME=hospital_test del proceso de tests y borra cualquier ADMIN_* del
 * entorno para que el resultado dependa solo de `overrides`.
 */
const runBootstrap = async (overrides = {}) => {
  const env = { ...process.env };

  for (const name of ["ADMIN_EMAIL", "ADMIN_PASSWORD", "ADMIN_NAME"]) {
    delete env[name];
  }

  try {
    const { stdout, stderr } = await run(process.execPath, [bootstrapScript], {
      env: { ...env, ...overrides },
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return { code: error.code, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
  }
};

before(prepareDatabase);
beforeEach(resetTables);
after(closeDatabase);

describe("scripts/bootstrap-admin.js (issue #23)", () => {
  it("creates an active ADMIN that can log in and is never echoed to the output", async () => {
    const result = await runBootstrap(ADMIN_ENV);

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /created/i);
    assert.equal(result.stdout.includes(ADMIN.password), false);
    assert.equal(result.stderr.includes(ADMIN.password), false);

    const stored = await User.findOne({ where: { email: ADMIN.email } });

    assert.equal(stored.role, "ADMIN");
    assert.equal(stored.isActive, true);
    assert.equal(stored.name, "Administrator");
    assert.notEqual(stored.password, ADMIN.password);
    assert.match(stored.password, /^\$2[aby]\$12\$/);

    // Interfaz pública: el alta sirve solo si el login devuelve tokens.
    const login = await request
      .post("/api/auth/login")
      .send({ email: ADMIN.email, password: ADMIN.password });

    assert.equal(login.status, 200);
    assert.equal(typeof login.body.data.accessToken, "string");

    const me = await request
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${login.body.data.accessToken}`);

    assert.equal(me.status, 200);
    assert.deepEqual(me.body.data, {
      id: stored.id,
      name: "Administrator",
      email: ADMIN.email,
      role: "ADMIN",
    });
  });

  it("honors ADMIN_NAME when it is defined", async () => {
    const result = await runBootstrap({ ...ADMIN_ENV, ADMIN_NAME: "Ana Duarte" });

    assert.equal(result.code, 0, result.stderr);

    const stored = await User.findOne({ where: { email: ADMIN.email } });
    assert.equal(stored.name, "Ana Duarte");
  });

  it("is idempotent: a second run neither duplicates nor modifies the user", async () => {
    const first = await runBootstrap(ADMIN_ENV);
    assert.equal(first.code, 0, first.stderr);

    const before = await User.findOne({
      where: { email: ADMIN.email },
      raw: true,
    });
    const countBefore = await User.count();

    const second = await runBootstrap(ADMIN_ENV);

    assert.equal(second.code, 0, second.stderr);
    assert.match(second.stdout, /already exists/i);
    assert.equal(second.stdout.includes(ADMIN.password), false);

    const after = await User.findOne({
      where: { email: ADMIN.email },
      raw: true,
    });

    assert.deepEqual(after, before);
    assert.equal(await User.count(), countBefore);
  });

  it("never touches an existing user, not even its role or password", async () => {
    const first = await runBootstrap(ADMIN_ENV);
    assert.equal(first.code, 0, first.stderr);

    const stored = await User.findOne({ where: { email: ADMIN.email } });
    await stored.update({ role: "DOCTOR", isActive: false });
    const snapshot = stored.get({ plain: true });

    const second = await runBootstrap({
      ...ADMIN_ENV,
      ADMIN_PASSWORD: "AnotherPassword123!",
    });

    assert.equal(second.code, 0, second.stderr);

    const after = await User.findByPk(snapshot.id, { raw: true });

    assert.deepEqual(after, snapshot);
    assert.equal(await User.count(), 1);
  });

  it("fails fast without ADMIN_EMAIL and leaves the database untouched", async () => {
    const result = await runBootstrap({ ADMIN_PASSWORD: ADMIN.password });

    assert.equal(result.code, 1);
    assert.equal(
      result.stderr.trim(),
      "Missing required environment variable: ADMIN_EMAIL",
    );
    assert.equal(await User.count(), 0);
  });

  it("fails fast without ADMIN_PASSWORD and leaves the database untouched", async () => {
    const result = await runBootstrap({ ADMIN_EMAIL: ADMIN.email });

    assert.equal(result.code, 1);
    assert.equal(
      result.stderr.trim(),
      "Missing required environment variable: ADMIN_PASSWORD",
    );
    assert.equal(await User.count(), 0);
  });

  it("rejects an invalid email with the same rule the API uses", async () => {
    const result = await runBootstrap({
      ...ADMIN_ENV,
      ADMIN_EMAIL: "not-an-email",
    });

    assert.equal(result.code, 1);
    assert.equal(
      result.stderr.trim(),
      "Invalid ADMIN_EMAIL: email must be a valid email",
    );
    assert.equal(await User.count(), 0);
  });

  it("rejects a password shorter than 8 characters", async () => {
    const result = await runBootstrap({ ...ADMIN_ENV, ADMIN_PASSWORD: "short" });

    assert.equal(result.code, 1);
    assert.equal(
      result.stderr.trim(),
      "Invalid ADMIN_PASSWORD: password must be at least 8 characters",
    );
    assert.equal(result.stderr.includes("short"), false);
    assert.equal(await User.count(), 0);
  });

  it("rejects a password longer than 72 characters", async () => {
    const longPassword = "x".repeat(73);
    const result = await runBootstrap({
      ...ADMIN_ENV,
      ADMIN_PASSWORD: longPassword,
    });

    assert.equal(result.code, 1);
    assert.equal(
      result.stderr.trim(),
      "Invalid ADMIN_PASSWORD: password must be at most 72 characters",
    );
    assert.equal(result.stderr.includes(longPassword), false);
    assert.equal(await User.count(), 0);
  });
});
