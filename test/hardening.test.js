import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import supertest from "supertest";
import { createApp } from "../src/app.js";
import {
  closeDatabase,
  createUser,
  prepareDatabase,
  resetTables,
  tokenFor,
} from "./setup.js";

// Issue #7 — Hardening OWASP (API2/API4/API8): cabeceras de helmet,
// Content-Security-Policy compatible con Swagger UI y límite de intentos de
// login. Cada test arma su propia app: el contador del limitador vive en la
// instancia creada por createApp().

const PASSWORD = "Password123!";

const TOO_MANY_REQUESTS_BODY = {
  error: {
    code: "TOO_MANY_REQUESTS",
    message: "Too many login attempts, please try again later",
  },
};

const INVALID_CREDENTIALS_BODY = {
  error: { code: "INVALID_CREDENTIALS", message: "Invalid credentials" },
};

// Cabeceras que helmet 8 agrega por defecto (además de la CSP).
const HELMET_HEADERS = {
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "origin-agent-cluster": "?1",
  "referrer-policy": "no-referrer",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "x-dns-prefetch-control": "off",
  "x-download-options": "noopen",
  "x-frame-options": "SAMEORIGIN",
  "x-permitted-cross-domain-policies": "none",
  "x-xss-protection": "0",
};

// CSP por defecto de helmet sin `upgrade-insecure-requests` (decisión del
// issue #7: Swagger UI tiene que funcionar por http plano en desarrollo).
const EXPECTED_CSP = {
  "default-src": ["'self'"],
  "base-uri": ["'self'"],
  "font-src": ["'self'", "https:", "data:"],
  "form-action": ["'self'"],
  "frame-ancestors": ["'self'"],
  "img-src": ["'self'", "data:"],
  "object-src": ["'none'"],
  "script-src": ["'self'"],
  "script-src-attr": ["'none'"],
  "style-src": ["'self'", "https:", "'unsafe-inline'"],
};

const parseCsp = (header) =>
  Object.fromEntries(
    header
      .split(";")
      .map((directive) => directive.trim())
      .filter(Boolean)
      .map((directive) => {
        const [name, ...values] = directive.split(/\s+/);
        return [name, values];
      }),
  );

const smallLimitApp = () =>
  supertest(createApp({ loginRateLimit: { limit: 3, windowMs: 60_000 } }));

const login = (client, body) => client.post("/api/auth/login").send(body);

before(prepareDatabase);
beforeEach(resetTables);
after(closeDatabase);

describe("Security headers with helmet (issue #7)", () => {
  const request = supertest(createApp());

  it("adds helmet headers and omits x-powered-by on success, 401 and 404 responses", async () => {
    const responses = {
      health: await request.get("/api/health"),
      unauthenticated: await request.get("/api/patients"),
      notFound: await request.get("/api/does-not-exist"),
    };

    assert.equal(responses.health.status, 200);
    assert.equal(responses.unauthenticated.status, 401);
    assert.equal(responses.notFound.status, 404);

    for (const [name, res] of Object.entries(responses)) {
      for (const [header, value] of Object.entries(HELMET_HEADERS)) {
        assert.equal(res.headers[header], value, `${name}: ${header}`);
      }
      assert.ok(res.headers["content-security-policy"], `${name}: CSP`);
      assert.equal(res.headers["x-powered-by"], undefined, `${name}: x-powered-by`);
    }
  });

  it("keeps the previous bodies of the touched routes unchanged", async () => {
    const health = await request.get("/api/health");
    const notFound = await request.get("/api/does-not-exist");

    assert.deepEqual(health.body, {
      status: "ok",
      version: process.env.APP_VERSION ?? "dev",
    });
    assert.deepEqual(notFound.body, {
      error: { code: "ROUTE_NOT_FOUND", message: "Route not found" },
    });
  });
});

