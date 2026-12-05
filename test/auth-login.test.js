import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, beforeEach, describe, it } from "node:test";
import jwt from "jsonwebtoken";
import { User, sequelize } from "../src/models/index.js";
import {
  closeDatabase,
  createUser,
  prepareDatabase,
  request,
  resetTables,
} from "./setup.js";

// Valores del contrato del issue #2 escritos a mano: el test no reusa las
// constantes de src/utils/jwt.js para detectar si alguien las cambia.
const ISSUER = "hospital-api";
const AUDIENCE = "hospital-clients";
const EXPIRES_IN = 900;
const PASSWORD = "Password123!";

// Mismo 401 para email inexistente, contraseña incorrecta y usuario inactivo.
const INVALID_CREDENTIALS_BODY = {
  error: { code: "INVALID_CREDENTIALS", message: "Invalid credentials" },
};

const serverScript = fileURLToPath(new URL("../src/server.js", import.meta.url));

const login = (body) => request.post("/api/auth/login").send(body);

before(prepareDatabase);
beforeEach(resetTables);
after(closeDatabase);

describe("POST /api/auth/login (issue #2)", () => {
  it("returns 200 with { data: { accessToken, tokenType: Bearer, expiresIn: 900 } } plus the refresh token pair", async () => {
    const user = await createUser({ email: "doc@example.com", role: "DOCTOR" });

    const res = await login({ email: user.email, password: PASSWORD });

    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.body), ["data"]);
    assert.deepEqual(Object.keys(res.body.data).sort(), [
      "accessToken",
      "expiresIn",
      "refreshExpiresIn",
      "refreshToken",
      "tokenType",
    ]);
    assert.equal(typeof res.body.data.accessToken, "string");
    assert.equal(res.body.data.tokenType, "Bearer");
    assert.equal(res.body.data.expiresIn, EXPIRES_IN);
    // El refresh token (issue #8) se prueba en test/auth-refresh.test.js.
    assert.equal(typeof res.body.data.refreshToken, "string");
    assert.equal(res.body.data.refreshExpiresIn, 7 * 24 * 60 * 60);
  });

  it("issues an HS256 token with sub, role, iss, aud, iat, exp (exp - iat = 900) and no sensitive data", async () => {
    const user = await createUser({ email: "doc@example.com", role: "DOCTOR" });

    const res = await login({ email: user.email, password: PASSWORD });
    const token = res.body.data?.accessToken;

    assert.equal(res.status, 200);

    const decoded = jwt.decode(token, { complete: true });
    assert.equal(decoded.header.alg, "HS256");
    assert.deepEqual(Object.keys(decoded.payload).sort(), [
      "aud",
      "exp",
      "iat",
      "iss",
      "role",
      "sub",
    ]);

    // La firma se valida con el mismo secreto, emisor, audiencia y algoritmo.
    const payload = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
      issuer: ISSUER,
      audience: AUDIENCE,
    });

    assert.equal(payload.sub, String(user.id));
    assert.equal(payload.role, "DOCTOR");
    assert.equal(payload.iss, ISSUER);
    assert.equal(payload.aud, AUDIENCE);
    assert.equal(payload.exp - payload.iat, EXPIRES_IN);

    for (const field of ["password", "passwordHash", "hash", "email", "name", "isActive"]) {
      assert.equal(field in payload, false, field);
    }

    // El payload es Base64URL legible: no puede contener datos sensibles.
    const rawPayload = Buffer.from(token.split(".")[1], "base64url").toString("utf8");
    assert.equal(rawPayload.includes(PASSWORD), false);
    assert.equal(rawPayload.includes(user.email), false);
    assert.equal(rawPayload.includes("$2b$"), false);
  });

  it("returns the same 401 INVALID_CREDENTIALS for unknown email, wrong password and inactive user", async () => {
    const active = await createUser({ email: "active@example.com" });
    const inactive = await createUser({ email: "inactive@example.com" });
    await User.update({ isActive: false }, { where: { id: inactive.id } });

    const unknownEmail = await login({ email: "ghost@example.com", password: PASSWORD });
    const wrongPassword = await login({ email: active.email, password: "WrongPassword1!" });
    const inactiveUser = await login({ email: inactive.email, password: PASSWORD });

    for (const res of [unknownEmail, wrongPassword, inactiveUser]) {
      assert.equal(res.status, 401);
      assert.deepEqual(res.body, INVALID_CREDENTIALS_BODY);
    }

    // Byte a byte idénticas: nada permite distinguir cuál de los tres casos fue.
    assert.equal(wrongPassword.text, unknownEmail.text);
    assert.equal(inactiveUser.text, unknownEmail.text);

    // El usuario inactivo sigue inactivo (el login no lo modifica).
    const stored = await User.findByPk(inactive.id);
    assert.equal(stored.isActive, false);
  });

  it("never exposes the password or its hash in any login response", async () => {
    const user = await createUser({ email: "doc@example.com" });
    const { password: hash } = await User.findByPk(user.id);

    const responses = [
      await login({ email: user.email, password: PASSWORD }),
      await login({ email: user.email, password: "WrongPassword1!" }),
      await login({ email: "ghost@example.com", password: PASSWORD }),
    ];

    for (const res of responses) {
      assert.equal(res.text.includes("password"), false);
      assert.equal(res.text.includes(PASSWORD), false);
      assert.equal(res.text.includes(hash), false);
    }
  });

  it("never logs the password or its hash while logging in, even with SQL logging on", async () => {
    const user = await createUser({ email: "doc@example.com" });
    const { password: hash } = await User.findByPk(user.id);

    // Captura lo mismo que imprimiría DB_LOGGING=true y cualquier console.*.
    const lines = [];
    const capture = (...args) => lines.push(args.map(String).join(" "));
    const original = {
      logging: sequelize.options.logging,
      log: console.log,
      error: console.error,
      warn: console.warn,
    };

    sequelize.options.logging = capture;
    console.log = capture;
    console.error = capture;
    console.warn = capture;

    try {
      await login({ email: user.email, password: PASSWORD });
      await login({ email: user.email, password: "WrongPassword1!" });
      await login({ email: "ghost@example.com", password: PASSWORD });
    } finally {
      sequelize.options.logging = original.logging;
      console.log = original.log;
      console.error = original.error;
      console.warn = original.warn;
    }

    assert.ok(lines.length > 0, "SQL logging should have captured the login queries");

    for (const line of lines) {
      assert.equal(line.includes(PASSWORD), false, line);
      assert.equal(line.includes("WrongPassword1!"), false, line);
      assert.equal(line.includes(hash), false, line);
    }
  });

  it("keeps returning 400 VALIDATION_ERROR when email or password is missing", async () => {
    await createUser({ email: "doc@example.com" });

    const res = await login({});

    assert.equal(res.status, 400);
    assert.deepEqual(res.body, {
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid request body",
        details: ["email is a required field", "password is a required field"],
      },
    });
  });
});

describe("Server startup with JWT_SECRET (issue #2)", () => {
  // Arranca src/server.js con un entorno explícito (sin heredar el de los
  // tests) y desde un directorio temporal, para que dotenv no lea ningún .env.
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

  it("refuses to start when JWT_SECRET is missing", async () => {
    const { code, stdout, stderr } = await startServer({});

    assert.equal(code, 1);
    assert.equal(
      stderr.trim(),
      "Failed to start server: Missing required environment variable: JWT_SECRET",
    );
    assert.equal(stdout.includes("Server is running"), false);
  });

  it("refuses to start when JWT_SECRET is shorter than 32 characters", async () => {
    const { code, stdout, stderr } = await startServer({ JWT_SECRET: "too-short-secret" });

    assert.equal(code, 1);
    assert.equal(
      stderr.trim(),
      "Failed to start server: JWT_SECRET must be at least 32 characters long",
    );
    assert.equal(stdout.includes("Server is running"), false);
  });
});
