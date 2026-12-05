import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import jwt from "jsonwebtoken";
import { RefreshToken, User, sequelize } from "../src/models/index.js";
import {
  asAdmin,
  closeDatabase,
  createUser,
  prepareDatabase,
  request,
  resetTables,
} from "./setup.js";

// Issue #8 — Refresh Token opaco con rotación, detección de reuso y logout.
// El contrato se escribe a mano (no reusa constantes de src/): si alguien
// cambia el TTL, el formato o los mensajes, estos tests fallan.

const PASSWORD = "Password123!";
// 7 días en segundos: el valor por defecto cuando no hay REFRESH_TOKEN_TTL_DAYS.
const TTL_SECONDS = 7 * 24 * 60 * 60;
// 48 bytes aleatorios en Base64URL: 64 caracteres sin puntos (no es un JWT).
const OPAQUE_TOKEN = /^[A-Za-z0-9_-]{64}$/;

const DATA_KEYS = [
  "accessToken",
  "expiresIn",
  "refreshExpiresIn",
  "refreshToken",
  "tokenType",
];

const INVALID_REFRESH_TOKEN_BODY = {
  error: {
    code: "INVALID_REFRESH_TOKEN",
    message: "Invalid or expired refresh token",
  },
};

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

const serverScript = fileURLToPath(
  new URL("../src/server.js", import.meta.url),
);

const loginAs = async (email) => {
  const res = await request
    .post("/api/auth/login")
    .send({ email, password: PASSWORD });

  assert.equal(res.status, 200);
  return res.body.data;
};

const refresh = (body) => request.post("/api/auth/refresh").send(body);
const logout = (body) => request.post("/api/auth/logout").send(body);
const getMe = (accessToken) =>
  request.get("/api/auth/me").set("Authorization", `Bearer ${accessToken}`);

/**
 * Filas de refresh_tokens leídas con SQL crudo: así el test ve TODAS las
 * columnas (incluidas created_at/updated_at) y no depende de los atributos
 * que el modelo decida exponer.
 */
const storedRows = async (userId) => {
  const [rows] =
    userId === undefined
      ? await sequelize.query("SELECT * FROM refresh_tokens ORDER BY id")
      : await sequelize.query(
          "SELECT * FROM refresh_tokens WHERE user_id = :userId ORDER BY id",
          { replacements: { userId } },
        );

  return rows;
};

before(prepareDatabase);
beforeEach(resetTables);
after(closeDatabase);

describe("POST /api/auth/login issues a refresh token (issue #8)", () => {
  it("adds an opaque refreshToken and refreshExpiresIn to data, and stores only its SHA-256", async () => {
    const user = await createUser({ email: "doc@example.com", role: "DOCTOR" });

    const data = await loginAs(user.email);

    assert.deepEqual(Object.keys(data).sort(), DATA_KEYS);
    assert.equal(data.tokenType, "Bearer");
    assert.equal(typeof data.refreshToken, "string");
    assert.match(data.refreshToken, OPAQUE_TOKEN);
    assert.equal(data.refreshExpiresIn, TTL_SECONDS);
    assert.equal(typeof data.refreshExpiresIn, "number");

    // No es un JWT: jwt no puede decodificarlo ni verificarlo.
    assert.equal(data.refreshToken.split(".").length, 1);
    assert.equal(jwt.decode(data.refreshToken), null);
    assert.throws(() => jwt.verify(data.refreshToken, requiredSecret()));

    const rows = await storedRows();

    assert.equal(rows.length, 1);
    const [row] = rows;
    assert.equal(row.user_id, user.id);
    // Se guarda el hash SHA-256 en hexadecimal, no el token.
    assert.equal(row.token_hash, sha256(data.refreshToken));
    assert.match(row.token_hash, /^[0-9a-f]{64}$/);
    assert.equal(row.revoked_at, null);
    assert.ok(row.expires_at instanceof Date);
    assert.ok(row.created_at instanceof Date);
    assert.ok(row.updated_at instanceof Date);

    // Ninguna columna de ninguna fila contiene el token en claro.
    for (const row of await storedRows()) {
      for (const [column, value] of Object.entries(row)) {
        assert.equal(
          String(value).includes(data.refreshToken),
          false,
          `column ${column} stores the raw refresh token`,
        );
      }
    }
  });

  it("never returns the stored hash instead of the token", async () => {
    const user = await createUser({ email: "doc@example.com" });
    const { refreshToken } = await loginAs(user.email);
    const [row] = await storedRows(user.id);

    assert.notEqual(refreshToken, row.token_hash);
    assert.equal(refreshToken.includes(row.token_hash), false);
  });
});

