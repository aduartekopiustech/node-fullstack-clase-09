// Crea el primer usuario ADMIN de un entorno a partir de variables de
// entorno, sin credenciales escritas en el repositorio (issue #23).
//
// Uso: ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run db:bootstrap-admin
//      (opcional: ADMIN_NAME, por defecto "Administrator")
//
// - Valida ANTES de conectarse: con una variable faltante o inválida termina
//   con código 1 y no toca la base.
// - Idempotente: si ya existe un usuario con ese email no lo modifica (ni rol,
//   ni contraseña, ni estado) y termina con éxito.
// - Guarda solo el hash bcrypt (src/utils/password.js) y nunca imprime la
//   contraseña ni el hash.
//
// En producción se ejecuta UNA vez (ver docs/despliegue-railway.md §4.6) y
// después se borra ADMIN_PASSWORD de las variables del servicio.

import { sequelize, User } from "../src/models/index.js";
import { bootstrapAdminDto } from "../src/dtos/user.dto.js";
import { hashPassword } from "../src/utils/password.js";

const DEFAULT_NAME = "Administrator";

// Nombre de la variable de entorno de cada campo del DTO: así el error dice
// exactamente qué corregir.
const ENV_BY_FIELD = {
  name: "ADMIN_NAME",
  email: "ADMIN_EMAIL",
  password: "ADMIN_PASSWORD",
};

// Errores esperables de configuración: se imprimen tal cual, sin stack.
class BootstrapError extends Error {}

const env = (name) => (process.env[name] ?? "").trim();

/**
 * Arma y valida la entrada del script con las mismas reglas que
 * POST /api/users (bootstrapAdminDto reusa los campos de user.dto.js).
 */
function readAdminFromEnv() {
  const missing = ["ADMIN_EMAIL", "ADMIN_PASSWORD"].filter(
    (name) => env(name) === "",
  );

  if (missing.length > 0) {
    throw new BootstrapError(
      missing
        .map((name) => `Missing required environment variable: ${name}`)
        .join("\n"),
    );
  }

  try {
    return bootstrapAdminDto.validateSync(
      {
        name: env("ADMIN_NAME") || DEFAULT_NAME,
        email: env("ADMIN_EMAIL"),
        password: env("ADMIN_PASSWORD"),
      },
      { abortEarly: false },
    );
  } catch (error) {
    // Cada issue del DTO se traduce a un renglón con la variable que lo causa.
    const issues = error.inner?.length
      ? error.inner.map(
          (issue) =>
            `Invalid ${ENV_BY_FIELD[issue.path] ?? issue.path}: ${issue.message}`,
        )
      : error.errors;

    throw new BootstrapError(issues.join("\n"));
  }
}

// Solo se cierra la conexión si se abrió: en el camino de validación la base
// ni se toca.
let connected = false;

try {
  const admin = readAdminFromEnv();

  await sequelize.authenticate();
  connected = true;

  // findOrCreate por email (igual que scripts/seed.js): si el usuario ya
  // existe se devuelve sin modificarlo; la contraseña ni se reescribe.
  const [user, created] = await User.findOrCreate({
    where: { email: admin.email },
    defaults: {
      name: admin.name,
      email: admin.email,
      role: "ADMIN",
      isActive: true,
      password: await hashPassword(admin.password),
    },
  });

  console.log(
    created
      ? `Admin user ${user.email} created`
      : `Admin user ${user.email} already exists: nothing to do`,
  );
} catch (error) {
  console.error(
    error instanceof BootstrapError
      ? error.message
      : `Unable to bootstrap admin: ${error.message}`,
  );
  process.exitCode = 1;
} finally {
  if (connected) {
    await sequelize.close();
  }
}
