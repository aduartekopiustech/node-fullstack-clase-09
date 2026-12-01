// Tipos ENUM nativos de PostgreSQL. Los modelos los referencian como strings
// (type: "user_role") para evitar que Sequelize genere nombres propios como
// enum_appointments_status.
export const NATIVE_ENUMS = {
  user_role: ["ADMIN", "DOCTOR", "RECEPTIONIST"],
  appointment_status: ["SCHEDULED", "CANCELLED", "COMPLETED", "NO_SHOW"],
};

async function readEnumLabels(sequelize, typeName) {
  const [rows] = await sequelize.query(
    `SELECT e.enumlabel AS label
     FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
     WHERE t.typname = :typeName
     ORDER BY e.enumsortorder`,
    { replacements: { typeName } },
  );
  return rows.map((row) => row.label);
}

/**
 * Crea los tipos ENUM nativos si todavía no existen.
 *
 * Si un tipo ya existe con otros valores (por ejemplo user_role con los
 * viejos ROLE_USER / ROLE_ADMIN), falla con un mensaje claro en vez de dejar
 * la base a medias: `sync --force` borra tablas, pero NO borra tipos.
 *
 * reset: true borra y recrea los tipos (DROP TYPE ... CASCADE). Solo se usa
 * junto con `sync({ force: true })`, que de todos modos borra todas las tablas.
 */
export async function ensureNativeEnums(sequelize, { reset = false } = {}) {
  for (const [typeName, values] of Object.entries(NATIVE_ENUMS)) {
    if (reset) {
      await sequelize.query(`DROP TYPE IF EXISTS ${typeName} CASCADE`);
    }

    const current = await readEnumLabels(sequelize, typeName);

    if (current.length === 0) {
      const labels = values.map((value) => `'${value}'`).join(", ");
      await sequelize.query(`CREATE TYPE ${typeName} AS ENUM (${labels})`);
      continue;
    }

    if (current.join(",") !== values.join(",")) {
      throw new Error(
        `Native enum "${typeName}" has values [${current.join(", ")}] ` +
          `but the models expect [${values.join(", ")}]. ` +
          `Run "npm run db:reset" (drops all data) to recreate it.`,
      );
    }
  }
}
