import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { ensureNativeEnums } from "../src/config/native-enums.js";
import { sequelize } from "../src/models/index.js";
import { assertTestDatabase, prepareDatabase } from "./setup.js";

const userRoleLabels = async () => {
  const [rows] = await sequelize.query(`
    SELECT e.enumlabel AS label
    FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
    WHERE t.typname = 'user_role'
    ORDER BY e.enumsortorder
  `);
  return rows.map((row) => row.label);
};

// Simula una base creada antes del issue #1, con los valores viejos.
const installLegacyUserRole = async () => {
  assertTestDatabase();
  await sequelize.query("DROP TYPE IF EXISTS user_role CASCADE");
  await sequelize.query("CREATE TYPE user_role AS ENUM ('ROLE_USER', 'ROLE_ADMIN')");
};

before(prepareDatabase);
after(async () => {
  // Deja el esquema sano para el resto de la suite.
  await prepareDatabase();
  await sequelize.close();
});

describe("ensureNativeEnums (issue #1)", () => {
  it("creates user_role with ADMIN, DOCTOR, RECEPTIONIST", async () => {
    assert.deepEqual(await userRoleLabels(), ["ADMIN", "DOCTOR", "RECEPTIONIST"]);
  });

  it("fails fast with a db:reset hint when an existing type has other values", async () => {
    await installLegacyUserRole();

    await assert.rejects(ensureNativeEnums(sequelize), (error) => {
      assert.match(error.message, /user_role/);
      assert.match(error.message, /ROLE_USER, ROLE_ADMIN/);
      assert.match(error.message, /ADMIN, DOCTOR, RECEPTIONIST/);
      assert.match(error.message, /npm run db:reset/);
      return true;
    });

    // No toca el tipo existente.
    assert.deepEqual(await userRoleLabels(), ["ROLE_USER", "ROLE_ADMIN"]);
  });

  it("is a no-op when the existing types already match", async () => {
    await prepareDatabase();

    await ensureNativeEnums(sequelize);

    assert.deepEqual(await userRoleLabels(), ["ADMIN", "DOCTOR", "RECEPTIONIST"]);
  });

  it("with reset: true recreates a legacy type with the expected values", async () => {
    await installLegacyUserRole();

    await ensureNativeEnums(sequelize, { reset: true });

    assert.deepEqual(await userRoleLabels(), ["ADMIN", "DOCTOR", "RECEPTIONIST"]);
  });
});
