import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { parse } from "yaml";
import { ADMIN_ONLY, ADMIN_RECEPTION, STAFF } from "../src/config/roles.js";
import { authRouter } from "../src/routes/auth.routes.js";
import { userRouter } from "../src/routes/user.routes.js";
import { specialtyRouter } from "../src/routes/specialty.routes.js";
import { patientRouter } from "../src/routes/patient.routes.js";
import { doctorRouter } from "../src/routes/doctor.routes.js";
import { nurseRouter } from "../src/routes/nurse.routes.js";
import { appointmentRouter } from "../src/routes/appointment.routes.js";

// No toca la base: compara el contrato docs/openapi.yaml con las rutas reales
// de Express y con la matriz de permisos (issue #6).
const specText = readFileSync(
  new URL("../docs/openapi.yaml", import.meta.url),
  "utf8",
);
const spec = parse(specText);

const HTTP_METHODS = ["get", "post", "put", "patch", "delete"];
const PUBLIC_OPERATIONS = new Set([
  "GET /api/health",
  "POST /api/auth/login",
  "POST /api/auth/refresh",
  "POST /api/auth/logout",
]);
const BEARER = [{ bearerAuth: [] }];

// Prefijo con el que se monta cada router: el mismo que en src/app.js y
// src/routes/index.js. Si se agrega un router nuevo, se suma acá.
const MOUNTED_ROUTERS = [
  ["/api/auth", authRouter],
  ["/api/users", userRouter],
  ["/api/specialties", specialtyRouter],
  ["/api/patients", patientRouter],
  ["/api/doctors", doctorRouter],
  ["/api/nurses", nurseRouter],
  ["/api/appointments", appointmentRouter],
];

// Rutas declaradas directamente en src/app.js (fuera de los routers).
const APP_OPERATIONS = ["GET /api/health"];

/**
 * Devuelve "MÉTODO /ruta" de cada endpoint, con los parámetros en formato
 * OpenAPI (`:id` → `{id}`). Solo usa `layer.route.path` y
 * `layer.route.methods` de cada router, no propiedades internas de Express
 * (como el prefijo de montaje), que pueden cambiar entre versiones.
 */
function expressOperations() {
  const operations = new Set(APP_OPERATIONS);

  for (const [prefix, router] of MOUNTED_ROUTERS) {
    for (const layer of router.stack) {
      if (!layer.route) continue;

      const fullPath = `${prefix}${layer.route.path}`.replace(/\/$/, "");
      for (const method of Object.keys(layer.route.methods)) {
        operations.add(`${method.toUpperCase()} ${fullPath}`);
      }
    }
  }

  return new Set(
    [...operations].map((operation) => operation.replace(/:(\w+)/g, "{$1}")),
  );
}

function specOperations() {
  const operations = [];

  for (const [path, item] of Object.entries(spec.paths)) {
    for (const method of HTTP_METHODS) {
      if (item[method]) {
        operations.push({
          key: `${method.toUpperCase()} ${path}`,
          method,
          path,
          op: item[method],
        });
      }
    }
  }

  return operations;
}