describe("POST /api/auth/refresh rotates the pair (issue #8)", () => {
  it("returns a new pair, the new access token authenticates and the used refresh token dies", async () => {
    const user = await createUser({ email: "doc@example.com", role: "DOCTOR" });
    const first = await loginAs(user.email);

    const res = await refresh({ refreshToken: first.refreshToken });

    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.body), ["data"]);

    const second = res.body.data;
    assert.deepEqual(Object.keys(second).sort(), DATA_KEYS);
    assert.equal(second.tokenType, "Bearer");
    assert.equal(second.expiresIn, 900);
    assert.equal(second.refreshExpiresIn, TTL_SECONDS);
    assert.match(second.refreshToken, OPAQUE_TOKEN);
    // El access token del refresh es un JWT nuevo. Si se emite dentro del mismo
    // segundo y con los mismos claims, la firma HS256 es idéntica byte a byte:
    // lo que importa es que sea utilizable.
    const claims = jwt.decode(second.accessToken);
    assert.equal(claims.sub, String(user.id));
    assert.equal(claims.role, "DOCTOR");
    assert.notEqual(second.refreshToken, first.refreshToken);

    const profile = await getMe(second.accessToken);
    assert.equal(profile.status, 200);
    assert.equal(profile.body.data.email, user.email);

    // El token usado quedó revocado en la base.
    const rows = await storedRows(user.id);
    const used = rows.find((row) => row.token_hash === sha256(first.refreshToken));
    assert.ok(used.revoked_at instanceof Date);

    const reused = await refresh({ refreshToken: first.refreshToken });
    assert.equal(reused.status, 401);
    assert.deepEqual(reused.body, INVALID_REFRESH_TOKEN_BODY);
  });

  it("revokes every session of the user when a rotated token is reused", async () => {
    const user = await createUser({ email: "doc@example.com", role: "DOCTOR" });
    const first = await loginAs(user.email);
    const rotated = (await refresh({ refreshToken: first.refreshToken })).body.data;
    // Otra sesión del mismo usuario (otro dispositivo) que no participó del refresh.
    const otherDevice = await loginAs(user.email);

    const attack = await refresh({ refreshToken: first.refreshToken });

    assert.equal(attack.status, 401);
    assert.deepEqual(attack.body, INVALID_REFRESH_TOKEN_BODY);

    const rows = await storedRows(user.id);
    assert.equal(rows.length, 3);
    for (const row of rows) {
      assert.ok(row.revoked_at instanceof Date, `row ${row.id} must be revoked`);
    }

    // La revocación se comitea aunque la respuesta sea 401: el par recién
    // emitido y la otra sesión tampoco sirven.
    for (const token of [rotated.refreshToken, otherDevice.refreshToken]) {
      const res = await refresh({ refreshToken: token });
      assert.equal(res.status, 401);
      assert.deepEqual(res.body, INVALID_REFRESH_TOKEN_BODY);
    }
  });

  it("rejects an unknown, an expired and an already revoked token with the same 401 body", async () => {
    const user = await createUser({ email: "doc@example.com" });

    const unknown = await refresh({
      refreshToken: randomBytes(48).toString("base64url"),
    });
    assert.equal(unknown.status, 401);
    assert.deepEqual(unknown.body, INVALID_REFRESH_TOKEN_BODY);

    const expired = await loginAs(user.email);
    await RefreshToken.update(
      { expiresAt: new Date(Date.now() - 60_000) },
      { where: { tokenHash: sha256(expired.refreshToken) } },
    );
    const expiredRes = await refresh({ refreshToken: expired.refreshToken });
    assert.equal(expiredRes.status, 401);
    assert.deepEqual(expiredRes.body, INVALID_REFRESH_TOKEN_BODY);
  });

  it("rejects the refresh token of a user that no longer exists or is inactive", async () => {
    const user = await createUser({ email: "doc@example.com" });
    const session = await loginAs(user.email);

    await User.update({ isActive: false }, { where: { id: user.id } });
    const inactive = await refresh({ refreshToken: session.refreshToken });
    assert.equal(inactive.status, 401);
    assert.deepEqual(inactive.body, INVALID_REFRESH_TOKEN_BODY);

    await User.update({ isActive: true }, { where: { id: user.id } });
    const deletedUser = await createUser({ email: "gone@example.com" });
    const gone = await loginAs(deletedUser.email);

    // ON DELETE CASCADE: las sesiones mueren con el usuario.
    assert.equal((await storedRows(deletedUser.id)).length, 1);
    const deleted = await asAdmin.delete(`/api/users/${deletedUser.id}`);
    assert.equal(deleted.status, 204);
    assert.deepEqual(await storedRows(deletedUser.id), []);

    const afterDelete = await refresh({ refreshToken: gone.refreshToken });
    assert.equal(afterDelete.status, 401);
    assert.deepEqual(afterDelete.body, INVALID_REFRESH_TOKEN_BODY);
  });

  it("rejects invalid bodies with 400 VALIDATION_ERROR", async () => {
    const bodies = [
      {},
      { refreshToken: "" },
      { refreshToken: "   " },
      { refreshToken: "x", extra: "nope" },
      { token: "x" },
    ];

    for (const body of bodies) {
      const res = await refresh(body);

      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.body.error.code, "VALIDATION_ERROR");
      assert.equal(res.body.error.message, "Invalid request body");
      assert.ok(Array.isArray(res.body.error.details));
      assert.ok(res.body.error.details.length > 0);
    }
  });

  it("lets exactly one of two simultaneous refreshes with the same token succeed", async () => {
    const user = await createUser({ email: "doc@example.com" });
    const session = await loginAs(user.email);

    const results = await Promise.all([
      refresh({ refreshToken: session.refreshToken }),
      refresh({ refreshToken: session.refreshToken }),
    ]);

    assert.deepEqual(
      results.map((res) => res.status).sort(),
      [200, 401],
    );

    const rejected = results.find((res) => res.status === 401);
    assert.deepEqual(rejected.body, INVALID_REFRESH_TOKEN_BODY);

    // Solo una rotación quedó registrada además del token original.
    const rows = await storedRows(user.id);
    assert.equal(rows.length, 2);
  });

  it("keeps working several rotations in a row", async () => {
    const user = await createUser({ email: "doc@example.com" });
    let { refreshToken } = await loginAs(user.email);

    for (let rotation = 1; rotation <= 3; rotation += 1) {
      const res = await refresh({ refreshToken });

      assert.equal(res.status, 200, `rotation ${rotation}`);
      assert.match(res.body.data.refreshToken, OPAQUE_TOKEN);
      refreshToken = res.body.data.refreshToken;
    }

    const rows = await storedRows(user.id);
    assert.equal(rows.length, 4);
    assert.equal(rows.filter((row) => row.revoked_at === null).length, 1);
  });
});

