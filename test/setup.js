import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import supertest from "supertest";
import { createApp } from "../src/app.js";
import { requiredJwtSecret } from "../src/config/env.js";
import { ensureNativeEnums } from "../src/config/native-enums.js";
import { Specialty, sequelize } from "../src/models/index.js";
import {
  JWT_ALGORITHM,
  JWT_AUDIENCE,
  JWT_ISSUER,
  issueAccessToken,
} from "../src/utils/jwt.js";

const TEST_DB_NAME = "hospital_test";
let sequence = 0;

const nextSeq = () => ++sequence;

// Límite de login alto para la suite: un mismo archivo puede hacer más de 10
// logins (el default) en su proceso. El limitador se prueba con límites
// chicos en test/hardening.test.js.
export const TEST_LOGIN_RATE_LIMIT = Object.freeze({ limit: 1000 });

export const request = supertest(
  createApp({ loginRateLimit: TEST_LOGIN_RATE_LIMIT }),
);

/**
 * Access Token válido (mismo secreto, alg, iss y aud que el login) para el
 * rol pedido, SIN crear una fila en users. authenticate solo verifica la
 * firma y los claims, así que alcanza para los recursos protegidos y no
 * altera conteos ni listados de /api/users. Para /api/auth/me (que sí busca
 * al usuario en la base) usar tokenFor(role).
 */
export const staffToken = (role) => issueAccessToken({ id: 999999, role });

/**
 * Cliente HTTP que manda `Authorization: Bearer <token>` del rol pedido en
 * cada petición: asRole("DOCTOR").get("/api/patients").
 */
export const asRole = (role) => {
  const withToken = (req) =>
    req.set("Authorization", `Bearer ${staffToken(role)}`);

  return {
    get: (url) => withToken(request.get(url)),
    post: (url) => withToken(request.post(url)),
    patch: (url) => withToken(request.patch(url)),
    delete: (url) => withToken(request.delete(url)),
  };
};

// ADMIN tiene permiso sobre todas las rutas de la matriz (issue #5): es el
// cliente por defecto de los tests de cada recurso y de los helpers create*.
export const asAdmin = asRole("ADMIN");

/**
 * Impide ejecutar operaciones destructivas fuera de la base aislada de tests.
 */
export function assertTestDatabase() {
  const dbName = process.env.DB_NAME;

  if (dbName !== TEST_DB_NAME) {
    throw new Error(
      `Refusing to run tests against database "${dbName ?? ""}": DB_NAME must be ${TEST_DB_NAME}`,
    );
  }
}

/**
 * Verifica aislamiento y recrea el esquema limpio antes de correr cada archivo.
 */
export async function prepareDatabase() {
  assertTestDatabase();
  await sequelize.authenticate();
  // reset: recrea los tipos ENUM nativos aunque la base tenga valores viejos.
  await ensureNativeEnums(sequelize, { reset: true });
  await sequelize.sync({ force: true });
}

/**
 * Limpia todas las tablas y reinicia secuencias entre tests.
 */
export async function resetTables() {
  assertTestDatabase();
  await sequelize.query(
    "TRUNCATE TABLE appointments, refresh_tokens, doctors, nurses, patients, specialties, users RESTART IDENTITY CASCADE",
  );
}

/**
 * Limpia residuos de la corrida y cierra el pool de Sequelize.
 */
export async function closeDatabase() {
  await resetTables();
  await sequelize.close();
}

export async function createSpecialty(name = `Specialty ${nextSeq()}`) {
  return Specialty.create({ name });
}

export async function createPatient(overrides = {}) {
  const seq = nextSeq();
  const res = await asAdmin.post("/api/patients").send({
    firstName: "Lucia",
    lastName: "Gomez",
    documentNumber: String(30000000 + seq),
    birthDate: "1992-05-14",
    ...overrides,
  });

  assert.equal(res.status, 201);
  return res.body.data;
}

export async function createUser(overrides = {}) {
  const seq = nextSeq();
  const res = await asAdmin.post("/api/users").send({
    name: "Ada Lovelace",
    email: `user${seq}@example.com`,
    password: "Password123!",
    role: "RECEPTIONIST",
    ...overrides,
  });

  assert.equal(res.status, 201);
  return res.body.data;
}

/**
 * Crea un usuario con el rol pedido (vía API) y devuelve un Access Token
 * válido firmado con issueAccessToken, igual al que emite el login.
 */
export async function tokenFor(role = "ADMIN", overrides = {}) {
  const user = await createUser({ role, ...overrides });
  return issueAccessToken(user);
}

// Secreto distinto del de .env.test (mismo largo mínimo de 32 caracteres).
const OTHER_SECRET = "another-secret-that-the-api-does-not-know-0123456789";

const base64UrlJson = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

const signWith = (payload, { secret = requiredJwtSecret(), ...options } = {}) =>
  jwt.sign(payload, secret, {
    algorithm: JWT_ALGORITHM,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: 900,
    ...options,
  });

/**
 * Tokens inválidos para probar authenticate. Cada uno lleva los claims de
 * `payload` (por defecto un ADMIN), así que solo falla por lo que se altera.
 */
export const badTokens = {
  // Vencido: exp quedó 10 segundos en el pasado.
  expired: (payload) => signWith(payload, { expiresIn: -10 }),
  // Firmado con un secreto que la API no conoce.
  otherSecret: (payload) => signWith(payload, { secret: OTHER_SECRET }),
  wrongIssuer: (payload) => signWith(payload, { issuer: "evil-issuer" }),
  wrongAudience: (payload) => signWith(payload, { audience: "evil-clients" }),
  // Mismo secreto pero otro algoritmo: solo lo rechaza `algorithms` fijado.
  otherAlgorithm: (payload) => signWith(payload, { algorithm: "HS512" }),
  // `alg: none` sin firma (el segmento final queda vacío).
  algNone: (payload) => {
    const now = Math.floor(Date.now() / 1000);
    const header = base64UrlJson({ alg: "none", typ: "JWT" });
    const body = base64UrlJson({
      ...payload,
      iat: now,
      exp: now + 900,
      iss: JWT_ISSUER,
      aud: JWT_AUDIENCE,
    });
    return `${header}.${body}.`;
  },
  // Token válido con el payload editado (p. ej. role: ADMIN) y la firma original.
  tampered: (payload, changes = { role: "ADMIN" }) => {
    const [header, body, signature] = signWith(payload).split(".");
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return `${header}.${base64UrlJson({ ...claims, ...changes })}.${signature}`;
  },
  malformed: () => "not-a-jwt",
};

export async function createDoctor(specialtyId, overrides = {}) {
  const seq = nextSeq();
  const res = await asAdmin.post("/api/doctors").send({
    firstName: "Gregory",
    lastName: "House",
    licenseNumber: `MN-${10000 + seq}`,
    specialtyId,
    ...overrides,
  });

  assert.equal(res.status, 201);
  return res.body.data;
}

export async function createNurse(overrides = {}) {
  const seq = nextSeq();
  const res = await asAdmin.post("/api/nurses").send({
    firstName: "Clara",
    lastName: "Barton",
    licenseNumber: `EN-${10000 + seq}`,
    ...overrides,
  });

  assert.equal(res.status, 201);
  return res.body.data;
}

export async function createAppointment(overrides = {}) {
  const res = await asAdmin.post("/api/appointments").send({
    durationMinutes: 30,
    reason: "Control clínico",
    ...overrides,
  });

  assert.equal(res.status, 201);
  return res.body.data;
}
