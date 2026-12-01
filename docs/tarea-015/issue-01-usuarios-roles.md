# Issue #1 — Usuarios: roles ADMIN/DOCTOR/RECEPTIONIST, estado activo y seed de usuarios

> Tarea 015 — Autenticación y autorización en Hospital API. Issue: [#1](https://github.com/aduartekopiustech/node-fullstack-clase-09/issues/1) · Rama: `feat/1-user-roles`.

---

## Qué se hizo

- **Nuevos roles de negocio.** El tipo ENUM nativo `user_role` pasa de `ROLE_USER` / `ROLE_ADMIN` a `ADMIN`, `DOCTOR` y `RECEPTIONIST`. Los valores viven en un único lugar (`NATIVE_ENUMS` en `src/config/native-enums.js`) y los reusan el modelo (`validate.isIn`) y los DTOs (`oneOf`). Un rol fuera de la lista devuelve `400 VALIDATION_ERROR`.
- **`role` obligatorio al crear.** `POST /api/users` exige `role`; el modelo ya no tiene `defaultValue`.
- **Estado activo.** El modelo `User` suma `isActive` (columna `is_active`, `BOOLEAN NOT NULL DEFAULT true`). Todavía no se usa para autenticar; queda listo para el login de los próximos issues.
- **Cambio de rol con el rol nuevo.** `PATCH /api/users/:id/role` exige el header `x-user-role: ADMIN` (sigue siendo el stub didáctico de `requireRole` hasta que el issue #3 lo reemplace por JWT).
- **Usuarios de prueba.** `scripts/seed.js` siembra, además de las 5 especialidades, un usuario por rol con la contraseña hasheada con bcrypt (costo `12`). Usa `findOrCreate` por email, así que es idempotente: si el usuario ya existe no se toca.
- **Hash centralizado.** `src/utils/password.js` expone `hashPassword()`, que usan el controller de usuarios y el seed.

### Por qué hizo falta recrear los ENUM

Antes, `ensureNativeEnums` solo creaba `user_role` **si no existía**, y `sync({ force: true })` borra tablas pero **no borra tipos**. Una base de desarrollo existente se quedaba con `ROLE_USER` / `ROLE_ADMIN` aunque se corriera `npm run db:reset`. Ahora:

- `npm run db:sync` compara los valores del tipo con los que esperan los modelos y, si no coinciden, **falla rápido** con un mensaje que indica correr `npm run db:reset`, en vez de dejar la base a medias.
- `npm run db:reset` (`sync.js --force`) llama a `ensureNativeEnums(sequelize, { reset: true })`, que hace `DROP TYPE ... CASCADE` y recrea los tipos antes de recrear las tablas.

## Archivos modificados

- `src/config/native-enums.js`: mapa `NATIVE_ENUMS`, validación de valores existentes y opción `reset`.
- `src/models/user.model.js`: nuevos roles sin default y atributo `isActive`.
- `src/dtos/user.dto.js`: `role` obligatorio en `createUserDto` con los nuevos valores (también en `assignRoleDto`).
- `src/routes/user.routes.js`: `requireRole("ADMIN")` en `PATCH /api/users/:id/role`.
- `src/controllers/user.controller.js`: usa `hashPassword()`.
- `src/utils/password.js` (nuevo): `hashPassword()` con bcrypt costo `12`.
- `scripts/sync.js`: pasa `{ reset: force }` a `ensureNativeEnums`.
- `scripts/seed.js`: siembra los 3 usuarios de prueba.
- `docs/openapi.yaml`: enum y ejemplos de `role`; `UserInput` requiere `role`.
- `docs/guia-ejecucion.md`: `db:reset` / `db:seed`, tabla de usuarios de prueba y fallo rápido en bases viejas.
- `docs/postman/Hospital-API.postman_collection.json`: las altas de usuario envían `role`.
- `test/setup.js`, `test/health-users.test.js`: `role` en las altas y `reset: true` al preparar la base.
- `test/users-roles.test.js`, `test/seed.test.js`, `test/native-enums.test.js` (nuevos).

## Decisiones

- **`role` obligatorio y sin default.** El alta de usuarios pasa a ser una operación de `ADMIN`, que elige siempre el rol de forma explícita. Aceptar `role` en el body es un riesgo de **Mass Assignment** (cualquiera podría crearse `ADMIN`): por ahora `POST /api/users` es público, y el riesgo se mitiga en el issue #5, cuando el alta quede protegida para `ADMIN`.
- **Se mantiene la columna `password`** en lugar de renombrarla a `passwordHash`: ya guarda el hash bcrypt y renombrarla obligaría a una migración. Nunca se devuelve en respuestas (`toUserResponse` proyecta solo `id`, `name`, `email`, `role`).
- **`isActive` no se expone** en las respuestas ni en OpenAPI: el contrato de `/api/users` mantiene las mismas claves.
- **Los datos viejos no se migran.** Una base con `ROLE_USER` / `ROLE_ADMIN` se resetea con `npm run db:reset`.

## Cómo probarlo manualmente

Requisitos: contenedor `hospitaldb` arriba (`docker compose up -d --wait`) y `.env` configurado (ver [`docs/guia-ejecucion.md`](../guia-ejecucion.md)).

### 1. Resetear la base y levantar el servidor

> [!WARNING]
> `npm run db:reset` **borra todos los datos** de la base de desarrollo.

```bash
npm run db:reset
npm run dev
```

Al final del reset, el seed imprime:

```text
Specialties seeded: 5
User admin@hospital.local (ADMIN): created
User doctor@hospital.local (DOCTOR): created
User receptionist@hospital.local (RECEPTIONIST): created
```

### 2. Listar los usuarios de prueba (sin `password`)

```bash
curl -s http://localhost:3000/api/users
```

Respuesta `200`:

```json
{"data":[{"id":1,"name":"Admin Hospital","email":"admin@hospital.local","role":"ADMIN"},{"id":2,"name":"Doctor Hospital","email":"doctor@hospital.local","role":"DOCTOR"},{"id":3,"name":"Receptionist Hospital","email":"receptionist@hospital.local","role":"RECEPTIONIST"}]}
```

Ningún usuario expone `password` ni `isActive`.

| Email                         | Contraseña         | Rol            |
| ----------------------------- | ------------------ | -------------- |
| `admin@hospital.local`        | `Admin123!`        | `ADMIN`        |
| `doctor@hospital.local`       | `Doctor123!`       | `DOCTOR`       |
| `receptionist@hospital.local` | `Receptionist123!` | `RECEPTIONIST` |

> [!CAUTION]
> Credenciales solo para desarrollo y tests.

### 3. Crear un usuario con rol `DOCTOR` → `201`

```bash
curl -s -i -X POST http://localhost:3000/api/users \
  -H 'Content-Type: application/json' \
  -d '{"name":"Gregory House","email":"house@hospital.local","password":"Password123!","role":"DOCTOR"}'
```

Respuesta `201 Created` con `Location: /api/users/4`:

```json
{"data":{"id":4,"name":"Gregory House","email":"house@hospital.local","role":"DOCTOR"}}
```

### 4. Crear un usuario con un rol viejo (`ROLE_ADMIN`) → `400`

```bash
curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/users \
  -H 'Content-Type: application/json' \
  -d '{"name":"Old Admin","email":"old@hospital.local","password":"Password123!","role":"ROLE_ADMIN"}'
```

```text
{"error":{"code":"VALIDATION_ERROR","message":"Invalid request body","details":["Role must be ADMIN, DOCTOR or RECEPTIONIST"]}} 400
```

### 5. Crear un usuario sin `role` → `400`

```bash
curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/users \
  -H 'Content-Type: application/json' \
  -d '{"name":"No Role","email":"norole@hospital.local","password":"Password123!"}'
```

```text
{"error":{"code":"VALIDATION_ERROR","message":"Invalid request body","details":["role is a required field"]}} 400
```

En los pasos 4 y 5 no se crea ningún usuario: `GET /api/users` sigue devolviendo 4.

### 6. Cambiar el rol con `x-user-role: ADMIN` → `200`

```bash
curl -s -w ' %{http_code}\n' -X PATCH http://localhost:3000/api/users/4/role \
  -H 'Content-Type: application/json' \
  -H 'x-user-role: ADMIN' \
  -d '{"role":"RECEPTIONIST"}'
```

```text
{"data":{"id":4,"name":"Gregory House","email":"house@hospital.local","role":"RECEPTIONIST"}} 200
```

### 7. Cambiar el rol con `x-user-role: DOCTOR` → `403`

```bash
curl -s -w ' %{http_code}\n' -X PATCH http://localhost:3000/api/users/4/role \
  -H 'Content-Type: application/json' \
  -H 'x-user-role: DOCTOR' \
  -d '{"role":"ADMIN"}'
```

```text
{"error":{"code":"FORBIDDEN","message":"Insufficient permissions"}} 403
```

El rol del usuario `4` no cambia.

### 8. Verificar en PostgreSQL: hash bcrypt e `is_active`

```bash
docker exec hospitaldb psql -U postgres -d hospitaldb -c "SELECT email, role, is_active, left(password, 7) FROM users;"
```

```text
            email            |     role     | is_active |  left
-----------------------------+--------------+-----------+---------
 admin@hospital.local        | ADMIN        | t         | $2b$12$
 doctor@hospital.local       | DOCTOR       | t         | $2b$12$
 receptionist@hospital.local | RECEPTIONIST | t         | $2b$12$
 house@hospital.local        | RECEPTIONIST | t         | $2b$12$
```

Todas las contraseñas empiezan con `$2b$12$` (bcrypt, costo `12`): nunca se guardan en texto plano. `is_active` vale `true` por defecto.

### 9. Escenario de fallo rápido (base creada antes de este issue)

Si la base de desarrollo se creó con los roles viejos, el tipo `user_role` conserva `ROLE_USER` / `ROLE_ADMIN`. Al correr:

```bash
npm run db:sync
```

el script termina con código `1` sin tocar el esquema:

```text
No se pudo sincronizar el esquema: Native enum "user_role" has values [ROLE_USER, ROLE_ADMIN] but the models expect [ADMIN, DOCTOR, RECEPTIONIST]. Run "npm run db:reset" (drops all data) to recreate it.
```

La solución es `npm run db:reset` (**borra todos los datos**), que recrea el tipo con los valores nuevos y siembra los usuarios de prueba. Puedes comprobar los valores actuales del tipo con:

```bash
docker exec hospitaldb psql -U postgres -d hospitaldb -c "SELECT unnest(enum_range(NULL::user_role));"
```

## Tests automatizados

```bash
npm test
```

Corre contra la base aislada `hospital_test` (nunca contra `hospitaldb`). Resultado esperado: `81` tests, `0` fallos.

- `test/users-roles.test.js`: alta con `ADMIN`, `DOCTOR` y `RECEPTIONIST` (`201`); rechazo `400 VALIDATION_ERROR` de `ROLE_ADMIN`, `ROLE_USER`, `admin`, `""` y de `role` ausente, sin crear filas; `PATCH /api/users/:id/role` con `200`, `400` ante un rol viejo y `403 FORBIDDEN` sin rol `ADMIN`; `is_active = true` por defecto y no expuesto.
- `test/seed.test.js`: el seed crea un usuario por rol con hash bcrypt `$2[aby]$12$` válido para su contraseña, sin exponer `password`, e idempotencia (correrlo dos veces no duplica usuarios ni especialidades).
- `test/native-enums.test.js`: `user_role` se crea con los valores nuevos, falla rápido con la pista de `npm run db:reset` ante valores viejos (sin modificar el tipo), no hace nada si ya coincide y `reset: true` recrea un tipo viejo.
- `test/health-users.test.js`: regresión de `users` con los nuevos roles (`role` en las altas, `409 EMAIL_TAKEN`).
