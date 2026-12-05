# Issue #8 — Refresh Token con rotación y logout

> Tarea 015 — Autenticación y autorización en Hospital API. Issue: [#8](https://github.com/aduartekopiustech/node-fullstack-clase-09/issues/8) · Rama: `feat/8-refresh-token`.

---

## Qué se hizo

Con un Access Token de 15 minutos, el usuario tendría que loguearse cada 15 minutos. Este issue agrega el segundo token del desafío del README §7: un **refresh token opaco** que vive 7 días, se guarda **solo como hash** en la base y se canjea por un par nuevo en `POST /api/auth/refresh`, con **rotación** y **detección de reuso**.

| Característica      | Access Token                                              | Refresh Token                                                        |
| ------------------- | --------------------------------------------------------- | -------------------------------------------------------------------- |
| **Propósito**       | Autorizar las llamadas a la API (`Authorization: Bearer`) | Obtener un par nuevo cuando el access token vence                    |
| **Formato**         | JWT firmado (`HS256`, `iss`, `aud`)                        | Opaco: `crypto.randomBytes(48).toString("base64url")` (64 caracteres) |
| **Duración**        | 900 s (15 minutos)                                        | 7 días por defecto (`REFRESH_TOKEN_TTL_DAYS`)                         |
| **Validación**      | _Stateless_: firma y claims                                | _Stateful_: se busca el **hash SHA-256** en `refresh_tokens`          |
| **Se envía en**     | Header `Authorization: Bearer <token>`                    | **Body JSON** de `/api/auth/refresh` y `/api/auth/logout`             |
| **Se guarda**       | Nada (no hay tabla de sesiones)                           | `token_hash`, `expires_at`, `revoked_at`                              |

En detalle:

- **Modelo y tabla `refresh_tokens`** (`src/models/refresh-token.model.js`): `id`, `user_id` (FK a `users`, **`ON DELETE CASCADE`**), `token_hash` (`varchar(64)`, único, `SHA-256` hexadecimal), `expires_at` (`TIMESTAMPTZ NOT NULL`), `revoked_at` (`TIMESTAMPTZ NULL`) y `created_at` / `updated_at`. La asociación va en los dos lados de `src/models/index.js` (`User.hasMany(..., as: "refreshTokens")` / `RefreshToken.belongsTo(..., as: "user")`).
- **`POST /api/auth/login`**: la respuesta ahora es `{ data: { accessToken, tokenType: "Bearer", expiresIn: 900, refreshToken, refreshExpiresIn } }`. El refresh token se genera en ese momento y su hash se inserta en la misma petición. `refreshExpiresIn` está en **segundos** (604800 = 7 días), igual que `expiresIn`. Los logins fallidos no cambian (mismo `401 INVALID_CREDENTIALS`).
- **`POST /api/auth/refresh`** (público, body `{ refreshToken }`):
  - El DTO de Yup exige `refreshToken` y rechaza campos desconocidos → `400 VALIDATION_ERROR`.
  - En una **transacción** y con `SELECT ... FOR UPDATE` sobre la fila del token: si no existe, venció o el usuario ya no existe / está inactivo → `401 INVALID_REFRESH_TOKEN` (`Invalid or expired refresh token`).
  - Si el token **ya estaba revocado** (reuso de uno rotado o deslogueado) → revoca **todas** las sesiones activas del usuario (`revoked_at = now`), **comitea** esa revocación y responde el mismo `401`.
  - Si es válido → marca `revoked_at` en el usado, inserta el nuevo y devuelve `200` con el mismo cuerpo que el login (access token nuevo + refresh token nuevo).
- **`POST /api/auth/logout`** (público, body `{ refreshToken }`): marca `revoked_at = now` si el token existe y está activo, y responde **`204` sin cuerpo** en todos los casos (inexistente, ya revocado o propio). Idempotente y sin oráculo. Body inválido → `400 VALIDATION_ERROR`. Solo revoca el token enviado: las demás sesiones del usuario siguen vivas.
- **Configuración**: `REFRESH_TOKEN_TTL_DAYS` (opcional, entero positivo, por defecto `7`) cambia la vida del refresh token. Un valor inválido hace que el servidor **no arranque** (`Failed to start server: REFRESH_TOKEN_TTL_DAYS must be a positive integer`), igual que `LOGIN_RATE_LIMIT_*`.
- **OpenAPI**: `docs/openapi.yaml` documenta el par de tokens en el `200` del login, y las dos operaciones nuevas (`security: []`, schema `RefreshTokenInput`, respuestas `200`/`204`/`400`/`401` con ejemplos exactos, incluida la respuesta compartida `InvalidRefreshToken`).
- **Postman**: la carpeta `Auth` guarda `refreshToken` en `Login as admin` y suma `Refresh token` (rota el par y guarda los dos tokens nuevos) y `Logout` (`204`), ambas `No Auth`. La colección pasa de 70 a 72 solicitudes.
- **Rate limit**: `POST /api/auth/refresh` y `POST /api/auth/logout` **no** llevan limitador (ver Decisiones).

## Archivos modificados

- `src/models/refresh-token.model.js` (nuevo): modelo `RefreshToken` (`refresh_tokens`).
- `src/models/index.js`: asociación `User` ↔ `RefreshToken` (los dos lados, `onDelete: "CASCADE"`) y export de `RefreshToken`. `scripts/sync.js` importa este archivo, así que `npm run db:reset` / `npm run db:sync` crean la tabla sin tocar scripts.
- `src/config/refresh-token.js` (nuevo): TTL por defecto (7 días), lectura y validación de `REFRESH_TOKEN_TTL_DAYS`.
- `src/utils/refresh-token.js` (nuevo): `generateRefreshToken()`, `hashRefreshToken()` (SHA-256 hex) y `refreshTokenExpiresAt()`.
- `src/dtos/refresh-token.dto.js` (nuevo): `refreshTokenDto` para `/refresh` y `/logout`.
- `src/controllers/auth.controller.js`: `login` emite el par, `issueRefreshToken`, `tokenPair`, `refresh` (transacción + `FOR UPDATE` + detección de reuso) y `logout` (idempotente).
- `src/routes/auth.routes.js`: `POST /refresh` y `POST /logout` públicos, después de `validateBody(refreshTokenDto)`.
- `src/server.js`: valida `REFRESH_TOKEN_TTL_DAYS` al arrancar (fallo rápido, antes de conectar la base).
- `test/auth-refresh.test.js` (nuevo): 14 casos del issue (ver Tests automatizados).
- `test/auth-login.test.js`: el test del cuerpo del login ahora espera las 5 claves.
- `test/openapi.test.js`: `PUBLIC_OPERATIONS` incluye `/refresh` y `/logout`, y se verifica que ambas estén documentadas.
- `test/setup.js`: `resetTables()` agrega `refresh_tokens` al `TRUNCATE`.
- `docs/openapi.yaml`: `AccessToken` con `refreshToken` / `refreshExpiresIn`, schema `RefreshTokenInput`, paths `/api/auth/refresh` y `/api/auth/logout`, respuesta `InvalidRefreshToken`, tag `Auth` y descripción general actualizadas.
- `docs/postman/Hospital-API.postman_collection.json`: variable `refreshToken`, login guarda el par, requests `Refresh token` y `Logout`.
- `README.md`: §8 (flujo con refresh/logout, variable nueva, tabla de 38 operaciones, código `INVALID_REFRESH_TOKEN`), §9 y §10 (conteos) y §11 (entidad `REFRESH_TOKENS` y relación con `USERS`).
- `docs/guia-ejecucion.md`: variable `REFRESH_TOKEN_TTL_DAYS`, pasos de refresh/logout con `curl`, conteos (38 operaciones, 72 requests, 325 tests), bullet de `test/auth-refresh.test.js` y checklist.
- `CLAUDE.md`: una línea con las reglas del refresh token (hash, rotación, reuso revoca todo, CASCADE).
- `docs/tarea-015/issue-08-refresh-token.md` (este archivo).

## Decisiones

- **Transporte en el body del JSON (decisión del usuario, L20).** El refresh token viaja en `data.refreshToken` del login y se manda en el body de `/refresh` y `/logout`. La alternativa recomendada por el README era una cookie `HttpOnly; Secure; SameSite=Strict`, que el JavaScript de la página no puede leer (mitiga XSS) y que el navegador envía sola. Se eligió el body porque la API es consumida por clientes no navegador (Swagger UI, Postman/Newman, `curl`, un futuro front en otro origen): con cookies haría falta `credentials: "include"`, CORS con origen explícito y `SameSite=None; Secure` para orígenes cruzados, y todo el flujo se vuelve dependiente del navegador. **Costo asumido:** el cliente guarda el refresh token donde pueda leerlo (localStorage/memoria), así que un XSS podría robarlo; se compensa con la rotación, la detección de reuso y la revocación total. La decisión está documentada en el contrato y en el README.
- **SHA-256 en lugar de bcrypt para el hash.** El refresh token son 48 bytes aleatorios (384 bits): no hay diccionario ni fuerza bruta posible, así que no hace falta el costo de bcrypt. Además el hash se calcula en **cada** refresh para **buscar** la fila por `token_hash` (columna única): con bcrypt habría que recorrer todas las filas comparando una por una, porque un hash salteado no se puede indexar. El token opaco no se puede adivinar; bcrypt solo aporta lentitud.
- **`ON DELETE CASCADE` en `refresh_tokens`.** Es la única FK del esquema con CASCADE. Un refresh token no es un dato clínico que deba sobrevivir: es una **credencial**. Con `RESTRICT` (el criterio del resto del modelo) no se podría borrar ningún usuario que se hubiera logueado, y una sesión huérfana seguiría siendo válida. Borrar el usuario cierra sus sesiones.
- **Transacción + `FOR UPDATE`.** Sin lock, dos refreshes simultáneos con el mismo token podrían leer los dos `revoked_at = null` y emitir **dos pares válidos** a partir de una sola sesión. Con `lock: transaction.LOCK.UPDATE` la segunda petición espera, ve el `revoked_at` que escribió la primera y entra por la rama de reuso (una sola gana). La rotación entera (revocar el usado + insertar el nuevo) es un único commit: nunca quedan dos tokens activos.
- **La revocación por reuso se comitea aunque la respuesta sea `401`.** El controlador **no** lanza la excepción dentro de la transacción (un `throw` haría rollback y perdería la revocación): devuelve `{ status: "invalid" }`, la transacción comitea y el `401` se lanza afuera. Es el punto central de la respuesta al robo de token.
- **`logout` idempotente y sin oráculo.** Responde `204` siempre, exista o no el token, esté activo o ya revocado, y **sin** detección de reuso: si el logout revocara todas las sesiones al recibir un token revocado, el endpoint se convertiría en una forma de cerrar sesiones ajenas y en un oráculo (`204` con efectos distintos según el token). La detección de reuso vive solo en `/refresh`.
- **Sin limitador en `/refresh` ni en `/logout`.** No son un vector de fuerza bruta: el token tiene 384 bits de entropía y no se puede adivinar, y cada intento de `/refresh` ya exige una sesión válida que consume. Agregar un limitador por IP duplicaría la configuración de `express-rate-limit` sin cambiar el riesgo real. Si en el futuro se quiere frenar el abuso de un token robado, la herramienta correcta es la revocación, no el límite de intentos.
- **DTO `strict()`.** Yup convierte números y booleanos a string (`42` → `"42"`) y, con un objeto en el campo, `trim()` lanzaba un `TypeError` que `validateBody` no reconoce como `ValidationError` y terminaba en `500 INTERNAL_ERROR` en una ruta pública. Con `.strict()` el tipo se valida sin castear: cualquier valor que no sea string (o su ausencia) es `400 VALIDATION_ERROR`.
- **TTL en segundos en la respuesta.** `refreshExpiresIn` sigue la unidad de `expiresIn` (segundos), no días, para que el cliente use la misma aritmética con los dos tokens.

## Cómo probarlo manualmente

Requisitos: contenedor `hospitaldb` arriba (`docker compose up -d --wait`), `.env` con `JWT_SECRET` (ver [`docs/guia-ejecucion.md`](../guia-ejecucion.md)), esquema creado y usuarios sembrados con `npm run db:reset` (borra datos y crea `refresh_tokens`), y el servidor corriendo (`npm run dev`).

### 1. Login: guardar el access token y el refresh token

```bash
LOGIN=$(curl -s -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@hospital.local","password":"Admin123!"}')

echo "$LOGIN"
# {"data":{"accessToken":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...","tokenType":"Bearer","expiresIn":900,"refreshToken":"fXmEXPaRvKQZv4UqKTIbyvCbehPNbEWjJsQ6jEZK6LeaC2PJAPPGHe0WIAwv4PE-","refreshExpiresIn":604800}}

TOKEN=$(echo "$LOGIN" | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).data.accessToken))')
REFRESH=$(echo "$LOGIN" | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).data.refreshToken))')
```

`refreshToken` tiene 64 caracteres y **no** es un JWT (no tiene puntos): es opaco. `refreshExpiresIn: 604800` son 7 días en segundos.

### 2. Renovar el par: rotación

```bash
ROTATED=$(curl -s -X POST http://localhost:3000/api/auth/refresh \
  -H 'Content-Type: application/json' \
  -d "{\"refreshToken\":\"$REFRESH\"}")

echo "$ROTATED"
# {"data":{"accessToken":"eyJ...","tokenType":"Bearer","expiresIn":900,"refreshToken":"5NdWjpzvSUzH4wIwwBTpPkYs1lz3g7v82pNuJRAlaP2rWwghglTYEXrNEJqhaPic","refreshExpiresIn":604800}}

NEW_REFRESH=$(echo "$ROTATED" | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).data.refreshToken))')
```

El `refreshToken` es distinto del anterior: el usado quedó revocado en la misma transacción en la que nació el nuevo. El `accessToken` es un JWT nuevo (si el refresh ocurre dentro del mismo segundo que el login, la firma HS256 sale idéntica byte a byte porque los claims son los mismos; sigue siendo válido).

### 3. Reusar el token viejo: `401` y revocación de todas las sesiones

```bash
curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/auth/refresh \
  -H 'Content-Type: application/json' \
  -d "{\"refreshToken\":\"$REFRESH\"}"
# {"error":{"code":"INVALID_REFRESH_TOKEN","message":"Invalid or expired refresh token"}} 401

# El par recién emitido TAMPOCO sirve: se revocaron todas las sesiones del usuario.
curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/auth/refresh \
  -H 'Content-Type: application/json' \
  -d "{\"refreshToken\":\"$NEW_REFRESH\"}"
# {"error":{"code":"INVALID_REFRESH_TOKEN","message":"Invalid or expired refresh token"}} 401
```

### 4. Login nuevo, logout `204` y refresh con el token deslogueado

```bash
REFRESH=$(curl -s -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@hospital.local","password":"Admin123!"}' \
  | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).data.refreshToken))')

curl -s -i -X POST http://localhost:3000/api/auth/logout \
  -H 'Content-Type: application/json' \
  -d "{\"refreshToken\":\"$REFRESH\"}" | head -3
# HTTP/1.1 204 No Content
# (sin Content-Type ni cuerpo)

curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/auth/refresh \
  -H 'Content-Type: application/json' \
  -d "{\"refreshToken\":\"$REFRESH\"}"
# {"error":{"code":"INVALID_REFRESH_TOKEN","message":"Invalid or expired refresh token"}} 401
```

Idempotencia y tokens inexistentes (siempre `204`):

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://localhost:3000/api/auth/logout \
  -H 'Content-Type: application/json' -d "{\"refreshToken\":\"$REFRESH\"}"
# 204

curl -s -o /dev/null -w '%{http_code}\n' -X POST http://localhost:3000/api/auth/logout \
  -H 'Content-Type: application/json' -d '{"refreshToken":"un-token-que-nunca-existio"}'
# 204
```

### 5. Bodies inválidos → `400 VALIDATION_ERROR`

```bash
curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/auth/refresh \
  -H 'Content-Type: application/json' -d '{}'
# {"error":{"code":"VALIDATION_ERROR","message":"Invalid request body","details":["refreshToken is a required field"]}} 400

curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/auth/logout \
  -H 'Content-Type: application/json' -d '{"refreshToken":"x","extra":"y"}'
# {"error":{"code":"VALIDATION_ERROR","message":"Invalid request body","details":["Unknown fields are not allowed"]}} 400
```

### 6. Solo se guarda el hash (psql)

```bash
docker exec -it hospitaldb psql -U postgres -d hospitaldb \
  -c 'SELECT id, user_id, left(token_hash, 12), expires_at, revoked_at FROM refresh_tokens;'
```

Salida esperada (los valores cambian; `token_hash` son 64 caracteres hexadecimales y **el token nunca aparece**):

```text
 id | user_id |    left    |         expires_at         |         revoked_at
----+---------+------------+----------------------------+----------------------------
  1 |       1 | 99b024af68 | 2026-12-12 17:27:44.564+00 | 2026-12-05 17:27:44.575+00
  2 |       1 | b58eda0099 | 2026-12-12 17:27:44.577+00 | 2026-12-05 17:27:44.582+00
  3 |       1 | 5fd2a4e259 | 2026-12-12 17:27:44.844+00 | 2026-12-05 17:27:44.848+00
(3 rows)
```

`expires_at` de las filas 1 y 2 está 7 días después de su `created_at`; la fila 2 nació en el refresh y su `revoked_at` se llenó con el reuso de la fila 1. `revoked_at` en `NULL` significa **sesión activa**. Si no ves la tabla, falta `npm run db:reset` (o `npm run db:sync`): `sync` la crea a partir del modelo.

### 7. Vencimiento y TTL configurable

- **Vencido**: `UPDATE refresh_tokens SET expires_at = now() - interval '1 minute' WHERE revoked_at IS NULL;` y después `POST /api/auth/refresh` con ese token → `401 INVALID_REFRESH_TOKEN`.
- **TTL propio**: `REFRESH_TOKEN_TTL_DAYS=1 npm run dev` → el login devuelve `refreshExpiresIn: 86400` y la fila vence en un día. Con `REFRESH_TOKEN_TTL_DAYS=abc npm run dev` el servidor no arranca:

  ```text
  Failed to start server: REFRESH_TOKEN_TTL_DAYS must be a positive integer
  ```

## Qué quedó verificado y qué falta verificar a mano

- **Verificado durante el desarrollo** (prueba descartable con `node:test` sobre `createApp()` contra `hospital_test`, ejecutando el mismo flujo de arriba; no forma parte de la suite): las claves y el cuerpo exacto del `200` del login y del refresh (`refreshToken` de 64 caracteres y `refreshExpiresIn: 604800`), el `401 INVALID_REFRESH_TOKEN` del reuso y del par nuevo después del reuso, el `204` **sin** `Content-Type` ni cuerpo del logout, el `401` del refresh después del logout, el `204` repetido y con un token inexistente, los `400 VALIDATION_ERROR` con `details` (`refreshToken is a required field`, `Unknown fields are not allowed`) y el estado de `refresh_tokens` (hash truncado, `expires_at`, `revoked_at`).
- **Pendiente de verificar a mano** (requiere la base de desarrollo `hospitaldb`, que los tests no tocan): los comandos de la sección 6 (salida de `psql`) y el arranque con `REFRESH_TOKEN_TTL_DAYS` inválido sobre `npm run dev` (el fallo rápido sí está cubierto por tests con `src/server.js` en un proceso aparte).

## Tests automatizados

```bash
npm test
```

Corre contra la base aislada `hospital_test` (nunca contra `hospitaldb`) y necesita `JWT_SECRET` en `.env.test`. Resultado esperado: **325 tests**, `0` fallos.

`test/auth-refresh.test.js` (14 casos, vía HTTP; el estado guardado se lee con SQL crudo para ver **todas** las columnas):

- El login agrega `refreshToken` (string opaco de 64 caracteres que `jwt.decode` no puede leer ni `jwt.verify` validar) y `refreshExpiresIn: 604800`; la fila guarda `sha256(token)` en hexadecimal, `revoked_at` nulo y **ninguna columna contiene el token en claro** (se recorren todas las columnas de todas las filas). El hash nunca se devuelve como si fuera el token.
- Refresh válido: `200` con el par nuevo, el `accessToken` nuevo autentica en `GET /api/auth/me`, el token usado queda con `revoked_at` y volver a mandarlo da `401 INVALID_REFRESH_TOKEN`.
- Reuso de un token rotado: `401` y **todas** las filas del usuario quedan revocadas; el par recién emitido y la sesión de otro dispositivo también dejan de servir (la revocación se comitea).
- Token inexistente, vencido (con `expiresAt` movido al pasado a través del modelo) y usuario inactivo → el mismo `401 INVALID_REFRESH_TOKEN`.
- Usuario borrado: sus filas desaparecen (`ON DELETE CASCADE`) y refresh → `401`.
- `logout`: `204` sin cuerpo, ese token deja de servir, repetir el logout da `204`, un token inexistente también `204` y la otra sesión del usuario sigue funcionando.
- Bodies inválidos (`{}`, `""`, `"   "`, campo desconocido, campo con otro nombre) → `400 VALIDATION_ERROR` en `/refresh` y `/logout`.
- Dos refresh simultáneos con el mismo token → exactamente un `200` y un `401`; la base queda con dos filas (original + una sola rotación).
- Tres rotaciones seguidas dejan 4 filas con una sola activa.
- `REFRESH_TOKEN_TTL_DAYS`: por defecto 604800 s con `expires_at` a 7 días; con `1` → 86400 s.
- `src/server.js` con `REFRESH_TOKEN_TTL_DAYS` inválido (`abc`, `0`, `-5`, `1.5`, `7d`, `" "`) termina con código `1` y `Failed to start server: REFRESH_TOKEN_TTL_DAYS must be a positive integer`, sin llegar a escuchar.

`test/openapi.test.js` además verifica que `/api/auth/refresh` (mismo schema de respuesta que el login y `401 INVALID_REFRESH_TOKEN`) y `/api/auth/logout` (`204` sin cuerpo) estén documentadas como públicas, y que el `200` del login declare las cinco claves.