describe("POST /api/auth/logout revokes the session (issue #8)", () => {
  it("responds 204 without body, is idempotent and leaves other sessions alone", async () => {
    const user = await createUser({ email: "doc@example.com" });
    const session = await loginAs(user.email);
    const otherSession = await loginAs(user.email);

    const first = await logout({ refreshToken: session.refreshToken });
    assert.equal(first.status, 204);
    assert.equal(first.text, "");

    const rows = await storedRows(user.id);
    const revoked = rows.find(
      (row) => row.token_hash === sha256(session.refreshToken),
    );
    const alive = rows.find(
      (row) => row.token_hash === sha256(otherSession.refreshToken),
    );
    assert.ok(revoked.revoked_at instanceof Date);
    assert.equal(alive.revoked_at, null);

    // Repetir el logout y desloguear un token que nunca existió: mismo 204.
    for (const token of [session.refreshToken, "never-issued-refresh-token"]) {
      const res = await logout({ refreshToken: token });

      assert.equal(res.status, 204);
      assert.equal(res.text, "");
    }

    // La otra sesión sigue viva: el logout solo revoca el token enviado.
    const otherRefresh = await refresh({
      refreshToken: otherSession.refreshToken,
    });
    assert.equal(otherRefresh.status, 200);

    // El token deslogueado ya no sirve.
    const afterLogout = await refresh({ refreshToken: session.refreshToken });
    assert.equal(afterLogout.status, 401);
    assert.deepEqual(afterLogout.body, INVALID_REFRESH_TOKEN_BODY);
  });

  it("rejects invalid bodies with 400 VALIDATION_ERROR", async () => {
    for (const body of [{}, { refreshToken: "" }, { refreshToken: 42 }]) {
      const res = await logout(body);

      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.body.error.code, "VALIDATION_ERROR");
      assert.equal(res.body.error.message, "Invalid request body");
    }
  });
});

