# Issue #6 — OpenAPI: esquema `bearerAuth` y documentación de auth

> Tarea 015 — Autenticación y autorización en Hospital API. Issue: [#6](https://github.com/aduartekopiustech/node-fullstack-clase-09/issues/6) · Rama: `feat/6-openapi-bearer`.

---

## Qué se hizo

Después del issue #5 la API exige `Authorization: Bearer <token>` en todos los recursos, pero `docs/openapi.yaml` seguía declarando `security: []` y no tenía ningún esquema de seguridad. Resultado: Swagger UI (`/docs`) no mostraba el botón **Authorize**, no había forma de pegar un token y cualquier **Try it out** sobre una operación privada respondía `401`. Además, el contrato no documentaba `POST /api/auth/login`, `GET /api/auth/me` ni `PATCH /api/users/{id}/role`.

En este issue:

- **Esquema `bearerAuth`** en `components.securitySchemes`: `type: http`, `scheme: bearer`, `bearerFormat: JWT`, con una descripción que explica de dónde sale el token y que se pega **sin** la palabra `Bearer`.
- **Seguridad global** `security: [{ bearerAuth: [] }]`: todas las operaciones exigen el token salvo las públicas, que lo anulan con `security: []` (`GET /api/health` y `POST /api/auth/login`).
- **Tag `Auth`** con `POST /api/auth/login` (cuerpo `{ email, password }`, `200 { data: { accessToken, tokenType: "Bearer", expiresIn: 900 } }`, `400 VALIDATION_ERROR`, `401 INVALID_CREDENTIALS`) y `GET /api/auth/me` (`200 { data: { id, name, email, role } }`, `401`).
- **`PATCH /api/users/{id}/role`** documentado (existía en el código desde el issue #3): cuerpo `{ role }`, `200`, `400`, `401`, `403`, `404`.
- **Respuestas reutilizables** `components.responses.Unauthorized` (`UNAUTHENTICATED` / `INVALID_TOKEN`) y `Forbidden` (`FORBIDDEN`, `Insufficient permissions`), con el schema de error estándar `Error`, referenciadas desde cada operación protegida.
- **Roles en la descripción** de cada operación protegida (`Allowed roles: ...`), según la matriz del issue #5.
- **Sin referencias a `x-user-role`** (el contrato no lo mencionaba; un test lo fija).

El contrato pasa de **33** a **36** operaciones: `Health` 1, `Auth` 2, `Users` 7, `Patients` 6, `Doctors` 6, `Nurses` 6, `Appointments` 6, `Specialties` 2. De ellas, 34 están protegidas (candado) y 2 son públicas.

| Respuesta compartida | Cuándo                                                       | Cuerpo                                                                                |
| -------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `Unauthorized` (401) | Sin cabecera `Authorization` o con otro esquema              | `{"error":{"code":"UNAUTHENTICATED","message":"Authentication token is required"}}` |
| `Unauthorized` (401) | Token alterado, vencido, de otro secreto, mal formado...     | `{"error":{"code":"INVALID_TOKEN","message":"Invalid or expired token"}}`           |
| `Forbidden` (403)    | Token válido con un rol fuera de la matriz                   | `{"error":{"code":"FORBIDDEN","message":"Insufficient permissions"}}`               |

`GET /api/auth/me` también puede responder `401 UNAUTHENTICATED` con `Authenticated user no longer active` si el usuario fue borrado o desactivado después de emitido el token (está explicado en su descripción). No documenta `403`: cualquier rol autenticado puede ver su perfil.

## Archivos modificados

- `docs/openapi.yaml`: `securitySchemes.bearerAuth`, `security` global, `security: []` en las operaciones públicas, tag `Auth` con login y me, `PATCH /api/users/{id}/role`, respuestas `Unauthorized`, `Forbidden` e `InvalidCredentials`, schemas `LoginInput`, `AccessToken` y `RoleUpdate`, `401`/`403` y roles permitidos en cada operación protegida.
- `test/openapi.test.js` (nuevo): valida el contrato contra las rutas reales de Express y la matriz de permisos.
- `package.json` / `package-lock.json`: `yaml` como `devDependency` (solo para parsear el contrato en los tests).
- `docs/guia-ejecucion.md`: conteo real de operaciones, flujo **Authorize** en Swagger UI, sin la nota de "responde 401 hasta el issue #6" y cantidad de tests actualizada.
- `docs/tarea-015/issue-06-openapi-bearer.md` (este archivo).

No cambió código de `src/`: el issue solo documenta el comportamiento implementado en los issues #2 a #5.

## Decisiones

- **`security` global + `security: []` en las públicas.** Declarar el token una sola vez a nivel raíz hace que una operación nueva quede protegida por defecto; olvidarse de algo deja la documentación del lado seguro. Las dos operaciones públicas lo anulan explícitamente con `security: []`, que en OpenAPI significa "no requiere autenticación".
- **Respuestas `401`/`403` reutilizables.** `components.responses.Unauthorized` y `Forbidden` se definen una vez y cada operación las referencia con `$ref`. Así los cuerpos de error son idénticos en todo el contrato y coinciden con los que arma `error.middleware.js`. Reutilizan el schema `Error` que ya existía.
- **Roles en la descripción.** OpenAPI no tiene un concepto de rol: los _scopes_ solo aplican a OAuth2/OpenID Connect, y nuestro token es un JWT propio con el claim `role`. Por eso cada operación protegida dice en su descripción `Allowed roles: ...` (por ejemplo `ADMIN, RECEPTIONIST`). El test compara ese texto con los grupos de `src/config/roles.js`, así que no puede desalinearse de la matriz en silencio.
- **`GET /api/auth/me` sin `403`.** Solo exige un token válido (no lleva `authorize`), así que documentar un `403` sería falso.
- **El test lee las rutas de cada router de Express.** `test/openapi.test.js` importa cada router (`authRouter`, `userRouter`, `patientRouter`, etc.), recorre su `stack` usando solo `layer.route.path` y `layer.route.methods`, le antepone el prefijo de montaje declarado en una tabla del test (`MOUNTED_ROUTERS`, la misma que en `src/app.js` y `src/routes/index.js`) y compara la lista `MÉTODO /ruta` con las operaciones del contrato. Si alguien agrega una ruta a un router y no la documenta (o documenta una que no existe), el test falla mostrando la diferencia. No depende de propiedades internas de Express (como el prefijo de montaje del router), que pueden cambiar entre versiones; si se agrega un router nuevo, hay que sumarlo a la tabla. (Ajuste posterior a la revisión: la primera versión leía el prefijo desde `layer.rawPath`, una propiedad interna de `router` 2.x.)
- **`yaml` como dependencia de desarrollo.** Hace falta parsear el YAML para validar su estructura; no se usa en tiempo de ejecución (el servidor sigue sirviendo el archivo tal cual).

## Cómo probarlo manualmente

Requisitos: contenedor `hospitaldb` arriba (`docker compose up -d --wait`), `.env` con `JWT_SECRET` (ver [`docs/guia-ejecucion.md`](../guia-ejecucion.md)), los usuarios de prueba sembrados (`npm run db:seed` o `npm run db:reset`) y el servidor corriendo (`npm run dev`).

| Email                   | Contraseña   | Rol      |
| ----------------------- | ------------ | -------- |
| `admin@hospital.local`  | `Admin123!`  | `ADMIN`  |
| `doctor@hospital.local` | `Doctor123!` | `DOCTOR` |

### 1. El botón Authorize y los candados

1. Abre [http://localhost:3000/docs/](http://localhost:3000/docs/).
2. Arriba a la derecha aparece el botón **Authorize** (con un candado abierto).
3. Las operaciones de `Users`, `Patients`, `Doctors`, `Nurses`, `Appointments`, `Specialties` y `GET /api/auth/me` muestran un candado a la derecha. `GET /api/health` y `POST /api/auth/login` no lo tienen.
4. Despliega, por ejemplo, `DELETE /api/patients/{id}`: la descripción dice `Requires a Bearer token. Allowed roles: ADMIN.` y en **Responses** aparecen `401` (con los ejemplos `missingToken` e `invalidToken`) y `403` (`forbidden`).

### 2. Login desde Swagger

1. Despliega `POST /api/auth/login` (tag `Auth`) → **Try it out**.
2. Deja el cuerpo de ejemplo:

   ```json
   { "email": "admin@hospital.local", "password": "Admin123!" }
   ```

3. **Execute**. Respuesta esperada `200`:

   ```json
   {
     "data": {
       "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9....",
       "tokenType": "Bearer",
       "expiresIn": 900
     }
   }
   ```

4. Copia **solo** el valor de `accessToken`, sin comillas.

### 3. Authorize con el token (sin escribir `Bearer`)

1. Pulsa **Authorize**. Aparece el diálogo `bearerAuth (http, Bearer)`.
2. Pega el token en `Value` **sin** anteponer `Bearer`: Swagger UI arma la cabecera `Authorization: Bearer <token>` por su cuenta. Si escribes `Bearer eyJ...`, la cabecera puede quedar `Bearer Bearer eyJ...`, y la API responde `401 INVALID_TOKEN` a una cabecera así.
3. Pulsa **Authorize** y luego **Close**. Los candados quedan cerrados.

### 4. `GET /api/auth/me` → `200`

Despliega `GET /api/auth/me` → **Try it out** → **Execute**:

```json
{ "data": { "id": 1, "name": "Admin Hospital", "email": "admin@hospital.local", "role": "ADMIN" } }
```

(El `id` depende de tu base; con `npm run db:reset` el admin es el `1`.) En el `curl` que muestra Swagger se ve la cabecera `-H 'Authorization: Bearer eyJ...'`.

### 5. Sin token → `401`

1. Pulsa **Authorize** → **Logout** → **Close**.
2. Ejecuta `GET /api/patients` (o `GET /api/auth/me`) → `401`:

   ```json
   { "error": { "code": "UNAUTHENTICATED", "message": "Authentication token is required" } }
   ```

### 6. Rol insuficiente → `403`

1. Repite el login (paso 2) con `doctor@hospital.local` / `Doctor123!` y autoriza con ese token (paso 3).
2. `GET /api/patients` → `200` (`DOCTOR` puede leer).
3. `POST /api/patients` → **Try it out** con el cuerpo de ejemplo → **Execute** → `403`:

   ```json
   { "error": { "code": "FORBIDDEN", "message": "Insufficient permissions" } }
   ```

El token vence a los 15 minutos: si algo responde `401 INVALID_TOKEN` sin motivo, repite el login y vuelve a autorizar.

### 7. Equivalente con `curl`

```bash
login() {
  curl -s -X POST http://localhost:3000/api/auth/login \
    -H 'Content-Type: application/json' \
    -d "{\"email\":\"$1\",\"password\":\"$2\"}" \
    | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).data.accessToken))'
}

ADMIN_TOKEN=$(login admin@hospital.local 'Admin123!')
DOCTOR_TOKEN=$(login doctor@hospital.local 'Doctor123!')

# Con token → 200
curl -s -w ' %{http_code}\n' http://localhost:3000/api/auth/me -H "Authorization: Bearer $ADMIN_TOKEN"
# {"data":{"id":1,"name":"Admin Hospital","email":"admin@hospital.local","role":"ADMIN"}} 200

# Sin token → 401
curl -s -w ' %{http_code}\n' http://localhost:3000/api/patients
# {"error":{"code":"UNAUTHENTICATED","message":"Authentication token is required"}} 401

# DOCTOR intentando crear un paciente → 403
curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/patients \
  -H "Authorization: Bearer $DOCTOR_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"firstName":"Maria","lastName":"Perez","documentNumber":"31234567","birthDate":"1990-08-21"}'
# {"error":{"code":"FORBIDDEN","message":"Insufficient permissions"}} 403

# El contrato servido declara bearerAuth
curl -s http://localhost:3000/openapi.yaml | grep -A4 'securitySchemes:'
```

### Qué quedó verificado y qué falta verificar a mano

- **Verificado durante el desarrollo** (prueba descartable con supertest sobre `createApp()` contra `hospital_test`, no forma parte de la suite): login → token → `GET /api/auth/me` `200`; sin token `401 UNAUTHENTICATED`; `DOCTOR` haciendo `POST /api/patients` `403 FORBIDDEN`; `/openapi.yaml` servido con `bearerAuth` y la seguridad global.
- **En la suite**: `test/openapi.test.js` valida el contrato leyendo `docs/openapi.yaml` desde el disco, y `test/docs.test.js` comprueba que `/openapi.yaml` se sirve (el servidor envía ese mismo archivo). Los flujos HTTP de login, `/me`, 401 y 403 están cubiertos por los tests de los issues #2 a #5.
- **Pendiente de verificar en el navegador**: que Swagger UI muestre el botón **Authorize** y los candados, y que el flujo de clics (pegar el token sin `Bearer`, **Authorize**, **Logout**) funcione como se describe arriba. No hay tests de navegador en el repositorio.

## Tests automatizados

```bash
npm test
```

Corre contra la base aislada `hospital_test` (nunca contra `hospitaldb`) y necesita `JWT_SECRET` en `.env.test`. Resultado esperado: `295` tests, `0` fallos.

`test/openapi.test.js` (no toca la base; parsea `docs/openapi.yaml` con `yaml`) comprueba:

- `components.securitySchemes.bearerAuth` es `http` / `bearer` / `JWT` y su descripción remite a `POST /api/auth/login`.
- `security` global es `[{ bearerAuth: [] }]`.
- Las rutas de Express bajo `/api` (leídas del stack del router) y las operaciones del contrato son exactamente las mismas.
- `GET /api/health` y `POST /api/auth/login` declaran `security: []`; todas las demás exigen `bearerAuth`.
- Cada operación protegida referencia `Unauthorized` en `401` y `Forbidden` en `403` (salvo `GET /api/auth/me`, que no documenta `403`).
- `Unauthorized` y `Forbidden` usan el schema `Error` y sus ejemplos son exactamente `UNAUTHENTICATED` / `INVALID_TOKEN` y `FORBIDDEN` con los mensajes reales.
- La descripción de cada operación protegida dice `Allowed roles: ...` con los roles de `src/config/roles.js`.
- `POST /api/auth/login` (tag `Auth`, cuerpo `{ email, password }`, `200` con `accessToken`, `tokenType: "Bearer"`, `expiresIn: 900`, `400`, `401 INVALID_CREDENTIALS`), `GET /api/auth/me` (tag `Auth`, `200` con `id`, `name`, `email`, `role` y sin `password`) y `PATCH /api/users/{id}/role` están documentados.
- El contrato no menciona `x-user-role`.

`test/docs.test.js` sigue comprobando que `/docs` sirve Swagger UI y que `/openapi.yaml` responde `200` y empieza con `openapi: `.