describe("Content-Security-Policy compatible with Swagger UI (issue #7)", () => {
  const request = supertest(createApp());

  it("serves /docs/ with the helmet CSP minus upgrade-insecure-requests", async () => {
    const res = await request.get("/docs/");

    assert.equal(res.status, 200);
    assert.deepEqual(parseCsp(res.headers["content-security-policy"]), EXPECTED_CSP);
    for (const [header, value] of Object.entries(HELMET_HEADERS)) {
      assert.equal(res.headers[header], value, header);
    }
    assert.equal(res.headers["x-powered-by"], undefined);
  });

  it("allows what Swagger UI needs without unsafe-eval or wildcard scripts", async () => {
    const res = await request.get("/docs/");
    const csp = parseCsp(res.headers["content-security-policy"]);

    // Los scripts de Swagger son archivos del mismo origen (sin inline).
    assert.deepEqual(csp["script-src"], ["'self'"]);
    assert.deepEqual(csp["script-src-attr"], ["'none'"]);
    // Estilos inline e íconos data: que usa Swagger UI.
    assert.ok(csp["style-src"].includes("'unsafe-inline'"));
    assert.ok(csp["img-src"].includes("data:"));
    // fetch de /openapi.yaml y "Try it out" van al mismo origen (default-src).
    assert.equal(csp["connect-src"], undefined);
    assert.deepEqual(csp["default-src"], ["'self'"]);
    // Por http plano (p. ej. una IP de la LAN) el navegador no debe pasar a https.
    assert.equal("upgrade-insecure-requests" in csp, false);

    const raw = res.headers["content-security-policy"];
    assert.equal(raw.includes("'unsafe-eval'"), false);
    assert.equal(/script-src[^;]*\*/.test(raw), false);
  });

  it("applies the same CSP to the Swagger assets, the initializer and /openapi.yaml", async () => {
    for (const url of [
      "/docs/swagger-ui-bundle.js",
      "/docs/swagger-initializer.js",
      "/openapi.yaml",
    ]) {
      const res = await request.get(url);

      assert.equal(res.status, 200, url);
      assert.deepEqual(parseCsp(res.headers["content-security-policy"]), EXPECTED_CSP, url);
      assert.equal(res.headers["x-content-type-options"], "nosniff", url);
    }
  });

  it("disables the external validator badge so img-src can stay 'self' data:", async () => {
    const res = await request.get("/docs/swagger-initializer.js");

    assert.equal(res.status, 200);
    assert.match(res.text, /validatorUrl: "none"/);
    assert.match(res.text, /url: "\/openapi\.yaml"/);
  });
});

describe("Rate limit on POST /api/auth/login (issue #7)", () => {
  it("returns 429 TOO_MANY_REQUESTS once the limit is exceeded, counting failed and successful attempts", async () => {
    await createUser({ email: "doc@example.com", role: "DOCTOR" });
    const request = smallLimitApp();

    const invalidBody = await login(request, {});
    const wrongPassword = await login(request, {
      email: "doc@example.com",
      password: "WrongPassword1!",
    });
    const valid = await login(request, { email: "doc@example.com", password: PASSWORD });
    const blocked = await login(request, { email: "doc@example.com", password: PASSWORD });

    // Por debajo del límite el login se comporta como siempre.
    assert.equal(invalidBody.status, 400);
    assert.equal(invalidBody.body.error.code, "VALIDATION_ERROR");
    assert.equal(wrongPassword.status, 401);
    assert.deepEqual(wrongPassword.body, INVALID_CREDENTIALS_BODY);
    assert.equal(valid.status, 200);
    assert.equal(valid.body.data.tokenType, "Bearer");

    assert.match(invalidBody.headers.ratelimit, /^limit=3, remaining=2, reset=\d+$/);
    assert.match(wrongPassword.headers.ratelimit, /^limit=3, remaining=1, reset=\d+$/);
    assert.match(valid.headers.ratelimit, /^limit=3, remaining=0, reset=\d+$/);

    // El 4.º intento se rechaza aunque las credenciales sean válidas.
    assert.equal(blocked.status, 429);
    assert.match(blocked.headers["content-type"], /application\/json/);
    assert.deepEqual(blocked.body, TOO_MANY_REQUESTS_BODY);
    assert.equal(blocked.headers["ratelimit-policy"], "3;w=60");
    assert.match(blocked.headers.ratelimit, /^limit=3, remaining=0, reset=\d+$/);
    assert.match(blocked.headers["retry-after"], /^\d+$/);
    assert.equal(blocked.headers["x-ratelimit-limit"], undefined);
    assert.equal(blocked.headers["x-content-type-options"], "nosniff");
  });

  it("counts wrong-credential attempts: 401 x limit, then 429", async () => {
    const request = smallLimitApp();
    const statuses = [];

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const res = await login(request, { email: "ghost@example.com", password: PASSWORD });
      statuses.push(res.status);
      if (res.status === 401) {
        assert.deepEqual(res.body, INVALID_CREDENTIALS_BODY);
      } else {
        assert.deepEqual(res.body, TOO_MANY_REQUESTS_BODY);
      }
    }

    assert.deepEqual(statuses, [401, 401, 401, 429]);
  });

  it("only limits POST /api/auth/login: other routes keep working after the limit", async () => {
    const request = smallLimitApp();
    const token = await tokenFor("DOCTOR", { email: "doc@example.com" });

    for (let attempt = 0; attempt < 4; attempt += 1) {
      await login(request, { email: "ghost@example.com", password: PASSWORD });
    }
    const blocked = await login(request, { email: "ghost@example.com", password: PASSWORD });
    assert.equal(blocked.status, 429);

    const health = await request.get("/api/health");
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, {
      status: "ok",
      version: process.env.APP_VERSION ?? "dev",
    });
    assert.equal(health.headers.ratelimit, undefined);

    const me = await request.get("/api/auth/me").set("Authorization", `Bearer ${token}`);
    assert.equal(me.status, 200);
    assert.equal(me.body.data.email, "doc@example.com");

    // Otro método sobre la misma ruta no pasa por el limitador.
    const getLogin = await request.get("/api/auth/login");
    assert.equal(getLogin.status, 404);
    assert.deepEqual(getLogin.body, {
      error: { code: "ROUTE_NOT_FOUND", message: "Route not found" },
    });
  });

  it("keeps one counter per app instance: a fresh app is not limited", async () => {
    await createUser({ email: "doc@example.com", role: "DOCTOR" });
    const exhausted = smallLimitApp();

    for (let attempt = 0; attempt < 3; attempt += 1) {
      await login(exhausted, { email: "ghost@example.com", password: PASSWORD });
    }
    assert.equal(
      (await login(exhausted, { email: "doc@example.com", password: PASSWORD })).status,
      429,
    );

    const fresh = smallLimitApp();
    const res = await login(fresh, { email: "doc@example.com", password: PASSWORD });

    assert.equal(res.status, 200);
    assert.match(res.headers.ratelimit, /^limit=3, remaining=2, reset=\d+$/);
  });
});

