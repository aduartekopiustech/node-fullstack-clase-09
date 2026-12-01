// Siembra el catálogo de especialidades y un usuario de prueba por rol,
// sin duplicar filas. El esquema debe existir: npm run db:sync
//
// OJO: las contraseñas de abajo son solo para desarrollo y tests. Se guardan
// hasheadas con bcrypt; nunca uses estas credenciales en producción.

import { sequelize, Specialty, User } from "../src/models/index.js";
import { hashPassword } from "../src/utils/password.js";

const SPECIALTIES = [
  { name: "Cardiología" },
  { name: "Pediatría" },
  { name: "Clínica médica" },
  { name: "Diagnóstico clínico" },
  { name: "Traumatología" },
];

const USERS = [
  {
    name: "Admin Hospital",
    email: "admin@hospital.local",
    password: "Admin123!",
    role: "ADMIN",
  },
  {
    name: "Doctor Hospital",
    email: "doctor@hospital.local",
    password: "Doctor123!",
    role: "DOCTOR",
  },
  {
    name: "Receptionist Hospital",
    email: "receptionist@hospital.local",
    password: "Receptionist123!",
    role: "RECEPTIONIST",
  },
];

try {
  await sequelize.authenticate();
  await Specialty.bulkCreate(SPECIALTIES, { ignoreDuplicates: true });
  console.log(`Specialties seeded: ${SPECIALTIES.length}`);

  // findOrCreate por email: si el usuario ya existe no se toca (ni su password).
  for (const { password, ...user } of USERS) {
    const [, created] = await User.findOrCreate({
      where: { email: user.email },
      defaults: { ...user, password: await hashPassword(password) },
    });
    console.log(`User ${user.email} (${user.role}): ${created ? "created" : "already exists"}`);
  }
} catch (error) {
  console.error("Unable to seed:", error.message);
  process.exitCode = 1;
} finally {
  await sequelize.close();
}
