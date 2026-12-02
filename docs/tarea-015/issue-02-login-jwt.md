# Issue #2 — Login: emitir Access Token JWT en `POST /api/auth/login`

> Tarea 015 — Autenticación y autorización en Hospital API. Issue: [#2](https://github.com/aduartekopiustech/node-fullstack-clase-09/issues/2) · Rama: `feat/2-jwt-login`.

---

## Qué se hizo

- **Access Token JWT en el login.** `POST /api/auth/login` ya no devuelve el usuario: con credenciales válidas responde `200` con un token firmado, respetando la convención `{ data }` del proyecto:

  ```json
  { "data": { "accessToken": "<jwt>", "tokenType": "Bearer", "expiresIn": 900 } }
  ```

- **`src/utils/jwt.js` (nuevo).** `issueAccessToken(user)` firma con `HS256` un payload liviano: `sub` (id del usuario como string) y `role`, más `iss: "hospital-api"`, `aud: "hospital-clients"`, `iat` y `exp` (15 minutos). Exporta las constantes `JWT_ALGORITHM`, `JWT_ISSUER`, `JWT_AUDIENCE` y `ACCESS_TOKEN_EXPIRES_IN` (`900` segundos) para que el middleware de autenticación del issue #3 verifique con los mismos valores.
- **`JWT_SECRET` obligatorio.** El servidor falla al arrancar si falta o si tiene menos de 32 caracteres, antes de conectarse a la base. La lectura de variables obligatorias (`required`) pasó de `src/config/database.js` a `src/config/env.js`, que ahora usan tanto la base (`DB_NAME`, `DB_USER`, `DB_PASSWORD`) como el JWT.
- **Usuario inactivo = credenciales inválidas.** Un usuario con `isActive = false` recibe el mismo `401 INVALID_CREDENTIALS` que un email inexistente o una contraseña incorrecta.
- **Sin enumeración por tiempo.** Si el email no existe, igual se ejecuta un `bcrypt.compare` contra un hash ficticio del mismo costo (`12`), y `isActive` se revisa después del compare: los tres casos de `401` tardan aproximadamente lo mismo.
- **Se instaló `jsonwebtoken`** (`^9.0.3`).

## Archivos modificados

- `package.json`, `package-lock.json`: dependencia `jsonwebtoken`.
- `src/utils/jwt.js` (nuevo): `issueAccessToken()` y constantes del token.
- `src/config/env.js` (nuevo): `required()` (movido desde `database.js`) y `requiredJwtSecret()` con el mínimo de 32 caracteres.
- `src/config/database.js`: importa `required()` desde `env.js` (mismo comportamiento y mensaje).
- `src/server.js`: valida `JWT_SECRET` antes de `connectDatabase()`.
- `src/controllers/auth.controller.js`: responde el token, rechaza usuarios inactivos y compara contra un hash ficticio cuando el email no existe.
- `test/auth-login.test.js` (nuevo): tests del login y del arranque sin `JWT_SECRET`.
- `docs/guia-ejecucion.md`: `JWT_SECRET` en el paso de configuración, en la tabla de variables, en el alcance de los tests y en el checklist.

## Decisiones

- **El mensaje del `401` no cambia.** Se mantiene `{"error":{"code":"INVALID_CREDENTIALS","message":"Invalid credentials"}}` (el README muestra `Invalid email or password` como ejemplo, pero el contrato vigente del proyecto ya usaba `Invalid credentials`).
- **`expiresIn` como número (`900`) en un solo lugar.** El token se firma con `expiresIn: 900` (equivalente a `"15m"`) y la respuesta devuelve la misma constante, así `exp - iat` nunca se desfasa de lo que recibe el cliente.
- **Mínimo de 32 caracteres para `JWT_SECRET`.** `HS256` usa una clave de 256 bits; un secreto corto se puede adivinar por fuerza bruta a partir de un token capturado. El mensaje de error es explícito (`JWT_SECRET must be at least 32 characters long`).
- **La validación del secreto vive en `server.js`** (dentro de `main()`), así el error sale con el mismo formato `Failed to start server: ...` y sin intentar conectarse a la base. `issueAccessToken()` también lo valida al firmar: si alguien monta la app sin secreto, el login responde `500` genérico (sin filtrar el motivo) en lugar de firmar con un secreto vacío.
- **Hash ficticio constante.** Es un hash bcrypt de costo 12 de un valor aleatorio descartado, fijo en el código. Así ningún request paga un hash extra (ni siquiera el primero) y la respuesta para un email inexistente tarda lo mismo que para una contraseña incorrecta. (Ajuste posterior a la revisión: la primera versión lo calculaba en el primer login y eso dejaba una señal de tiempo.)
- **Logs.** El login solo ejecuta un `SELECT ... WHERE email = ...`: con `DB_LOGGING=true` el SQL muestra el nombre de la columna `password` pero nunca la contraseña enviada ni el hash guardado (los valores de las filas no se loguean). El `401` no escribe nada en consola. Un test lo verifica capturando el logging de Sequelize y `console.*`.
- **OpenAPI y Postman sin cambios.** Ni `docs/openapi.yaml` ni la colección de Postman documentan hoy `POST /api/auth/login`, así que no había respuesta vieja que actualizar. Documentar el endpoint junto con `bearerAuth` queda para el issue #6.

## Cómo probarlo manualmente

Requisitos: contenedor `hospitaldb` arriba (`docker compose up -d --wait`), `.env` configurado con `JWT_SECRET` (ver [`docs/guia-ejecucion.md`](../guia-ejecucion.md)) y los usuarios de prueba sembrados (`npm run db:seed` o `npm run db:reset`).

### 1. Generar `JWT_SECRET` y levantar el servidor

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Copia el valor en `.env` como `JWT_SECRET=<valor>` (y otro distinto en `.env.test`). Luego:

```bash
npm run dev
```

```text
Database connection established → hospitaldb
Server is running on http://localhost:3000
```

### 2. Login válido → `200` con el token

```bash
curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@hospital.local","password":"Admin123!"}'
```

```text
{"data":{"accessToken":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIiwicm9sZSI6IkFETUlOIiwiaWF0IjoxNzk2MTI5MzgxLCJleHAiOjE3OTYxMzAyODEsImF1ZCI6Imhvc3BpdGFsLWNsaWVudHMiLCJpc3MiOiJob3NwaXRhbC1hcGkifQ.hwD9uwUmfqCbdIZf82K7VJjjdpL4guFCQfTuCe46SBk","tokenType":"Bearer","expiresIn":900}} 200
```

El token cambia en cada login (`iat`/`exp`) y su firma depende de tu `JWT_SECRET`. La respuesta no incluye datos del usuario ni `password`.

### 3. Decodificar el payload (Base64URL)

Guarda el token en una variable y decodifica sus dos primeros segmentos con Node (el mismo snippet del README §3):

```bash
TOKEN=$(curl -s -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@hospital.local","password":"Admin123!"}' \
  | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).data.accessToken))')

TOKEN=$TOKEN node -e '
const accessToken = process.env.TOKEN;
const [headerSegment, payloadSegment] = accessToken.split(".");
console.log(JSON.parse(Buffer.from(headerSegment, "base64url").toString("utf8")));
console.log(JSON.parse(Buffer.from(payloadSegment, "base64url").toString("utf8")));
'
```

```text
{ alg: 'HS256', typ: 'JWT' }
{
  sub: '1',
  role: 'ADMIN',
  iat: 1796129381,
  exp: 1796130281,
  aud: 'hospital-clients',
  iss: 'hospital-api'
}
```

- `sub` es el id del usuario **como string** y `role` su rol.
- `exp - iat = 900` (15 minutos).
- No hay `password`, hash, `email` ni `name`: el payload es legible por cualquiera (está codificado, no cifrado).

También puedes pegar el token en [jwt.io](https://jwt.io): verás el mismo header y payload sin ingresar clave; con tu `JWT_SECRET` en **Verify Signature** mostrará **Signature Verified**.

### 4. Contraseña incorrecta → `401`

```bash
curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@hospital.local","password":"WrongPassword1!"}'
```

```text
{"error":{"code":"INVALID_CREDENTIALS","message":"Invalid credentials"}} 401
```

### 5. Email inexistente → el mismo `401`

```bash
curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"ghost@hospital.local","password":"Admin123!"}'
```

```text
{"error":{"code":"INVALID_CREDENTIALS","message":"Invalid credentials"}} 401
```

### 6. Usuario inactivo → el mismo `401`

Desactiva temporalmente a la recepcionista desde PostgreSQL:

```bash
docker exec hospitaldb psql -U postgres -d hospitaldb -c "UPDATE users SET is_active = false WHERE email = 'receptionist@hospital.local';"
```

```bash
curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"receptionist@hospital.local","password":"Receptionist123!"}'
```

```text
{"error":{"code":"INVALID_CREDENTIALS","message":"Invalid credentials"}} 401
```

La contraseña es correcta, pero el usuario está inactivo: la respuesta es **idéntica** a los pasos 4 y 5, así que no revela qué cuentas existen ni cuáles están desactivadas. Vuelve a activarla:

```bash
docker exec hospitaldb psql -U postgres -d hospitaldb -c "UPDATE users SET is_active = true WHERE email = 'receptionist@hospital.local';"
```

### 7. Campos faltantes → `400` (sin cambios)

```bash
curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' -d '{}'
```

```text
{"error":{"code":"VALIDATION_ERROR","message":"Invalid request body","details":["email is a required field","password is a required field"]}} 400
```

### 8. Sin `JWT_SECRET` el servidor no arranca

Comenta la línea `JWT_SECRET` en `.env` (o déjala vacía) y ejecuta:

```bash
npm start
```

```text
Failed to start server: Missing required environment variable: JWT_SECRET
```

El proceso termina con código `1` sin conectarse a la base. Con un secreto de menos de 32 caracteres (por ejemplo `JWT_SECRET=short`):

```text
Failed to start server: JWT_SECRET must be at least 32 characters long
```

Restaura el valor de `JWT_SECRET` al terminar.

## Tests automatizados

```bash
npm test
```

Corre contra la base aislada `hospital_test` (nunca contra `hospitaldb`) y necesita `JWT_SECRET` en `.env.test`. Resultado esperado: `89` tests, `0` fallos.

`test/auth-login.test.js`:

- Login válido → `200` con exactamente `{ data: { accessToken, tokenType: "Bearer", expiresIn: 900 } }`.
- El token es `HS256`, verifica con `JWT_SECRET` + `iss` + `aud`, contiene exactamente `sub` (id como string), `role`, `iss`, `aud`, `iat` y `exp` con `exp - iat = 900`, y no incluye `password`, hash, `email` ni `name`.
- Email inexistente, contraseña incorrecta y usuario inactivo (desactivado con el modelo) → `401` con cuerpo **byte a byte idéntico**; el usuario inactivo no se modifica.
- Ninguna respuesta de login contiene `password`, la contraseña enviada ni el hash.
- Con el logging SQL de Sequelize activado, ningún log del login contiene la contraseña ni el hash.
- `POST /api/auth/login` sin campos sigue respondiendo `400 VALIDATION_ERROR`.
- `node src/server.js` con un entorno explícito (sin `.env`) termina con código `1` y el mensaje exacto si falta `JWT_SECRET` o si tiene menos de 32 caracteres.
