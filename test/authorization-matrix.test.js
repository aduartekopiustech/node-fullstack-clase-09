import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  asAdmin,
  asRole,
  badTokens,
  closeDatabase,
  createAppointment,
  createDoctor,
  createNurse,
  createPatient,
  createSpecialty,
  createUser,
  prepareDatabase,
  request,
  resetTables,
  tokenFor,
} from "./setup.js";

// Cuerpos exactos de authenticate/authorize (issue #3).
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

const ROLES = ["ADMIN", "DOCTOR", "RECEPTIONIST"];
const ALL = ROLES;
const ADMIN_RECEPTION = ["ADMIN", "RECEPTIONIST"];
const ADMIN_ONLY = ["ADMIN"];

before(prepareDatabase);
beforeEach(resetTables);
after(closeDatabase);

let seq = 0;
const unique = () => ++seq;

// Datos mínimos de cada recurso, creados como ADMIN antes de cada caso.
const fixtures = {
  specialties: async () => ({ id: (await createSpecialty()).id }),
  patients: async () => ({ id: (await createPatient()).id }),
  doctors: async () => {
    const specialty = await createSpecialty();
    const doctor = await createDoctor(specialty.id);
    return { id: doctor.id, specialtyId: specialty.id };
  },
  nurses: async () => ({ id: (await createNurse()).id }),
  appointments: async () => {
    const specialty = await createSpecialty();
    const doctor = await createDoctor(specialty.id);
    const patient = await createPatient();
    const appointment = await createAppointment({
      patientId: patient.id,
      doctorId: doctor.id,
      scheduledAt: "2026-11-20T14:30:00.000Z",
    });
    return { id: appointment.id, patientId: patient.id, doctorId: doctor.id };
  },
  users: async () => ({ id: (await createUser({ role: "RECEPTIONIST" })).id }),
};

// Rutas de lectura: GET /, /search y /:id.
const reads = (resource, allowed, searchQuery) => [
  { resource, method: "get", label: `/api/${resource}`, url: () => `/api/${resource}`, allowed, success: 200 },
  ...(searchQuery
    ? [
        {
          resource,
          method: "get",
          label: `/api/${resource}/search`,
          url: (ctx) => `/api/${resource}/search?${searchQuery(ctx)}`,
          allowed,
          success: 200,
        },
      ]
    : []),
  { resource, method: "get", label: `/api/${resource}/:id`, url: (ctx) => `/api/${resource}/${ctx.id}`, allowed, success: 200 },
];

// Rutas de escritura: POST /, PATCH /:id y DELETE /:id.
const writes = (resource, { create, update, writeRoles, deleteRoles }) => [
  { resource, method: "post", label: `/api/${resource}`, url: () => `/api/${resource}`, body: create, allowed: writeRoles, success: 201 },
  { resource, method: "patch", label: `/api/${resource}/:id`, url: (ctx) => `/api/${resource}/${ctx.id}`, body: update, allowed: writeRoles, success: 200 },
  { resource, method: "delete", label: `/api/${resource}/:id`, url: (ctx) => `/api/${resource}/${ctx.id}`, allowed: deleteRoles, success: 204 },
];

// Matriz de permisos aprobada en el issue #5.
const MATRIX = [
  // specialties no tiene /search ni escrituras.
  ...reads("specialties", ALL),

  ...reads("patients", ALL, () => "keywords=Lucia"),
  ...writes("patients", {
    create: () => ({
      firstName: "Maria",
      lastName: "Perez",
      documentNumber: String(40000000 + unique()),
      birthDate: "1990-08-21",
    }),
    update: () => ({ firstName: "Maria Elena" }),
    writeRoles: ADMIN_RECEPTION,
    deleteRoles: ADMIN_ONLY,
  }),

  ...reads("doctors", ALL, () => "keywords=House"),
  ...writes("doctors", {
    create: (ctx) => ({
      firstName: "Rene",
      lastName: "Favaloro",
      licenseNumber: `MN-${50000 + unique()}`,
      specialtyId: ctx.specialtyId,
    }),
    update: () => ({ lastName: "House Jr" }),
    writeRoles: ADMIN_ONLY,
    deleteRoles: ADMIN_ONLY,
  }),

  ...reads("nurses", ALL, () => "keywords=Barton"),
  ...writes("nurses", {
    create: () => ({
      firstName: "Florence",
      lastName: "Nightingale",
      licenseNumber: `EN-${50000 + unique()}`,
    }),
    update: () => ({ firstName: "Clara Maria" }),
    writeRoles: ADMIN_ONLY,
    deleteRoles: ADMIN_ONLY,
  }),

  ...reads("appointments", ALL, (ctx) => `doctorId=${ctx.doctorId}`),
  ...writes("appointments", {
    create: (ctx) => ({
      patientId: ctx.patientId,
      doctorId: ctx.doctorId,
      scheduledAt: "2026-12-01T10:00:00.000Z",
      durationMinutes: 30,
      reason: "Control",
    }),
    // Cancelar es un PATCH (no hay DELETE lógico).
    update: () => ({ status: "CANCELLED" }),
    writeRoles: ADMIN_RECEPTION,
    deleteRoles: ADMIN_ONLY,
  }),

  ...reads("users", ADMIN_ONLY, () => "keywords=Ada"),
  ...writes("users", {
    create: () => ({
      name: "Grace Hopper",
      email: `grace${unique()}@example.com`,
      password: "Password123!",
      role: "ADMIN",
    }),
    update: () => ({ name: "Grace Updated" }),
    writeRoles: ADMIN_ONLY,
    deleteRoles: ADMIN_ONLY,
  }),
  {
    resource: "users",
    method: "patch",
    label: "/api/users/:id/role",
    url: (ctx) => `/api/users/${ctx.id}/role`,
    body: () => ({ role: "ADMIN" }),
    allowed: ADMIN_ONLY,
    success: 200,
  },
];

