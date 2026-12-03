# Issue #5 — Proteger los recursos de Hospital API por rol

> Tarea 015 — Autenticación y autorización en Hospital API. Issue: [#5](https://github.com/aduartekopiustech/node-fullstack-clase-09/issues/5) · Rama: `feat/5-protect-resources`.

---

## Qué se hizo

Hasta el issue #4 los middlewares `authenticate` y `authorize` existían, pero solo protegían `PATCH /api/users/:id/role`. Cualquiera, sin token, podía listar pacientes, crear médicos, borrar turnos o incluso **crearse un usuario `ADMIN`** con `POST /api/users`.

Eso es **BFLA** (_Broken Function Level Authorization_, **OWASP API5:2023**): la API no controla qué _funciones_ (operaciones) puede ejecutar cada usuario. No alcanza con saber _quién_ es (autenticación); hay que decidir _qué_ puede hacer según su rol (autorización), en el servidor y en cada operación.

En este issue:

- **Cada router privado exige token**: `router.use(authenticate)` en `specialties`, `patients`, `doctors`, `nurses`, `appointments` y `users`. Sin `Authorization: Bearer <token>` la respuesta es `401 UNAUTHENTICATED`.
- **Cada operación declara qué roles la pueden ejecutar** con `authorize(...roles)`, según la matriz aprobada en el issue. Un rol fuera de la matriz recibe `403 FORBIDDEN` y la operación no llega al controller (no se crea, modifica ni borra nada).
- **Grupos de roles en un solo lugar**: `src/config/roles.js` exporta `STAFF`, `ADMIN_RECEPTION` y `ADMIN_ONLY`, así cada ruta dice `authorize(...STAFF)` en lugar de repetir strings.
- **Los roles permitidos mantienen el comportamiento de siempre** (mismos status y cuerpos que antes del issue).
- **Siguen públicos** `GET /api/health`, `POST /api/auth/login`, `/docs` y `/openapi.yaml`. `GET /api/auth/me` sigue pidiendo solo un token válido (cualquier rol).

### Matriz de permisos

| Recurso                                  | Lectura (`GET /`, `/search`, `/:id`) | `POST` / `PATCH`                                   | `DELETE` |
| ---------------------------------------- | ------------------------------------ | -------------------------------------------------- | -------- |
| `/api/specialties`                       | ADMIN, DOCTOR, RECEPTIONIST          | —                                                  | —        |
| `/api/patients`                          | ADMIN, DOCTOR, RECEPTIONIST          | ADMIN, RECEPTIONIST                                | ADMIN    |
| `/api/doctors`                           | ADMIN, DOCTOR, RECEPTIONIST          | ADMIN                                              | ADMIN    |
| `/api/nurses`                            | ADMIN, DOCTOR, RECEPTIONIST          | ADMIN                                              | ADMIN    |
| `/api/appointments`                      | ADMIN, DOCTOR, RECEPTIONIST          | ADMIN, RECEPTIONIST (incluye cancelar con `PATCH`) | ADMIN    |
| `/api/users` (incluye `PATCH /:id/role`) | ADMIN                                | ADMIN                                              | ADMIN    |

`/api/specialties` no tiene `/search` ni operaciones de escritura: se protegen `GET /` y `GET /:id`.

| Situación                                         | Respuesta | Cuerpo                                                                                |
| ------------------------------------------------- | --------- | ------------------------------------------------------------------------------------- |
| Sin cabecera `Authorization` (o esquema distinto) | `401`     | `{"error":{"code":"UNAUTHENTICATED","message":"Authentication token is required"}}` |
| Token alterado, vencido, de otro secreto...       | `401`     | `{"error":{"code":"INVALID_TOKEN","message":"Invalid or expired token"}}`           |
| Token válido con un rol fuera de la matriz        | `403`     | `{"error":{"code":"FORBIDDEN","message":"Insufficient permissions"}}`               |
| Token válido con un rol permitido                 | igual que antes del issue (`200`, `201`, `204`, `400`, `404`, `409`...) | igual que antes del issue |

## Archivos modificados

- `src/config/roles.js` (nuevo): roles y grupos `STAFF`, `ADMIN_RECEPTION`, `ADMIN_ONLY`, con la matriz como comentario.
- `src/routes/specialty.routes.js`, `patient.routes.js`, `doctor.routes.js`, `nurse.routes.js`, `appointment.routes.js`: `router.use(authenticate)` y `authorize(...)` en cada operación, antes de `validateId` / `validateBody` / `validateQuery`.
- `src/routes/user.routes.js`: `userRouter.use(authenticate, authorize(...ADMIN_ONLY))` para todas las rutas; `PATCH /:id/role` ya no repite los middlewares.
- `test/setup.js`: helpers `staffToken(role)`, `asRole(role)` y `asAdmin`; los helpers `createPatient`, `createUser`, `createDoctor`, `createNurse` y `createAppointment` crean los datos como `ADMIN`.
- `test/authorization-matrix.test.js` (nuevo): la matriz completa recorrida como tabla, más precedencia sobre la validación, `x-user-role`, endpoints públicos y tokens emitidos por el login.
- `test/*.test.js` de cada recurso, `test/seed.test.js`, `test/auth-middleware.test.js`, `test/auth-me.test.js`: las peticiones a recursos protegidos pasan por `asAdmin` (mismas aserciones que antes).
- `docs/postman/Hospital-API.postman_collection.json`: autenticación `Bearer {{accessToken}}` a nivel de colección; la carpeta `Auth` pasa a ser la primera (el login guarda el token antes que cualquier otra solicitud) y `Health check` y `Login as admin` quedan con `noauth`.
- `docs/guia-ejecucion.md`: cómo obtener y enviar el token, matriz de roles y cantidad de tests.
- `CLAUDE.md`: resumen de la matriz.

`docs/openapi.yaml` no cambió: documentar el esquema `bearerAuth` y los `401`/`403` es el issue #6.

## Decisiones

- **`authenticate` y `authorize` van antes de validar.** En cada ruta el orden es `authenticate → authorize → validateId/validateBody/validateQuery → controller`. Así, un pedido sin token o con un rol no permitido recibe `401`/`403` aunque el id o el cuerpo sean inválidos: `GET /api/patients/abc` sin token da `401`, no `400 INVALID_ID`, y `DELETE /api/patients/999999` como `RECEPTIONIST` da `403`, no `404`. Si validáramos primero, un usuario sin permisos podría usar los mensajes de validación para averiguar qué ids existen o qué campos espera la API.
- **`authenticate` con `router.use`, `authorize` por operación.** La identidad se exige para todo el router; los permisos cambian según la operación, por eso se declaran en cada ruta y se leen junto a ella. En `users` todas las rutas tienen el mismo permiso (`ADMIN`), así que `authorize` va una sola vez a nivel de router.
- **Grupos de roles como constantes.** `STAFF`, `ADMIN_RECEPTION` y `ADMIN_ONLY` evitan repetir strings (un typo como `"RECEPCIONIST"` dejaría a alguien sin acceso sin ningún error) y la matriz queda en un solo archivo. Se escriben a mano en lugar de derivarse de `NATIVE_ENUMS.user_role`: un rol nuevo no debe heredar permisos sin que alguien lo decida.
- **`/api/users` solo para `ADMIN`.** Además de cumplir la matriz, cierra el riesgo **R1-001** que quedó anotado en el issue #1: `POST /api/users` acepta `role` en el cuerpo y estaba abierto, así que cualquiera podía crearse una cuenta `ADMIN` (_mass assignment_ + BFLA). Ahora sin token responde `401` y con un rol que no es `ADMIN`, `403`.
- **El cuerpo del `403` no cambió** (`Insufficient permissions`, decidido en el issue #3): los tests de los issues anteriores lo fijan.
- **Tests con tokens firmados sin fila en `users`.** `asRole(role)` firma un token igual al del login pero sin crear un usuario en la base: `authenticate` solo verifica firma y claims, así que alcanza para los recursos y no altera los listados ni conteos de `/api/users` que comprueban los tests existentes. Para `/api/auth/me` (que sí busca al usuario) y para el flujo de punta a punta se usan usuarios reales (`tokenFor(role)` y el login).

## Cómo probarlo manualmente

Requisitos: contenedor `hospitaldb` arriba (`docker compose up -d --wait`), `.env` con `JWT_SECRET` (ver [`docs/guia-ejecucion.md`](../guia-ejecucion.md)), los usuarios de prueba sembrados (`npm run db:seed` o `npm run db:reset`) y el servidor corriendo (`npm run dev`).

Los ids de los ejemplos (paciente `1`) corresponden a una base recién creada con `npm run db:reset`. Si tu base ya tiene pacientes, usa el id que devuelve el paso 4.

### 1. Obtener un token por rol

```bash
login() {
  curl -s -X POST http://localhost:3000/api/auth/login \
    -H 'Content-Type: application/json' \
    -d "{\"email\":\"$1\",\"password\":\"$2\"}" \
    | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).data.accessToken))'
}

ADMIN_TOKEN=$(login admin@hospital.local 'Admin123!')
DOCTOR_TOKEN=$(login doctor@hospital.local 'Doctor123!')
RECEPTIONIST_TOKEN=$(login receptionist@hospital.local 'Receptionist123!')
```

Cada token vence a los 15 minutos: si un paso responde `INVALID_TOKEN` sin motivo, vuelve a ejecutar este paso.

### 2. Un endpoint privado sin token → `401`

```bash
curl -s -w ' %{http_code}\n' http://localhost:3000/api/patients
```

```text
{"error":{"code":"UNAUTHENTICATED","message":"Authentication token is required"}} 401
```

El header `x-user-role` no otorga nada:

```bash
curl -s -w ' %{http_code}\n' http://localhost:3000/api/patients -H 'x-user-role: ADMIN'
```

```text
{"error":{"code":"UNAUTHENTICATED","message":"Authentication token is required"}} 401
```

### 3. `DOCTOR` puede leer pacientes, pero no crearlos → `403`

```bash
curl -s -w ' %{http_code}\n' http://localhost:3000/api/patients \
  -H "Authorization: Bearer $DOCTOR_TOKEN"
```

```text
{"data":[]} 200
```

(Si tu base ya tiene pacientes, aparecen en la lista.)

```bash
curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/patients \
  -H "Authorization: Bearer $DOCTOR_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"firstName":"Maria","lastName":"Perez","documentNumber":"31234567","birthDate":"1990-08-21"}'
```

```text
{"error":{"code":"FORBIDDEN","message":"Insufficient permissions"}} 403
```

### 4. `RECEPTIONIST` sí puede crear el paciente → `201`

```bash
curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/patients \
  -H "Authorization: Bearer $RECEPTIONIST_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"firstName":"Maria","lastName":"Perez","documentNumber":"31234567","birthDate":"1990-08-21"}'
```

```text
{"data":{"id":1,"firstName":"Maria","lastName":"Perez","documentNumber":"31234567","birthDate":"1990-08-21"}} 201
```

### 5. Borrar: `RECEPTIONIST` → `403`, `ADMIN` → `204`

```bash
curl -s -w ' %{http_code}\n' -X DELETE http://localhost:3000/api/patients/1 \
  -H "Authorization: Bearer $RECEPTIONIST_TOKEN"
```

```text
{"error":{"code":"FORBIDDEN","message":"Insufficient permissions"}} 403
```

```bash
curl -s -w ' %{http_code}\n' -X DELETE http://localhost:3000/api/patients/1 \
  -H "Authorization: Bearer $ADMIN_TOKEN"
```

```text
 204
```

(`204` no tiene cuerpo: por eso solo se ve el código.)

### 6. Usuarios solo para `ADMIN`

```bash
curl -s -w ' %{http_code}\n' http://localhost:3000/api/users \
  -H "Authorization: Bearer $DOCTOR_TOKEN"
```

```text
{"error":{"code":"FORBIDDEN","message":"Insufficient permissions"}} 403
```

Intentar crearse un `ADMIN` sin token (el riesgo R1-001 del issue #1):

```bash
curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/users \
  -H 'Content-Type: application/json' \
  -d '{"name":"Mallory","email":"mallory@example.com","password":"Password123!","role":"ADMIN"}'
```

```text
{"error":{"code":"UNAUTHENTICATED","message":"Authentication token is required"}} 401
```

### 7. Los endpoints públicos siguen respondiendo sin token

```bash
curl -s -w ' %{http_code}\n' http://localhost:3000/api/health
```

```text
{"status":"ok"} 200
```

`POST /api/auth/login` es el paso 1, y `http://localhost:3000/docs` y `http://localhost:3000/openapi.yaml` se abren en el navegador sin token.

### 8. Desde Postman

La colección `docs/postman/Hospital-API.postman_collection.json` tiene autenticación `Bearer Token` con `{{accessToken}}` a nivel de colección. La primera carpeta, `Auth`, ejecuta `Login as admin` (sin autenticación) y guarda el token; todas las demás solicitudes lo heredan. `Health check` también está marcado como `No Auth`. Como `ADMIN` tiene permiso en toda la matriz, la corrida completa funciona con ese único token; para probar un `403` a mano, cambia el token de la colección por el de `doctor@hospital.local`.

## Tests automatizados

```bash
npm test
```

Corre contra la base aislada `hospital_test` (nunca contra `hospitaldb`) y necesita `JWT_SECRET` en `.env.test`. Resultado esperado: `283` tests, `0` fallos.

`test/authorization-matrix.test.js` (todo por HTTP, comprobando el cuerpo exacto) recorre como tabla **las 33 operaciones** de la matriz y, para cada una:

- Sin token → `401 UNAUTHENTICATED` y los datos del recurso quedan iguales (se comparan con una lectura como `ADMIN` antes y después).
- Con cada rol fuera de la matriz → `403 FORBIDDEN` (`Insufficient permissions`) y los datos quedan iguales.
- Con cada rol permitido → el status de éxito (`200` en lecturas y `PATCH`, `201` en `POST`, `204` en `DELETE`).

Además:

- `401`/`403` ganan a la validación: `GET /api/patients/abc` y `GET /api/appointments/search?doctorId=abc` sin token → `401`; `POST /api/patients` con cuerpo vacío como `DOCTOR` → `403`; `DELETE /api/patients/999999` como `RECEPTIONIST` → `403`; `GET /api/users/abc` como `DOCTOR` → `403`; token vencido → `401 INVALID_TOKEN`.
- `x-user-role: ADMIN` sin token → `401`, y con token `DOCTOR`/`RECEPTIONIST` → `403`, sin cambios en los datos.
- `POST /api/users` anónimo con `role: "ADMIN"` → `401` y no se crea ningún usuario (cierra R1-001).
- Públicos sin token: `GET /api/health` → `200`, login → `200` con credenciales válidas y `401 INVALID_CREDENTIALS` con contraseña incorrecta, `/docs` → `301` a `/docs/` → `200`, `/openapi.yaml` → `200`. `GET /api/auth/me` → `200` para los tres roles.
- Con tokens reales del login: `RECEPTIONIST` crea un paciente (`201`) y `DOCTOR` recibe `403`.

Los tests de cada recurso (`patients`, `doctors`, `nurses`, `appointments`, `specialties`, `users`) siguen con las mismas aserciones que antes, ahora autenticados como `ADMIN`: es la prueba de que los roles permitidos mantienen su comportamiento.
