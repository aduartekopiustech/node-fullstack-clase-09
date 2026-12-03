// Grupos de roles de la matriz de permisos (issue #5). Se listan a mano y no
// se derivan de NATIVE_ENUMS.user_role: si mañana se agrega un rol nuevo, no
// debe heredar permisos sin que alguien lo decida.
//
// | Recurso           | Lectura | POST / PATCH    | DELETE     |
// | ----------------- | ------- | --------------- | ---------- |
// | /api/specialties  | STAFF   | —               | —          |
// | /api/patients     | STAFF   | ADMIN_RECEPTION | ADMIN_ONLY |
// | /api/doctors      | STAFF   | ADMIN_ONLY      | ADMIN_ONLY |
// | /api/nurses       | STAFF   | ADMIN_ONLY      | ADMIN_ONLY |
// | /api/appointments | STAFF   | ADMIN_RECEPTION | ADMIN_ONLY |
// | /api/users        | ADMIN_ONLY (todas las rutas)               |

export const ROLES = Object.freeze({
  ADMIN: "ADMIN",
  DOCTOR: "DOCTOR",
  RECEPTIONIST: "RECEPTIONIST",
});

// Todo el personal autenticado: lectura de los recursos del hospital.
export const STAFF = Object.freeze([
  ROLES.ADMIN,
  ROLES.DOCTOR,
  ROLES.RECEPTIONIST,
]);

// Altas y modificaciones de pacientes y turnos (incluye cancelar un turno).
export const ADMIN_RECEPTION = Object.freeze([ROLES.ADMIN, ROLES.RECEPTIONIST]);

// Bajas, médicos, enfermeros y gestión de usuarios.
export const ADMIN_ONLY = Object.freeze([ROLES.ADMIN]);