// Foto del recurso (como ADMIN) para comprobar que un rechazo no cambió nada.
const snapshot = async (resource) => {
  const res = await asAdmin.get(`/api/${resource}`);
  assert.equal(res.status, 200);
  return res.body.data;
};

const send = (client, route, ctx) => {
  const req = client[route.method](route.url(ctx));
  return route.body ? req.send(route.body(ctx)) : req;
};

// Cliente sin Authorization con la misma interfaz que asRole(...).
const anonymous = {
  get: (url) => request.get(url),
  post: (url) => request.post(url),
  patch: (url) => request.patch(url),
  delete: (url) => request.delete(url),
};

const assertRejected = async (route, client, status, body) => {
  const ctx = await fixtures[route.resource]();
  const beforeData = await snapshot(route.resource);

  const res = await send(client, route, ctx);

  assert.equal(res.status, status);
  assert.deepEqual(res.body, body);
  // El rechazo no llega al controller: los datos quedan iguales.
  assert.deepEqual(await snapshot(route.resource), beforeData);
};

for (const route of MATRIX) {
  const name = `${route.method.toUpperCase()} ${route.label}`;

  describe(`${name} (issue #5)`, () => {
    it("returns 401 UNAUTHENTICATED without a token and changes nothing", async () => {
      await assertRejected(route, anonymous, 401, UNAUTHENTICATED_BODY);
    });

    for (const role of ROLES.filter((r) => !route.allowed.includes(r))) {
      it(`returns 403 FORBIDDEN for ${role} and changes nothing`, async () => {
        await assertRejected(route, asRole(role), 403, FORBIDDEN_BODY);
      });
    }

    for (const role of route.allowed) {
      it(`lets ${role} reach the handler with ${route.success}`, async () => {
        const ctx = await fixtures[route.resource]();

        const res = await send(asRole(role), route, ctx);

        assert.equal(res.status, route.success, JSON.stringify(res.body));
      });
    }
  });
}

describe("401/403 take precedence over validation (issue #5)", () => {
  it("GET /api/patients/abc without a token returns 401, not 400 INVALID_ID", async () => {
    const res = await request.get("/api/patients/abc");

    assert.equal(res.status, 401);
    assert.deepEqual(res.body, UNAUTHENTICATED_BODY);
  });

  it("GET /api/appointments/search?doctorId=abc without a token returns 401, not 400", async () => {
    const res = await request.get("/api/appointments/search?doctorId=abc");

    assert.equal(res.status, 401);
    assert.deepEqual(res.body, UNAUTHENTICATED_BODY);
  });

  it("POST /api/patients with an invalid body as DOCTOR returns 403, not 400", async () => {
    const res = await asRole("DOCTOR").post("/api/patients").send({});

    assert.equal(res.status, 403);
    assert.deepEqual(res.body, FORBIDDEN_BODY);
  });

  it("DELETE /api/patients/999999 as RECEPTIONIST returns 403, not 404", async () => {
    const res = await asRole("RECEPTIONIST").delete("/api/patients/999999");

    assert.equal(res.status, 403);
    assert.deepEqual(res.body, FORBIDDEN_BODY);
  });

  it("GET /api/users/abc as DOCTOR returns 403, not 400 INVALID_ID", async () => {
    const res = await asRole("DOCTOR").get("/api/users/abc");

    assert.equal(res.status, 403);
    assert.deepEqual(res.body, FORBIDDEN_BODY);
  });

  it("GET /api/patients with an expired token returns 401 INVALID_TOKEN", async () => {
    const token = badTokens.expired({ sub: "1", role: "ADMIN" });

    const res = await request
      .get("/api/patients")
      .set("Authorization", `Bearer ${token}`);

    assert.equal(res.status, 401);
    assert.deepEqual(res.body, INVALID_TOKEN_BODY);
  });
});

