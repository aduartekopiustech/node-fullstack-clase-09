import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import jwt from "jsonwebtoken";
import { requiredJwtSecret } from "../src/config/env.js";
import { User } from "../src/models/index.js";
import {
  JWT_ALGORITHM,
  JWT_AUDIENCE,
  JWT_ISSUER,
  issueAccessToken,
} from "../src/utils/jwt.js";
import {
  asAdmin,
  badTokens,
  closeDatabase,
  createUser,
  prepareDatabase,
  request,
  resetTables,
} from "./setup.js";

// Cuerpos exactos del contrato del issue #4.
// Sin token: lo responde authenticate (mismo cuerpo que el issue #3).
const MISSING_TOKEN_BODY = {
  error: {
    code: "UNAUTHENTICATED",
    message: "Authentication token is required",
  },
};
// Token válido pero el usuario ya no existe o está inactivo (README §5).
const USER_GONE_BODY = {
  error: {
    code: "UNAUTHENTICATED",
    message: "Authenticated user no longer active",
  },
};
const INVALID_TOKEN_BODY = {
  error: { code: "INVALID_TOKEN", message: "Invalid or expired token" },
};

before(prepareDatabase);
beforeEach(resetTables);
after(closeDatabase);

const getMe = (headers = {}) => request.get("/api/auth/me").set(headers);

const bearer = (token) => ({ Authorization: `Bearer ${token}` });

// Token firmado correctamente (mismo secreto, alg, iss, aud) con el `sub` pedido.
const signedTokenWithSub = (sub, role = "ADMIN") =>
  jwt.sign({ sub, role }, requiredJwtSecret(), {
    algorithm: JWT_ALGORITHM,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: 900,
  });

describe("GET /api/auth/me with a valid token (issue #4)", () => {
  for (const role of ["ADMIN", "DOCTOR", "RECEPTIONIST"]) {
    it(`returns 200 with the public profile of a ${role} user and never the password`, async () => {
      const user = await createUser({ role, name: `Profile ${role}` });

      const res = await getMe(bearer(issueAccessToken(user)));

      assert.equal(res.status, 200);
      assert.deepEqual(res.body, {
        data: {
          id: user.id,
          name: `Profile ${role}`,
          email: user.email,
          role,
        },
      });
      assert.deepEqual(Object.keys(res.body.data), ["id", "name", "email", "role"]);
      assert.equal(res.text.includes("password"), false);
      assert.equal(res.text.includes("isActive"), false);
    });
  }

  it("returns the role stored in the database, not the one in the token", async () => {
    const user = await createUser({ role: "DOCTOR" });
    const token = issueAccessToken(user);
    await User.update({ role: "RECEPTIONIST" }, { where: { id: user.id } });

    const res = await getMe(bearer(token));

    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      data: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: "RECEPTIONIST",
      },
    });
  });
});

describe("GET /api/auth/me without a valid token (issue #4)", () => {
  it("returns 401 UNAUTHENTICATED without Authorization header", async () => {
    const res = await getMe();

    assert.equal(res.status, 401);
    assert.deepEqual(res.body, MISSING_TOKEN_BODY);
  });

  for (const kind of Object.keys(badTokens)) {
    it(`returns 401 INVALID_TOKEN for a ${kind} token`, async () => {
      const user = await createUser({ role: "DOCTOR" });
      const token = badTokens[kind]({ sub: String(user.id), role: "DOCTOR" });

      const res = await getMe(bearer(token));

      assert.equal(res.status, 401);
      assert.deepEqual(res.body, INVALID_TOKEN_BODY);
    });
  }
});

describe("GET /api/auth/me when the user is gone (issue #4)", () => {
  it("returns 401 UNAUTHENTICATED when the user was deleted after the token was issued", async () => {
    const user = await createUser({ role: "DOCTOR" });
    const token = issueAccessToken(user);
    const deleted = await asAdmin.delete(`/api/users/${user.id}`);
    assert.equal(deleted.status, 204);

    const res = await getMe(bearer(token));

    assert.equal(res.status, 401);
    assert.deepEqual(res.body, USER_GONE_BODY);
  });

  it("returns 401 UNAUTHENTICATED when the user was deactivated after the token was issued", async () => {
    const user = await createUser({ role: "DOCTOR" });
    const token = issueAccessToken(user);
    await User.update({ isActive: false }, { where: { id: user.id } });

    const res = await getMe(bearer(token));

    assert.equal(res.status, 401);
    assert.deepEqual(res.body, USER_GONE_BODY);
    const stored = await User.findByPk(user.id);
    assert.equal(stored.isActive, false);
  });

  for (const sub of ["999999", "abc", "0", "-1", "1.5", "", "99999999999"]) {
    it(`returns 401 UNAUTHENTICATED (not 500) for a validly signed token with sub ${JSON.stringify(sub)}`, async () => {
      await createUser({ role: "ADMIN" });

      const res = await getMe(bearer(signedTokenWithSub(sub)));

      assert.equal(res.status, 401);
      assert.deepEqual(res.body, USER_GONE_BODY);
    });
  }
});