// Resuelve un $ref local ("#/components/...") del contrato.
function resolve(node) {
  if (!node?.$ref) {
    return node;
  }

  return node.$ref
    .replace(/^#\//, "")
    .split("/")
    .reduce((current, segment) => current[segment], spec);
}

// Roles que la matriz de src/config/roles.js permite para cada operación.
function expectedRoles(method, path) {
  if (path === "/api/auth/me") return "any authenticated user";
  if (path.startsWith("/api/users")) return ADMIN_ONLY.join(", ");
  if (method === "get") return STAFF.join(", ");
  if (method === "delete") return ADMIN_ONLY.join(", ");
  if (/^\/api\/(patients|appointments)/.test(path)) {
    return ADMIN_RECEPTION.join(", ");
  }
  return ADMIN_ONLY.join(", ");
}

const protectedOperations = () =>
  specOperations().filter(({ key }) => !PUBLIC_OPERATIONS.has(key));

const effectiveSecurity = (op) => op.security ?? spec.security;

const exampleValues = (response) =>
  Object.values(resolve(response).content["application/json"].examples).map(
    (example) => example.value,
  );

describe("OpenAPI contract (docs/openapi.yaml)", () => {
  it("declares the bearerAuth security scheme (HTTP bearer, JWT)", () => {
    const scheme = spec.components?.securitySchemes?.bearerAuth;

    assert.ok(scheme, "components.securitySchemes.bearerAuth is missing");
    assert.equal(scheme.type, "http");
    assert.equal(scheme.scheme, "bearer");
    assert.equal(scheme.bearerFormat, "JWT");
    assert.match(scheme.description ?? "", /POST \/api\/auth\/login/);
  });

  it("requires bearerAuth globally", () => {
    assert.deepEqual(spec.security, BEARER);
  });

  it("declares a relative server first, then Local and Production", () => {
    // El primero tiene que ser relativo: Swagger UI lo resuelve contra la URL
    // donde se abrió /docs, así "Try it out" apunta al mismo origen (Railway en
    // producción) sin editar nada a mano.
    assert.deepEqual(
      spec.servers.map(({ url }) => url),
      [
        "/",
        "http://localhost:3000",
        "https://api-production-c170d3d7.up.railway.app",
      ],
    );

    for (const server of spec.servers) {
      assert.equal(typeof server.description, "string", server.url);
      assert.match(server.description, /\S/, server.url);
    }

    // OpenAPI concatena server.url + path y swagger-client recorta la "/"
    // final del server: el resultado no puede llevar "//".
    const [sameOrigin] = spec.servers;
    const base = sameOrigin.url.replace(/\/$/, "");
    for (const path of Object.keys(spec.paths)) {
      assert.doesNotMatch(`${base}${path}`, /\/\//, path);
    }
  });

  it("documents every Express /api route and nothing else", () => {
    const fromExpress = [...expressOperations()].sort();
    const fromSpec = specOperations()
      .map(({ key }) => key)
      .sort();

    assert.deepEqual(fromSpec, fromExpress);
  });

  it("keeps the public operations public (security: [])", () => {
    for (const { key, op } of specOperations()) {
      if (PUBLIC_OPERATIONS.has(key)) {
        assert.deepEqual(op.security, [], key);
      }
    }
  });

  it("requires bearerAuth on every other operation", () => {
    for (const { key, op } of protectedOperations()) {
      assert.deepEqual(effectiveSecurity(op), BEARER, key);
    }
  });

  it("documents 401 and 403 with the shared responses on protected operations", () => {
    for (const { key, op } of protectedOperations()) {
      assert.deepEqual(
        op.responses["401"],
        { $ref: "#/components/responses/Unauthorized" },
        `${key} 401`,
      );

      if (key === "GET /api/auth/me") {
        // Cualquier rol autenticado puede ver su perfil: nunca responde 403.
        assert.equal(op.responses["403"], undefined, `${key} 403`);
      } else {
        assert.deepEqual(
          op.responses["403"],
          { $ref: "#/components/responses/Forbidden" },
          `${key} 403`,
        );
      }
    }
  });

  it("shapes Unauthorized and Forbidden with the standard error schema", () => {
    const { Unauthorized, Forbidden } = spec.components.responses;

    for (const response of [Unauthorized, Forbidden]) {
      assert.deepEqual(response.content["application/json"].schema, {
        $ref: "#/components/schemas/Error",
      });
    }

    assert.deepEqual(
      exampleValues(Unauthorized).map(({ error }) => error),
      [
        { code: "UNAUTHENTICATED", message: "Authentication token is required" },
        { code: "INVALID_TOKEN", message: "Invalid or expired token" },
      ],
    );
    assert.deepEqual(exampleValues(Forbidden), [
      { error: { code: "FORBIDDEN", message: "Insufficient permissions" } },
    ]);
  });

  it("states the allowed roles of the matrix in each protected operation", () => {
    for (const { key, method, path, op } of protectedOperations()) {
      const match = /Allowed roles: ([^.]+)\./.exec(op.description ?? "");

      assert.ok(match, `${key} has no "Allowed roles: ..." in its description`);
      assert.equal(match[1], expectedRoles(method, path), key);
    }
  });

  it("documents POST /api/auth/login under the Auth tag", () => {
    assert.ok(spec.tags.some(({ name }) => name === "Auth"), "Auth tag");

    const login = spec.paths["/api/auth/login"]?.post;
    assert.ok(login, "POST /api/auth/login is missing");
    assert.deepEqual(login.tags, ["Auth"]);

    const body = resolve(login.requestBody.content["application/json"].schema);
    assert.deepEqual(body.required, ["email", "password"]);

    const ok = login.responses["200"].content["application/json"];
    const data = resolve(ok.schema.properties.data);
    assert.deepEqual(ok.schema.required, ["data"]);
    assert.deepEqual(data.required, [
      "accessToken",
      "tokenType",
      "expiresIn",
      "refreshToken",
      "refreshExpiresIn",
    ]);
    assert.equal(data.properties.tokenType.const, "Bearer");
    assert.equal(data.properties.expiresIn.const, 900);
    assert.equal(data.properties.refreshToken.type, "string");
    assert.equal(data.properties.refreshExpiresIn.type, "integer");

    const [example] = Object.values(ok.examples).map(({ value }) => value);
    assert.equal(example.data.tokenType, "Bearer");
    assert.equal(example.data.expiresIn, 900);
    assert.equal(typeof example.data.accessToken, "string");
    assert.match(example.data.refreshToken, /^[A-Za-z0-9_-]{64}$/);
    assert.equal(example.data.refreshExpiresIn, 604800);

    assert.deepEqual(login.responses["400"], {
      $ref: "#/components/responses/ValidationError",
    });
    assert.deepEqual(exampleValues(login.responses["401"]), [
      { error: { code: "INVALID_CREDENTIALS", message: "Invalid credentials" } },
    ]);

    // Issue #7: límite de intentos de login.
    const tooMany = resolve(login.responses["429"]);
    assert.deepEqual(tooMany.content["application/json"].schema, {
      $ref: "#/components/schemas/Error",
    });
    assert.deepEqual(exampleValues(login.responses["429"]), [
      {
        error: {
          code: "TOO_MANY_REQUESTS",
          message: "Too many login attempts, please try again later",
        },
      },
    ]);
  });

  it("documents POST /api/auth/refresh and POST /api/auth/logout (issue #8)", () => {
    const refresh = spec.paths["/api/auth/refresh"]?.post;
    const logout = spec.paths["/api/auth/logout"]?.post;
    assert.ok(refresh, "POST /api/auth/refresh is missing");
    assert.ok(logout, "POST /api/auth/logout is missing");

    for (const op of [refresh, logout]) {
      assert.deepEqual(op.tags, ["Auth"]);
      assert.deepEqual(op.security, []);
      const body = resolve(op.requestBody.content["application/json"].schema);
      assert.deepEqual(body.required, ["refreshToken"]);
      assert.deepEqual(op.responses["400"], {
        $ref: "#/components/responses/ValidationError",
      });
    }

    // El refresh devuelve el mismo par que el login (schema AccessToken).
    const ok = refresh.responses["200"].content["application/json"];
    assert.deepEqual(ok.schema.properties.data, {
      $ref: "#/components/schemas/AccessToken",
    });
    const [example] = Object.values(ok.examples).map(({ value }) => value);
    assert.equal(example.data.tokenType, "Bearer");
    assert.equal(example.data.expiresIn, 900);
    assert.match(example.data.refreshToken, /^[A-Za-z0-9_-]{64}$/);
    assert.equal(example.data.refreshExpiresIn, 604800);

    assert.deepEqual(refresh.responses["401"], {
      $ref: "#/components/responses/InvalidRefreshToken",
    });
    assert.deepEqual(exampleValues(refresh.responses["401"]), [
      {
        error: {
          code: "INVALID_REFRESH_TOKEN",
          message: "Invalid or expired refresh token",
        },
      },
    ]);

    // El logout no tiene cuerpo de respuesta.
    assert.ok(logout.responses["204"]);
    assert.equal(logout.responses["204"].content, undefined);
  });

  it("documents GET /api/auth/me under the Auth tag", () => {
    const me = spec.paths["/api/auth/me"]?.get;
    assert.ok(me, "GET /api/auth/me is missing");
    assert.deepEqual(me.tags, ["Auth"]);

    const ok = me.responses["200"].content["application/json"];
    const user = resolve(ok.schema.properties.data);
    assert.deepEqual(user.required, ["id", "name", "email", "role"]);
    assert.equal(user.properties.password, undefined);

    // El 401 compartido cubre token ausente/inválido; el caso propio de /me
    // (usuario borrado o inactivo) se explica en la descripción.
    assert.match(me.description, /Authenticated user no longer active/);
  });

  it("documents PATCH /api/users/{id}/role", () => {
    const assign = spec.paths["/api/users/{id}/role"]?.patch;
    assert.ok(assign, "PATCH /api/users/{id}/role is missing");

    const body = resolve(assign.requestBody.content["application/json"].schema);
    assert.deepEqual(body.required, ["role"]);
    assert.deepEqual(body.properties.role.enum, ["ADMIN", "DOCTOR", "RECEPTIONIST"]);
    assert.ok(assign.responses["200"]);
    assert.ok(assign.responses["400"]);
    assert.ok(assign.responses["404"]);
  });

  it("never mentions the x-user-role header", () => {
    assert.doesNotMatch(specText, /x-user-role/i);
  });
});
