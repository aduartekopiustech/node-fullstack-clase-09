# Issue #4 — `GET /api/auth/me`: perfil del usuario autenticado

> Tarea 015 — Autenticación y autorización en Hospital API. Issue: [#4](https://github.com/aduartekopiustech/node-fullstack-clase-09/issues/4) · Rama: `feat/4-auth-me`.

---

## Qué se hizo

- **Nuevo endpoint `GET /api/auth/me`** (`src/routes/auth.routes.js`), protegido con el middleware `authenticate` del issue #3. Cualquier rol autenticado (`ADMIN`, `DOCTOR`, `RECEPTIONIST`) puede consultar su propio perfil.
- **Controller `me`** (`src/controllers/auth.controller.js`). Toma `req.auth.sub` (el id del usuario, firmado dentro del token), lo convierte con `Number()`, busca el usuario en la base y responde `200 { data: { id, name, email, role } }` usando el mismo DTO de salida de `users` (`toUserResponse`). Nunca devuelve `password` ni `isActive`.
- **Usuario borrado o inactivo → `401 UNAUTHENTICATED`.** Si el usuario del token ya no existe, tiene `isActive = false` o el `sub` no es un id válido, la respuesta es `{"error":{"code":"UNAUTHENTICATED","message":"Authenticated user no longer active"}}`.

### ¿Por qué `/me` en lugar de un JWT "gordo"?

El Access Token solo lleva `sub` y `role` (issue #2). Se podría meter nombre, email y otros datos en el payload, pero:

- El payload es Base64URL: **cualquiera que tenga el token puede leerlo**. Cuantos más datos personales lleve, más se expone.
- Lo que va en el token queda **congelado hasta que vence**. Si un admin cambia el nombre, el rol o desactiva la cuenta, el token sigue diciendo lo viejo durante 15 minutos.
- Cada petición manda el token en la cabecera `Authorization`: un token grande pesa en todas las peticiones.

Con `GET /api/auth/me` el cliente (por ejemplo, una SPA que se recarga) reconstruye el perfil **vigente** desde la base usando el token que ya tiene, sin pedir uno nuevo.

| Situación                                                                                   | Respuesta | Cuerpo                                                                                         |
| ------------------------------------------------------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------- |
| Token válido de un usuario activo                                                           | `200`     | `{"data":{"id":1,"name":"Admin Hospital","email":"admin@hospital.local","role":"ADMIN"}}`      |
| Sin cabecera `Authorization` u otro esquema que no sea `Bearer`                             | `401`     | `{"error":{"code":"UNAUTHENTICATED","message":"Authentication token is required"}}`          |
| Token alterado, vencido, firmado con otro secreto, `iss`/`aud` incorrectos, `alg: none`...  | `401`     | `{"error":{"code":"INVALID_TOKEN","message":"Invalid or expired token"}}`                    |
| Token auténtico, pero el usuario fue borrado, está inactivo o el `sub` no es un id válido   | `401`     | `{"error":{"code":"UNAUTHENTICATED","message":"Authenticated user no longer active"}}`       |

## Archivos modificados

- `src/routes/auth.routes.js`: ruta `GET /me` con `authenticate` (sin `authorize`).
- `src/controllers/auth.controller.js`: controller `me` (busca el usuario por `req.auth.sub` y responde con `toUserResponse`).
- `test/auth-me.test.js` (nuevo): casos `200` y `401` de `GET /api/auth/me`.
- `docs/postman/Hospital-API.postman_collection.json`: nueva carpeta `Auth` con `Login as admin` (guarda `data.accessToken` en la variable de colección `accessToken`) y `Get authenticated user` (`Authorization: Bearer {{accessToken}}`). La colección pasa de `68` a `70` solicitudes.
- `docs/guia-ejecucion.md`: carpeta `Auth` de Postman, alcance de `test/auth-me.test.js` y cantidad de tests (`131` en `13` archivos).

`docs/openapi.yaml` no cambió: documentar `/api/auth/me` y el esquema `bearerAuth` es el issue #6.

## Decisiones

- **Mensaje `Authenticated user no longer active`.** Es el del README (§5). Se usa el mismo cuerpo para "usuario borrado", "usuario inactivo" y "`sub` inválido": el token es auténtico, pero ya no representa a un usuario habilitado. El caso "sin token" mantiene el mensaje del middleware (`Authentication token is required`), así el cliente distingue "no mandaste identidad" de "tu identidad ya no vale"; los dos usan el código `UNAUTHENTICATED` que pide el issue.
- **El rol sale de la base, no del token.** Si un admin cambia el rol después de emitido el token, `/me` muestra el rol nuevo. El token sigue llevando el rol viejo hasta que vence (eso lo resuelven el vencimiento corto y, más adelante, el refresh token del issue #8).
- **Cualquier rol puede llamar a `/me`.** Es el perfil propio: solo hace falta estar autenticado, por eso la ruta no lleva `authorize(...)`.
- **`sub` inválido → `401`, nunca `500`.** Un token firmado con nuestro secreto solo lo emite el login, pero igual se valida que `Number(sub)` sea un entero entre `1` y `2147483647` (el rango de la columna `INTEGER`). Sin ese control, un `sub` como `"abc"` o `"99999999999"` haría fallar la consulta en PostgreSQL y respondería `500`.
- **Se reusa el DTO `toUserResponse`.** Es el mismo contrato de salida de `/api/users` (`id`, `name`, `email`, `role`); el README muestra además `createdAt` como ejemplo, pero se mantuvo el DTO existente para no tener dos formas de "usuario público".

## Cómo probarlo manualmente

Requisitos: contenedor `hospitaldb` arriba (`docker compose up -d --wait`), `.env` con `JWT_SECRET` (ver [`docs/guia-ejecucion.md`](../guia-ejecucion.md)), los usuarios de prueba sembrados (`npm run db:seed` o `npm run db:reset`) y el servidor corriendo (`npm run dev`).

Los ids de los ejemplos (`1` admin, `2` médico) son el orden en que los crea `db:reset`. Si en tu base son otros, búscalos con `curl -s http://localhost:3000/api/users`.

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
```

Cada token vence a los 15 minutos: si un paso responde `INVALID_TOKEN` sin motivo, vuelve a ejecutar este paso.

### 2. Token válido → `200` con el perfil

```bash
curl -s -w ' %{http_code}\n' http://localhost:3000/api/auth/me \
  -H "Authorization: Bearer $ADMIN_TOKEN"
```

```text
{"data":{"id":1,"name":"Admin Hospital","email":"admin@hospital.local","role":"ADMIN"}} 200
```

Con el token del médico responde su propio perfil:

```bash
curl -s -w ' %{http_code}\n' http://localhost:3000/api/auth/me \
  -H "Authorization: Bearer $DOCTOR_TOKEN"
```

```text
{"data":{"id":2,"name":"Doctor Hospital","email":"doctor@hospital.local","role":"DOCTOR"}} 200
```

Ninguna respuesta incluye `password` ni `isActive`.

### 3. Sin token → `401 UNAUTHENTICATED`

```bash
curl -s -w ' %{http_code}\n' http://localhost:3000/api/auth/me
```

```text
{"error":{"code":"UNAUTHENTICATED","message":"Authentication token is required"}} 401
```

### 4. Token alterado → `401 INVALID_TOKEN`

Tomamos el token del médico, cambiamos el payload a `sub: "1"` y `role: "ADMIN"` (para "convertirnos" en el admin) y dejamos la firma original:

```bash
TAMPERED_TOKEN=$(TOKEN=$DOCTOR_TOKEN node -e '
const [header, payload, signature] = process.env.TOKEN.split(".");
const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
claims.sub = "1";
claims.role = "ADMIN";
const forged = Buffer.from(JSON.stringify(claims)).toString("base64url");
console.log([header, forged, signature].join("."));
')

curl -s -w ' %{http_code}\n' http://localhost:3000/api/auth/me \
  -H "Authorization: Bearer $TAMPERED_TOKEN"
```

```text
{"error":{"code":"INVALID_TOKEN","message":"Invalid or expired token"}} 401
```

La firma ya no coincide con el payload, así que `authenticate` lo rechaza antes de llegar al controller.

### 5. Usuario desactivado después de emitido el token → `401 UNAUTHENTICATED`

Todavía no hay endpoint para desactivar usuarios, así que lo hacemos directo en la base de desarrollo:

```bash
docker exec hospitaldb psql -U postgres -d hospitaldb -c "UPDATE users SET is_active=false WHERE email='doctor@hospital.local';"
```

```text
UPDATE 1
```

`$DOCTOR_TOKEN` sigue siendo un token auténtico y sin vencer, pero el usuario ya no está habilitado:

```bash
curl -s -w ' %{http_code}\n' http://localhost:3000/api/auth/me \
  -H "Authorization: Bearer $DOCTOR_TOKEN"
```

```text
{"error":{"code":"UNAUTHENTICATED","message":"Authenticated user no longer active"}} 401
```

Tampoco puede volver a iniciar sesión (issue #2):

```bash
curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"doctor@hospital.local","password":"Doctor123!"}'
```

```text
{"error":{"code":"INVALID_CREDENTIALS","message":"Invalid credentials"}} 401
```

Restaurar el usuario:

```bash
docker exec hospitaldb psql -U postgres -d hospitaldb -c "UPDATE users SET is_active=true WHERE email='doctor@hospital.local';"
```

```text
UPDATE 1
```

Con el mismo token (si no venció) `/me` vuelve a responder `200`:

```bash
curl -s -w ' %{http_code}\n' http://localhost:3000/api/auth/me \
  -H "Authorization: Bearer $DOCTOR_TOKEN"
```

```text
{"data":{"id":2,"name":"Doctor Hospital","email":"doctor@hospital.local","role":"DOCTOR"}} 200
```

Un usuario borrado da el mismo `401` que uno inactivo; los tests automatizados lo cubren sin tocar tu base de desarrollo.

### 6. Desde Postman

La carpeta `Auth` de `docs/postman/Hospital-API.postman_collection.json` ejecuta `Login as admin` (guarda `data.accessToken` en la variable de colección `accessToken`) y luego `Get authenticated user` con `Authorization: Bearer {{accessToken}}`, comprobando `200` y las claves `id`, `name`, `email`, `role`.

## Tests automatizados

```bash
npm test
```

Corre contra la base aislada `hospital_test` (nunca contra `hospitaldb`) y necesita `JWT_SECRET` en `.env.test`. Resultado esperado: `131` tests, `0` fallos.

`test/auth-me.test.js` (todo por HTTP, comprobando el cuerpo exacto):

- Token válido de `ADMIN`, `DOCTOR` y `RECEPTIONIST` → `200` con exactamente `id`, `name`, `email`, `role` del usuario, sin `password` ni `isActive`.
- Rol cambiado en la base después de emitido el token → `/me` muestra el rol de la base.
- Sin cabecera `Authorization` → `401 UNAUTHENTICATED` (`Authentication token is required`).
- Token vencido, firmado con otro secreto, con `iss` o `aud` incorrectos, firmado con `HS512`, con `alg: none`, alterado o mal formado → `401 INVALID_TOKEN`.
- Usuario borrado (`DELETE /api/users/:id`) o desactivado (`isActive = false`) después de emitido el token → `401 UNAUTHENTICATED` (`Authenticated user no longer active`).
- Token firmado correctamente con un `sub` inexistente (`"999999"`), no numérico (`"abc"`, `""`), no positivo (`"0"`, `"-1"`), decimal (`"1.5"`) o fuera del rango `INTEGER` (`"99999999999"`) → `401 UNAUTHENTICATED`, nunca `500`.
