# Issue #3 — Middlewares `authenticate` y `authorize(...roles)`

> Tarea 015 — Autenticación y autorización en Hospital API. Issue: [#3](https://github.com/aduartekopiustech/node-fullstack-clase-09/issues/3) · Rama: `feat/3-auth-middlewares`.

---

## Qué se hizo

- **`authenticate` (nuevo, `src/middlewares/auth.middleware.js`).** Exige la cabecera `Authorization: Bearer <token>` y verifica el JWT con `verifyAccessToken()`: firma `HS256` con `JWT_SECRET`, vencimiento (`exp`), emisor (`iss: "hospital-api"`) y audiencia (`aud: "hospital-clients"`). Si todo es válido deja los claims en `req.auth` (`sub`, `role`, `iss`, `aud`, `iat`, `exp`).
- **`authorize(...roles)` (nuevo).** Deja seguir solo si `req.auth.role` está en la lista de roles permitidos.
- **`verifyAccessToken(token)` (nuevo, `src/utils/jwt.js`).** Vive al lado de `issueAccessToken()` y reusa las mismas constantes (`JWT_ALGORITHM`, `JWT_ISSUER`, `JWT_AUDIENCE`) y el mismo `requiredJwtSecret()`: el token se verifica exactamente con los valores con los que se firmó.
- **Errores con `AppError`.** Los dos middlewares lanzan `AppError` y `error.middleware.js` arma la respuesta estándar `{ error: { code, message } }`. Son síncronos: en Express 5 un `throw` dentro de un middleware llega igual al manejador de errores.
- **Adiós a `x-user-role`.** `PATCH /api/users/:id/role` ahora usa `authenticate, authorize("ADMIN")` (antes de `validateId` y `validateBody`, igual que el guard anterior). Ninguna ruta lee ya el header `x-user-role`: mandarlo no otorga ningún permiso.

### `401` vs `403`

| Situación                                                                                      | Respuesta | Cuerpo                                                                                  |
| ---------------------------------------------------------------------------------------------- | --------- | --------------------------------------------------------------------------------------- |
| Sin cabecera `Authorization`                                                                   | `401`     | `{"error":{"code":"UNAUTHENTICATED","message":"Authentication token is required"}}`   |
| Esquema distinto de `Bearer` (`Basic ...`, `bearer ...`, `Token ...`) o `Bearer` sin token     | `401`     | `{"error":{"code":"UNAUTHENTICATED","message":"Authentication token is required"}}`   |
| Firma alterada, otro secreto, vencido, `iss`/`aud` incorrectos, otro algoritmo, `alg: none`, mal formado | `401`     | `{"error":{"code":"INVALID_TOKEN","message":"Invalid or expired token"}}`             |
| Token válido pero con un rol no permitido (por ejemplo `DOCTOR` cambiando un rol)              | `403`     | `{"error":{"code":"FORBIDDEN","message":"Insufficient permissions"}}`                 |
| Token válido con rol permitido (`ADMIN`)                                                       | sigue     | lo que responda el controller (`200`, `400`, `404`...)                                  |

`401` = el servidor no sabe quién sos (no hay identidad válida). `403` = sabe quién sos, pero tu rol no alcanza.

## Archivos modificados

- `src/middlewares/auth.middleware.js` (nuevo): `authenticate` y `authorize(...roles)`.
- `src/utils/jwt.js`: `verifyAccessToken()` con `algorithms`, `issuer` y `audience` fijados.
- `src/routes/user.routes.js`: `PATCH /:id/role` usa `authenticate, authorize("ADMIN")` en lugar de `requireRole("ADMIN")`.
- `src/middlewares/require-role.middleware.js`: eliminado (leía el rol del header `x-user-role`).
- `test/setup.js`: helpers `tokenFor(role, overrides)` (crea un usuario y devuelve un token válido firmado con `issueAccessToken`) y `badTokens` (vencido, otro secreto, `iss`/`aud` incorrectos, otro algoritmo, `alg: none`, alterado, mal formado).
- `test/auth-middleware.test.js` (nuevo): casos `401`/`403`/`200` de los middlewares sobre `PATCH /api/users/:id/role`.
- `test/users-roles.test.js`: los tests de cambio de rol mandan un token en `Authorization: Bearer` en lugar de `x-user-role`.
- `CLAUDE.md`: describe `authenticate`/`authorize` en lugar de `requireRole`.
- `docs/guia-ejecucion.md`: alcance y cantidad de tests (`109` en `12` archivos).

`docs/openapi.yaml` y la colección de Postman no cambiaron: ninguno documenta `PATCH /api/users/{id}/role` ni el header `x-user-role`. Documentar `bearerAuth` en OpenAPI queda para el issue #6.

## Decisiones

- **Se mantiene el mensaje del `403`.** El cuerpo sigue siendo `{"error":{"code":"FORBIDDEN","message":"Insufficient permissions"}}`, el mismo que devolvía `requireRole` y que fijan los tests del issue #1 (el README muestra `Insufficient permissions for this resource` como ejemplo).
- **Solo se protege `PATCH /api/users/:id/role`.** Es la única ruta que tenía guard. Proteger el resto de los recursos (`patients`, `doctors`, `appointments`, `users`...) es el issue #5; mientras tanto `GET /api/users/:id` sigue siendo público.
- **`algorithms` fijado a `["HS256"]`.** El header del JWT lo escribe el cliente, así que el servidor no puede confiar en el `alg` que trae. Si no se fija la lista, un atacante podría mandar `alg: none` (token sin firma) o cambiar de algoritmo para que la verificación use otra lógica. Con `algorithms: ["HS256"]` cualquier otro valor se rechaza con `401 INVALID_TOKEN` (hay tests para `alg: none` y para un token `HS512` firmado con el mismo secreto).
- **El esquema `Bearer` distingue mayúsculas.** Igual que el ejemplo del README, `bearer <token>` responde `401 UNAUTHENTICATED`.
- **`INVALID_TOKEN` no explica el motivo.** Vencido, firma inválida o `aud` incorrecto dan la misma respuesta, para no darle pistas a quien prueba tokens. Un token seguido de texto extra (`Bearer <token> algo`) también es `INVALID_TOKEN`.
- **`authorize` niega por defecto.** Si por error se monta sin `authenticate` antes (no hay `req.auth`), responde `403` en lugar de dejar pasar.

## Cómo probarlo manualmente

Requisitos: contenedor `hospitaldb` arriba (`docker compose up -d --wait`), `.env` con `JWT_SECRET` (ver [`docs/guia-ejecucion.md`](../guia-ejecucion.md)), los usuarios de prueba sembrados (`npm run db:seed` o `npm run db:reset`) y el servidor corriendo (`npm run dev`).

Los ejemplos usan al usuario `receptionist@hospital.local` con id `3` (el orden en que lo crea `db:reset`). Si en tu base tiene otro id, búscalo con `curl -s http://localhost:3000/api/users`.

### 1. Obtener un token de admin y uno de médico

```bash
ADMIN_TOKEN=$(curl -s -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@hospital.local","password":"Admin123!"}' \
  | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).data.accessToken))')

DOCTOR_TOKEN=$(curl -s -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"doctor@hospital.local","password":"Doctor123!"}' \
  | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).data.accessToken))')

echo "$ADMIN_TOKEN"
```

```text
eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIiwicm9sZSI6IkFETUlOIiwiaWF0IjoxNzk2MTc2ODcxLCJleHAiOjE3OTYxNzc3NzEsImF1ZCI6Imhvc3BpdGFsLWNsaWVudHMiLCJpc3MiOiJob3NwaXRhbC1hcGkifQ.se72WQ6XgKwCZyEK8DJe-zR4S9gCgFKJ0f5uvjFR4Xc
```

Cada token vence a los 15 minutos: si un paso responde `INVALID_TOKEN` sin motivo, vuelve a ejecutar este paso.

Rol actual del usuario objetivo:

```bash
curl -s -w ' %{http_code}\n' http://localhost:3000/api/users/3
```

```text
{"data":{"id":3,"name":"Receptionist Hospital","email":"receptionist@hospital.local","role":"RECEPTIONIST"}} 200
```

### 2. Sin token → `401 UNAUTHENTICATED`

```bash
curl -s -w ' %{http_code}\n' -X PATCH http://localhost:3000/api/users/3/role \
  -H 'Content-Type: application/json' -d '{"role":"DOCTOR"}'
```

```text
{"error":{"code":"UNAUTHENTICATED","message":"Authentication token is required"}} 401
```

Con otro esquema (por ejemplo `Basic`) la respuesta es la misma:

```bash
curl -s -w ' %{http_code}\n' -X PATCH http://localhost:3000/api/users/3/role \
  -H 'Authorization: Basic YWRtaW46QWRtaW4xMjMh' \
  -H 'Content-Type: application/json' -d '{"role":"DOCTOR"}'
```

```text
{"error":{"code":"UNAUTHENTICATED","message":"Authentication token is required"}} 401
```

### 3. `x-user-role: ADMIN` solo → `401`

Antes de este issue este header bastaba para cambiar roles. Ahora no otorga nada:

```bash
curl -s -w ' %{http_code}\n' -X PATCH http://localhost:3000/api/users/3/role \
  -H 'x-user-role: ADMIN' \
  -H 'Content-Type: application/json' -d '{"role":"DOCTOR"}'
```

```text
{"error":{"code":"UNAUTHENTICATED","message":"Authentication token is required"}} 401
```

### 4. Token alterado → `401 INVALID_TOKEN`

Un JWT son tres segmentos Base64URL separados por puntos: `header.payload.firma`. El payload es legible y editable por cualquiera; lo que no se puede falsificar es la firma. Tomamos el token del médico, cambiamos `role` a `ADMIN` en el payload y dejamos la firma original:

```bash
TAMPERED_TOKEN=$(TOKEN=$DOCTOR_TOKEN node -e '
const [header, payload, signature] = process.env.TOKEN.split(".");
const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
claims.role = "ADMIN";
const forged = Buffer.from(JSON.stringify(claims)).toString("base64url");
console.log([header, forged, signature].join("."));
')

TOKEN=$TAMPERED_TOKEN node -e 'console.log(JSON.parse(Buffer.from(process.env.TOKEN.split(".")[1], "base64url").toString("utf8")))'
```

```text
{
  sub: '2',
  role: 'ADMIN',
  iat: 1796176872,
  exp: 1796177772,
  aud: 'hospital-clients',
  iss: 'hospital-api'
}
```

El payload dice `ADMIN`, pero la firma ya no coincide:

```bash
curl -s -w ' %{http_code}\n' -X PATCH http://localhost:3000/api/users/3/role \
  -H "Authorization: Bearer $TAMPERED_TOKEN" \
  -H 'Content-Type: application/json' -d '{"role":"DOCTOR"}'
```

```text
{"error":{"code":"INVALID_TOKEN","message":"Invalid or expired token"}} 401
```

### 5. Token firmado con otro secreto o con `alg: none` → `401 INVALID_TOKEN`

Token con los claims correctos pero firmado con un secreto que la API no conoce:

```bash
FOREIGN_TOKEN=$(node -e '
const jwt = require("jsonwebtoken");
console.log(jwt.sign({ sub: "1", role: "ADMIN" }, "un-secreto-que-la-api-no-conoce-1234567890", {
  algorithm: "HS256", issuer: "hospital-api", audience: "hospital-clients", expiresIn: 900,
}));
')

curl -s -w ' %{http_code}\n' -X PATCH http://localhost:3000/api/users/3/role \
  -H "Authorization: Bearer $FOREIGN_TOKEN" \
  -H 'Content-Type: application/json' -d '{"role":"DOCTOR"}'
```

```text
{"error":{"code":"INVALID_TOKEN","message":"Invalid or expired token"}} 401
```

Token sin firma (`alg: none`, el tercer segmento vacío):

```bash
NONE_TOKEN=$(node -e '
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
console.log(b64({ alg: "none", typ: "JWT" }) + "." + b64({ sub: "1", role: "ADMIN", iat: now, exp: now + 900, iss: "hospital-api", aud: "hospital-clients" }) + ".");
')

curl -s -w ' %{http_code}\n' -X PATCH http://localhost:3000/api/users/3/role \
  -H "Authorization: Bearer $NONE_TOKEN" \
  -H 'Content-Type: application/json' -d '{"role":"DOCTOR"}'
```

```text
{"error":{"code":"INVALID_TOKEN","message":"Invalid or expired token"}} 401
```

(Ejecuta estos dos comandos desde la raíz del proyecto para que `require("jsonwebtoken")` encuentre la dependencia.) Un token vencido da la misma respuesta: puedes esperar 15 minutos y reusar `$ADMIN_TOKEN`; los tests automatizados lo cubren sin esperar.

### 6. Token de médico → `403 FORBIDDEN`

```bash
curl -s -w ' %{http_code}\n' -X PATCH http://localhost:3000/api/users/3/role \
  -H "Authorization: Bearer $DOCTOR_TOKEN" \
  -H 'Content-Type: application/json' -d '{"role":"DOCTOR"}'
```

```text
{"error":{"code":"FORBIDDEN","message":"Insufficient permissions"}} 403
```

Agregar `x-user-role: ADMIN` no cambia nada: el rol sale del token.

```bash
curl -s -w ' %{http_code}\n' -X PATCH http://localhost:3000/api/users/3/role \
  -H "Authorization: Bearer $DOCTOR_TOKEN" -H 'x-user-role: ADMIN' \
  -H 'Content-Type: application/json' -d '{"role":"DOCTOR"}'
```

```text
{"error":{"code":"FORBIDDEN","message":"Insufficient permissions"}} 403
```

Ninguno de los rechazos anteriores modificó el usuario:

```bash
curl -s -w ' %{http_code}\n' http://localhost:3000/api/users/3
```

```text
{"data":{"id":3,"name":"Receptionist Hospital","email":"receptionist@hospital.local","role":"RECEPTIONIST"}} 200
```

### 7. Token de admin → `200`

```bash
curl -s -w ' %{http_code}\n' -X PATCH http://localhost:3000/api/users/3/role \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'Content-Type: application/json' -d '{"role":"DOCTOR"}'
```

```text
{"data":{"id":3,"name":"Receptionist Hospital","email":"receptionist@hospital.local","role":"DOCTOR"}} 200
```

Vuelve a dejar el rol original:

```bash
curl -s -w ' %{http_code}\n' -X PATCH http://localhost:3000/api/users/3/role \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'Content-Type: application/json' -d '{"role":"RECEPTIONIST"}'
```

```text
{"data":{"id":3,"name":"Receptionist Hospital","email":"receptionist@hospital.local","role":"RECEPTIONIST"}} 200
```

## Tests automatizados

```bash
npm test
```

Corre contra la base aislada `hospital_test` (nunca contra `hospitaldb`) y necesita `JWT_SECRET` en `.env.test`. Resultado esperado: `109` tests, `0` fallos.

`test/auth-middleware.test.js` (todo por HTTP sobre `PATCH /api/users/:id/role`, comprobando el cuerpo exacto y que el rol guardado no cambia en cada rechazo):

- Sin header, `Basic ...`, `Bearer` sin token, `Token ...` y un token válido con `bearer` en minúsculas → `401 UNAUTHENTICATED`.
- Tokens con claims de `ADMIN` pero vencidos, firmados con otro secreto, con `iss` o `aud` incorrectos, firmados con `HS512`, con `alg: none` o mal formados → `401 INVALID_TOKEN`.
- Token de `DOCTOR` con el payload editado a `role: "ADMIN"` y la firma original → `401 INVALID_TOKEN`.
- Token válido seguido de texto extra → `401 INVALID_TOKEN`.
- Token válido de `DOCTOR` o `RECEPTIONIST` → `403 FORBIDDEN`.
- Token válido de `ADMIN` → `200` y el rol cambia.
- `x-user-role: ADMIN` sin token → `401`; con un token de `DOCTOR` → `403`.

`test/users-roles.test.js` mantiene sus casos del issue #1 (asignar rol `200`, rol viejo `400`, otro rol `403`) usando tokens del helper `tokenFor()`.