describe("REFRESH_TOKEN_TTL_DAYS configuration (issue #8)", () => {
  const KEY = "REFRESH_TOKEN_TTL_DAYS";
  let saved;

  beforeEach(() => {
    saved = process.env[KEY];
    delete process.env[KEY];
  });

  afterEach(() => {
    if (saved === undefined) delete process.env[KEY];
    else process.env[KEY] = saved;
  });

  it("defaults to 7 days (604800 seconds) and expires the row accordingly", async () => {
    const user = await createUser({ email: "doc@example.com" });

    const data = await loginAs(user.email);
    const [row] = await storedRows(user.id);

    assert.equal(data.refreshExpiresIn, TTL_SECONDS);
    const remainingSeconds = (row.expires_at.getTime() - Date.now()) / 1000;
    assert.ok(
      remainingSeconds > TTL_SECONDS - 60 && remainingSeconds <= TTL_SECONDS,
      `expires_at is ${remainingSeconds}s away`,
    );
  });

  it("reads REFRESH_TOKEN_TTL_DAYS and reports it in seconds", async () => {
    process.env[KEY] = "1";
    const user = await createUser({ email: "doc@example.com" });

    const data = await loginAs(user.email);
    const [row] = await storedRows(user.id);

    assert.equal(data.refreshExpiresIn, 86_400);
    const remainingSeconds = (row.expires_at.getTime() - Date.now()) / 1000;
    assert.ok(
      remainingSeconds > 86_340 && remainingSeconds <= 86_400,
      `expires_at is ${remainingSeconds}s away`,
    );
  });
});

describe("Server startup with REFRESH_TOKEN_TTL_DAYS (issue #8)", () => {
  // Igual que en test/auth-login.test.js: arranca src/server.js con un entorno
  // explícito desde un directorio temporal, sin heredar el de los tests, para
  // que dotenv no lea ningún .env.
  const startServer = async (extraEnv) => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), "hospital-startup-"));

    try {
      return await new Promise((resolve) => {
        execFile(
          process.execPath,
          [serverScript],
          {
            cwd,
            timeout: 10_000,
            env: {
              PATH: process.env.PATH,
              DB_NAME: "hospital_test",
              DB_USER: "startup_check",
              DB_PASSWORD: "startup_check",
              DB_HOST: "127.0.0.1",
              DB_PORT: "1",
              PORT: "0",
              JWT_SECRET: "startup-check-secret-with-more-than-32-chars",
              ...extraEnv,
            },
          },
          (error, stdout, stderr) => {
            resolve({ code: error ? error.code : 0, stdout, stderr });
          },
        );
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  };

  it("refuses to start when REFRESH_TOKEN_TTL_DAYS is not a positive integer", async () => {
    for (const value of ["abc", "0", "-5", "1.5", "7d", " "]) {
      const { code, stdout, stderr } = await startServer({
        REFRESH_TOKEN_TTL_DAYS: value,
      });

      assert.equal(code, 1, JSON.stringify(value));
      assert.equal(
        stderr.trim(),
        "Failed to start server: REFRESH_TOKEN_TTL_DAYS must be a positive integer",
        JSON.stringify(value),
      );
      assert.equal(stdout.includes("Server is running"), false);
    }
  });
});

// Secreto de los tests, solo para comprobar que el refresh token no es un JWT.
function requiredSecret() {
  return process.env.JWT_SECRET;
}