describe("x-user-role header grants nothing on resources (issue #5)", () => {
  it("GET /api/patients with x-user-role: ADMIN and no token returns 401", async () => {
    const res = await request.get("/api/patients").set("x-user-role", "ADMIN");

    assert.equal(res.status, 401);
    assert.deepEqual(res.body, UNAUTHENTICATED_BODY);
  });

  it("POST /api/doctors with x-user-role: ADMIN and no token returns 401 and creates nothing", async () => {
    const specialty = await createSpecialty();

    const res = await request
      .post("/api/doctors")
      .set("x-user-role", "ADMIN")
      .send({
        firstName: "Rene",
        lastName: "Favaloro",
        licenseNumber: "MN-99100",
        specialtyId: specialty.id,
      });

    assert.equal(res.status, 401);
    assert.deepEqual(res.body, UNAUTHENTICATED_BODY);
    assert.deepEqual(await snapshot("doctors"), []);
  });

  it("DELETE /api/patients/:id with a DOCTOR token and x-user-role: ADMIN returns 403 and keeps the patient", async () => {
    const patient = await createPatient();

    const res = await asRole("DOCTOR")
      .delete(`/api/patients/${patient.id}`)
      .set("x-user-role", "ADMIN");

    assert.equal(res.status, 403);
    assert.deepEqual(res.body, FORBIDDEN_BODY);
    const check = await asAdmin.get(`/api/patients/${patient.id}`);
    assert.equal(check.status, 200);
  });

  it("GET /api/users with a RECEPTIONIST token and x-user-role: ADMIN returns 403", async () => {
    const res = await asRole("RECEPTIONIST")
      .get("/api/users")
      .set("x-user-role", "ADMIN");

    assert.equal(res.status, 403);
    assert.deepEqual(res.body, FORBIDDEN_BODY);
  });
});

describe("POST /api/users is no longer open (closes #1 R1-001)", () => {
  it("rejects an anonymous request that tries to create an ADMIN with 401 and creates nothing", async () => {
    const res = await request.post("/api/users").send({
      name: "Mallory",
      email: "mallory@example.com",
      password: "Password123!",
      role: "ADMIN",
    });

    assert.equal(res.status, 401);
    assert.deepEqual(res.body, UNAUTHENTICATED_BODY);
    assert.deepEqual(await snapshot("users"), []);
  });
});

describe("Public endpoints still respond without a token (issue #5)", () => {
  it("GET /api/health returns 200", async () => {
    const res = await request.get("/api/health");

    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      status: "ok",
      version: process.env.APP_VERSION ?? "dev",
    });
  });

  it("POST /api/auth/login returns 200 with valid credentials", async () => {
    await createUser({ email: "doc@example.com", role: "DOCTOR" });

    const res = await request
      .post("/api/auth/login")
      .send({ email: "doc@example.com", password: "Password123!" });

    assert.equal(res.status, 200);
    assert.equal(res.body.data.tokenType, "Bearer");
    assert.equal(typeof res.body.data.accessToken, "string");
  });

  it("POST /api/auth/login returns 401 INVALID_CREDENTIALS with a wrong password", async () => {
    await createUser({ email: "doc@example.com", role: "DOCTOR" });

    const res = await request
      .post("/api/auth/login")
      .send({ email: "doc@example.com", password: "Wrong123!" });

    assert.equal(res.status, 401);
    assert.deepEqual(res.body, {
      error: { code: "INVALID_CREDENTIALS", message: "Invalid credentials" },
    });
  });

  it("GET /docs redirects to /docs/ and /docs/ returns 200", async () => {
    const redirect = await request.get("/docs").redirects(0);
    assert.equal(redirect.status, 301);
    assert.equal(redirect.headers.location, "/docs/");

    const page = await request.get("/docs/");
    assert.equal(page.status, 200);
  });

  it("GET /openapi.yaml returns 200", async () => {
    const res = await request.get("/openapi.yaml");

    assert.equal(res.status, 200);
  });

  for (const role of ROLES) {
    it(`GET /api/auth/me stays open to any authenticated role (${role})`, async () => {
      const token = await tokenFor(role);

      const res = await request
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${token}`);

      assert.equal(res.status, 200);
      assert.equal(res.body.data.role, role);
    });
  }
});

describe("Tokens issued by login follow the same matrix (issue #5)", () => {
  const loginAs = async (role) => {
    const email = `${role.toLowerCase()}@example.com`;
    await createUser({ email, role });
    const res = await request
      .post("/api/auth/login")
      .send({ email, password: "Password123!" });
    assert.equal(res.status, 200);
    return res.body.data.accessToken;
  };

  const newPatient = {
    firstName: "Maria",
    lastName: "Perez",
    documentNumber: "31234567",
    birthDate: "1990-08-21",
  };

  it("RECEPTIONIST creates a patient (201) and DOCTOR gets 403", async () => {
    const receptionist = await loginAs("RECEPTIONIST");
    const doctor = await loginAs("DOCTOR");

    const forbidden = await request
      .post("/api/patients")
      .set("Authorization", `Bearer ${doctor}`)
      .send(newPatient);
    assert.equal(forbidden.status, 403);
    assert.deepEqual(forbidden.body, FORBIDDEN_BODY);
    assert.deepEqual(await snapshot("patients"), []);

    const created = await request
      .post("/api/patients")
      .set("Authorization", `Bearer ${receptionist}`)
      .send(newPatient);
    assert.equal(created.status, 201);
    assert.equal(created.body.data.documentNumber, "31234567");
  });
});