describe("Railway proxy: trust proxy and per-client login limit (T1/S6)", () => {
  it("trusts exactly one proxy hop so req.ip is the client behind Railway", () => {
    assert.equal(createApp().get("trust proxy"), 1);
  });

  it("keys the login limit on X-Forwarded-For, not on the proxy IP", async () => {
    const request = supertest(createApp({ loginRateLimit: { limit: 2, windowMs: 60_000 } }));
    const attempt = (clientIp) =>
      request
        .post("/api/auth/login")
        .set("X-Forwarded-For", clientIp)
        .send({ email: "ghost@example.com", password: PASSWORD });

    // Un cliente agota su ventana (límite 2).
    assert.equal((await attempt("203.0.113.10")).status, 401);
    assert.equal((await attempt("203.0.113.10")).status, 401);
    const blocked = await attempt("203.0.113.10");
    assert.equal(blocked.status, 429);
    assert.deepEqual(blocked.body, TOO_MANY_REQUESTS_BODY);

    // Otro cliente (otra IP delante del proxy) conserva su propio contador:
    // si el limitador usara la IP del proxy, los dos compartirían el bloqueo.
    const other = await attempt("203.0.113.20");
    assert.equal(other.status, 401);
    assert.deepEqual(other.body, INVALID_CREDENTIALS_BODY);
    assert.match(other.headers.ratelimit, /^limit=2, remaining=1, reset=\d+$/);
  });
});

describe("Login rate limit configuration (issue #7)", () => {
  const ENV_KEYS = ["LOGIN_RATE_LIMIT_MAX", "LOGIN_RATE_LIMIT_WINDOW_MS"];
  let saved;

  beforeEach(() => {
    saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
    for (const key of ENV_KEYS) delete process.env[key];
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  const policyOf = async (app) =>
    (await login(supertest(app), { email: "ghost@example.com", password: PASSWORD }))
      .headers["ratelimit-policy"];

  it("defaults to 10 attempts per 15-minute window", async () => {
    assert.equal(await policyOf(createApp()), "10;w=900");
  });

  it("reads LOGIN_RATE_LIMIT_MAX and LOGIN_RATE_LIMIT_WINDOW_MS when set", async () => {
    process.env.LOGIN_RATE_LIMIT_MAX = "2";
    process.env.LOGIN_RATE_LIMIT_WINDOW_MS = "30000";

    assert.equal(await policyOf(createApp()), "2;w=30");
  });

  it("lets createApp({ loginRateLimit }) override the environment", async () => {
    process.env.LOGIN_RATE_LIMIT_MAX = "2";

    assert.equal(
      await policyOf(createApp({ loginRateLimit: { limit: 5, windowMs: 120_000 } })),
      "5;w=120",
    );
  });

  it("fails fast when an env var is not a positive integer", () => {
    for (const value of ["abc", "0", "-5", "1.5", "10abc", " "]) {
      process.env.LOGIN_RATE_LIMIT_MAX = value;
      assert.throws(() => createApp(), {
        message: "LOGIN_RATE_LIMIT_MAX must be a positive integer",
      }, JSON.stringify(value));
    }
    delete process.env.LOGIN_RATE_LIMIT_MAX;

    process.env.LOGIN_RATE_LIMIT_WINDOW_MS = "15m";
    assert.throws(() => createApp(), {
      message: "LOGIN_RATE_LIMIT_WINDOW_MS must be a positive integer",
    });
  });

  it("rejects non-positive-integer options", () => {
    assert.throws(() => createApp({ loginRateLimit: { limit: 0 } }), {
      message: "loginRateLimit.limit must be a positive integer",
    });
    assert.throws(() => createApp({ loginRateLimit: { windowMs: 1.5 } }), {
      message: "loginRateLimit.windowMs must be a positive integer",
    });
  });
});
