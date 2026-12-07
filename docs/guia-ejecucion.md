# Guía de ejecución, Swagger UI, Postman y tests — Hospital API

Esta guía reúne los pasos operativos para levantar **Hospital API** desde cero, consultar y probar su contrato interactivo en **Swagger UI**, ejecutar la colección automatizada de **Postman / Newman** y correr la suite de integración con **`npm test`**.

---

## 1. Plan de ejecución desde cero (camino rápido)

### Requisitos previos

- **Node.js** con soporte nativo para ES Modules, `--watch`, `node:test` y `--env-file` (Node.js 22 LTS o superior).
- **Docker** y **Docker Compose** (levanta PostgreSQL `16.15` en el contenedor `hospitaldb`).

### Paso a paso

1. **Crear los archivos locales de entorno** a partir de las plantillas versionadas (sin secretos reales en el repositorio):

   ```bash
   cp .env.example .env
   cp .env.test.example .env.test
   ```

   Definir la misma contraseña local de PostgreSQL en `DB_PASSWORD` dentro de `.env` y `.env.test` antes de iniciar el contenedor por primera vez.

   Definir también `JWT_SECRET` en `.env` y en `.env.test` con un valor aleatorio **distinto** en cada archivo (mínimo 32 caracteres). Para generar uno:

   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
   ```

   Sin `JWT_SECRET` (o con menos de 32 caracteres) el servidor no arranca y termina con código `1`:

   ```text
   Failed to start server: Missing required environment variable: JWT_SECRET
   ```

   Opcional: `REFRESH_TOKEN_TTL_DAYS` define la duración del refresh token en días (entero positivo; por defecto `7`). Si el valor no es un entero positivo, el servidor tampoco arranca:

   ```text
   Failed to start server: REFRESH_TOKEN_TTL_DAYS must be a positive integer
   ```

2. **Instalar dependencias, levantar PostgreSQL, inicializar la base y arrancar el servidor**:

   ```bash
   npm install && docker compose up -d --wait && npm run db:reset && npm run dev
   ```

3. **Comprobar que el servicio responde**:

   ```bash
   curl http://localhost:3000/api/health
   # {"status":"ok"}
   ```

4. **Detener el servidor de forma limpia**: presionar `Ctrl + C` (`SIGINT`). El proceso deja de aceptar conexiones HTTP, cierra el pool de Sequelize y finaliza con código `0`.

> [!WARNING]
> `npm run db:reset` ejecuta `sync({ force: true })`, **elimina todas las tablas y sus datos** en la base configurada y **recrea los tipos ENUM nativos** (`user_role`, `appointment_status`) con `DROP TYPE ... CASCADE`, antes de sembrar las 5 especialidades iniciales y los 3 usuarios de prueba. Úsalo únicamente en el arranque inicial o cuando quieras reiniciar el entorno de desarrollo. Para actualizar el esquema o sembrar el catálogo sin borrar datos existentes, utiliza `npm run db:sync` y `npm run db:seed`.

### Usuarios de prueba

`npm run db:reset` y `npm run db:seed` crean un usuario por rol, con la contraseña guardada como hash bcrypt (nunca en texto plano):

| Email                         | Contraseña         | Rol            |
| ----------------------------- | ------------------ | -------------- |
| `admin@hospital.local`        | `Admin123!`        | `ADMIN`        |
| `doctor@hospital.local`       | `Doctor123!`       | `DOCTOR`       |
| `receptionist@hospital.local` | `Receptionist123!` | `RECEPTIONIST` |

> [!CAUTION]
> Estas credenciales son **solo para desarrollo y tests**. Nunca las uses en un entorno real.

### La API exige un token Bearer

Desde el issue #5, todos los recursos (`/api/specialties`, `/api/patients`, `/api/doctors`, `/api/nurses`, `/api/appointments` y `/api/users`) exigen la cabecera `Authorization: Bearer <accessToken>`. Solo quedan públicos `GET /api/health`, `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`, `/docs` y `/openapi.yaml`.

1. Iniciar sesión con un usuario de prueba y guardar el `accessToken` (vence a los 15 minutos):

   ```bash
   TOKEN=$(curl -s -X POST http://localhost:3000/api/auth/login \
     -H 'Content-Type: application/json' \
     -d '{"email":"admin@hospital.local","password":"Admin123!"}' \
     | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).data.accessToken))')
   ```

2. Enviar el token en cada petición:

   ```bash
   curl -s http://localhost:3000/api/specialties -H "Authorization: Bearer $TOKEN"
   ```

Sin token la respuesta es `401 {"error":{"code":"UNAUTHENTICATED","message":"Authentication token is required"}}`; con un token válido de un rol que no tiene permiso, `403 {"error":{"code":"FORBIDDEN","message":"Insufficient permissions"}}`. Un token alterado o vencido da `401 INVALID_TOKEN`. El header `x-user-role` no otorga ningún permiso.

3. El login también devuelve un **refresh token** opaco (7 días por defecto) para renovar el access token sin volver a escribir la contraseña. Viaja en el **body del JSON**, no en una cookie:

   ```bash
   REFRESH=$(curl -s -X POST http://localhost:3000/api/auth/login \
     -H 'Content-Type: application/json' \
     -d '{"email":"admin@hospital.local","password":"Admin123!"}' \
     | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).data.refreshToken))')

   # Renueva: rota el token (el anterior deja de servir) y devuelve un par nuevo.
   curl -s -X POST http://localhost:3000/api/auth/refresh \
     -H 'Content-Type: application/json' \
     -d "{\"refreshToken\":\"$REFRESH\"}"

   # Cierra la sesión: 204 sin cuerpo (idempotente, exista o no el token).
   curl -s -o /dev/null -w '%{http_code}\n' -X POST http://localhost:3000/api/auth/logout \
     -H 'Content-Type: application/json' \
     -d "{\"refreshToken\":\"$REFRESH\"}"
   # 204
   ```

   Errores posibles de `/refresh`: `400 VALIDATION_ERROR` si el body no trae `refreshToken` (o trae campos de más) y `401 {"error":{"code":"INVALID_REFRESH_TOKEN","message":"Invalid or expired refresh token"}}` si el token no existe, venció o fue revocado. **Reusar un token ya rotado revoca todas las sesiones del usuario.** Detalle y decisiones en [`docs/tarea-015/issue-08-refresh-token.md`](tarea-015/issue-08-refresh-token.md).

Matriz de permisos por rol (definida en `src/config/roles.js`):

| Recurso                                  | Lectura (`GET /`, `/search`, `/:id`) | `POST` / `PATCH`                                   | `DELETE` |
| ---------------------------------------- | ------------------------------------ | -------------------------------------------------- | -------- |
| `/api/specialties`                       | ADMIN, DOCTOR, RECEPTIONIST          | —                                                  | —        |
| `/api/patients`                          | ADMIN, DOCTOR, RECEPTIONIST          | ADMIN, RECEPTIONIST                                | ADMIN    |
| `/api/doctors`                           | ADMIN, DOCTOR, RECEPTIONIST          | ADMIN                                              | ADMIN    |
| `/api/nurses`                            | ADMIN, DOCTOR, RECEPTIONIST          | ADMIN                                              | ADMIN    |
| `/api/appointments`                      | ADMIN, DOCTOR, RECEPTIONIST          | ADMIN, RECEPTIONIST (incluye cancelar con `PATCH`) | ADMIN    |
| `/api/users` (incluye `PATCH /:id/role`) | ADMIN                                | ADMIN                                              | ADMIN    |

`GET /api/auth/me` acepta cualquier rol autenticado. La guía paso a paso con un token por rol está en [`docs/tarea-015/issue-05-proteger-recursos.md`](tarea-015/issue-05-proteger-recursos.md).

> [!IMPORTANT]
> Una base de desarrollo creada antes del cambio de roles conserva el tipo `user_role` con los valores viejos (`ROLE_USER`, `ROLE_ADMIN`), porque `sync({ force: true })` borra tablas pero no tipos. En ese caso `npm run db:sync` falla rápido con código `1` y este mensaje:
>
> ```text
> No se pudo sincronizar el esquema: Native enum "user_role" has values [ROLE_USER, ROLE_ADMIN] but the models expect [ADMIN, DOCTOR, RECEPTIONIST]. Run "npm run db:reset" (drops all data) to recreate it.
> ```
>
> Los datos existentes no se migran: ejecuta `npm run db:reset` (**borra todos los datos**) para recrear el tipo y sembrar los usuarios de prueba.

> [!NOTE]
> El script `docker/init/01-create-test-db.sql` crea automáticamente la base `hospital_test` **solo cuando el volumen `./postgres` se inicializa vacío**. Si el contenedor ya había sido creado antes de montar `docker/init`, crea la base de pruebas una única vez con:
>
> ```bash
> docker exec hospitaldb psql -U postgres -c "CREATE DATABASE hospital_test;"
> ```

---

## 2. Variables de entorno y persistencia

Los archivos `.env` y `.env.test` están ignorados en `.gitignore`. En el repositorio solo se versionan `.env.example` y `.env.test.example`.

| Variable      | Requerida | Ejemplo (`.env.example`) | Ejemplo (`.env.test.example`) | Propósito                                           |
| ------------- | --------- | ------------------------ | ----------------------------- | --------------------------------------------------- |
| `DB_NAME`     | Sí        | `hospitaldb`             | `hospital_test`               | Base de datos objetivo (desarrollo vs. tests)       |
| `DB_USER`     | Sí        | `postgres`               | `postgres`                    | Usuario de PostgreSQL                               |
| `DB_PASSWORD` | Sí        | `change_me`              | `change_me`                   | Contraseña local del contenedor PostgreSQL          |
| `JWT_SECRET`  | Sí        | `change_me_dev_jwt_secret_at_least_32_chars` | `change_me_test_jwt_secret_at_least_32_chars` | Secreto HS256 con el que se firman los Access Token (mínimo 32 caracteres). Generarlo con `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`; distinto en cada entorno y nunca versionado |
| `DB_HOST`     | No        | `127.0.0.1`              | `127.0.0.1`                   | Host de conexión (`127.0.0.1` por defecto)          |
| `DB_PORT`     | No        | `5432`                   | `5432`                        | Puerto expuesto por Docker (`5432` por defecto)     |
| `DB_LOGGING`  | No        | `false`                  | `false`                       | Imprime las consultas SQL de Sequelize si es `true` |
| `PORT`        | No        | `3000`                   | `3000`                        | Puerto HTTP del servidor Express                    |
| `CORS_ORIGIN` | No        | `http://localhost:5173`  | `http://localhost:5173`       | Orígenes permitidos separados por coma              |
| `LOGIN_RATE_LIMIT_MAX` | No | (sin definir → `10`) | (sin definir → `10`) | Intentos de `POST /api/auth/login` permitidos por IP en cada ventana. Entero positivo; un valor inválido hace que el servidor no arranque (`LOGIN_RATE_LIMIT_MAX must be a positive integer`) |
| `LOGIN_RATE_LIMIT_WINDOW_MS` | No | (sin definir → `900000`) | (sin definir → `900000`) | Duración de la ventana del límite de login en milisegundos (`900000` = 15 minutos). Entero positivo; mismo fallo rápido si es inválido |
| `REFRESH_TOKEN_TTL_DAYS` | No | (sin definir → `7`) | (sin definir → `7`) | Días de vida de un refresh token emitido por el login o el refresh (issue #8). Entero positivo; con un valor inválido el servidor no arranca (`REFRESH_TOKEN_TTL_DAYS must be a positive integer`) |

Los datos de PostgreSQL se almacenan en el volumen local `./postgres` montado en `/var/lib/postgresql/data`, por lo que **sobreviven tanto al reinicio del proceso Node como a la recreación del contenedor** (`docker compose up -d --force-recreate`).

---

## 3. Referencia de scripts (`package.json`)

| Comando            | Qué ejecuta                                                               | Base que utiliza         | Cuándo usarlo                                                  |
| ------------------ | ------------------------------------------------------------------------- | ------------------------ | -------------------------------------------------------------- |
| `npm run dev`      | `node --watch src/server.js`                                              | `.env` (`hospitaldb`)    | Desarrollo local con recarga automática                        |
| `npm start`        | `node src/server.js`                                                      | `.env` (`hospitaldb`)    | Ejecución estándar del servidor HTTP                           |
| `npm run db:sync`  | `node scripts/sync.js` (`ensureNativeEnums` + `sync({ alter: true })`)    | `.env` (`hospitaldb`)    | Crear o sincronizar tablas y ENUMs sin vaciar registros        |
| `npm run db:seed`  | `node scripts/seed.js` (`bulkCreate` con `ignoreDuplicates: true` + `findOrCreate` por email) | `.env` (`hospitaldb`)    | Sembrar las 5 especialidades base y los 3 usuarios de prueba de forma idempotente |
| `npm run db:bootstrap-admin` | `node scripts/bootstrap-admin.js` (valida `ADMIN_EMAIL`/`ADMIN_PASSWORD` con las reglas de la API y crea un `ADMIN` activo) | La base del entorno (`DB_*`) | Crear el primer `ADMIN` de un entorno real (producción) sin credenciales en el repo; idempotente |
| `npm run db:reset` | `node scripts/sync.js --force && node scripts/seed.js`                    | `.env` (`hospitaldb`)    | Recrear tablas y tipos ENUM desde cero y sembrar especialidades y usuarios de prueba |
| `npm test`         | `node --env-file=.env.test --test --test-concurrency=1 "test/**/*.test.js"` | `.env.test` (`hospital_test`) | Ejecutar la suite completa de tests de integración aislados |

---

## 4. Ver la documentación de Swagger UI en el navegador

La aplicación sirve directamente el contrato OpenAPI `3.2.1` (`docs/openapi.yaml`) y la interfaz interactiva basada en `swagger-ui-dist`.

### Pasos para abrir y usar Swagger UI

1. Asegúrate de tener el servidor levantado (`npm run dev` o `npm start`).
2. Abre en el navegador:
   - **Swagger UI interactivo**: [http://localhost:3000/docs](http://localhost:3000/docs)
   - **Contrato OpenAPI crudo (YAML)**: [http://localhost:3000/openapi.yaml](http://localhost:3000/openapi.yaml)
3. Las **38 operaciones** aparecen agrupadas por tags: `Health` (1), `Auth` (4: `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout` y `GET /api/auth/me`), `Users` (7, incluye `PATCH /api/users/{id}/role`), `Patients` (6), `Doctors` (6), `Nurses` (6), `Appointments` (6) y `Specialties` (2).
4. El contrato declara el esquema de seguridad `bearerAuth` (HTTP Bearer, JWT) y lo exige a nivel global: arriba a la derecha aparece el botón **Authorize** y las 34 operaciones protegidas muestran un candado. Son públicas `GET /api/health`, `POST /api/auth/login`, `POST /api/auth/refresh` y `POST /api/auth/logout` (sin candado). Cada operación protegida documenta `401` y `403` (salvo `GET /api/auth/me`, que acepta cualquier rol y solo documenta `401`) y su descripción indica qué roles la pueden llamar (`Allowed roles: ...`).
5. Para probar una operación desde el navegador:
   - Despliega el endpoint deseado (por ejemplo, `GET /api/specialties`, `POST /api/patients` o `GET /api/appointments/search`).
   - Haz clic en **Try it out**.
   - Completa los parámetros de consulta o el cuerpo JSON de ejemplo y pulsa **Execute**.
   - Revisa debajo el comando `curl` generado, el código de estado HTTP, los headers (`Location` en altas `201`) y el cuerpo de respuesta.

### Autenticarse en Swagger UI (Authorize)

Requiere los usuarios de prueba sembrados (`npm run db:seed` o `npm run db:reset`).

1. Despliega `POST /api/auth/login` (tag `Auth`), pulsa **Try it out**, deja el cuerpo de ejemplo (`admin@hospital.local` / `Admin123!`) y pulsa **Execute**. Respuesta `200`:

   ```json
   { "data": { "accessToken": "eyJhbGciOi...", "tokenType": "Bearer", "expiresIn": 900 } }
   ```

2. Copia **solo** el valor de `accessToken` (sin comillas).
3. Pulsa **Authorize** (arriba a la derecha), pega el token en el campo `Value` de `bearerAuth` **sin escribir `Bearer`** (Swagger UI agrega `Authorization: Bearer <token>` por su cuenta), pulsa **Authorize** y luego **Close**. Los candados quedan cerrados.
4. Ejecuta `GET /api/auth/me` → `200` con `{ "data": { "id": 1, "name": "Admin Hospital", "email": "admin@hospital.local", "role": "ADMIN" } }`.
5. Pulsa **Authorize** → **Logout** y ejecuta una operación protegida (por ejemplo `GET /api/patients`) → `401 {"error":{"code":"UNAUTHENTICATED","message":"Authentication token is required"}}`.
6. Repite los pasos 1-3 con `doctor@hospital.local` / `Doctor123!` y ejecuta una escritura que `DOCTOR` no puede hacer (por ejemplo `POST /api/patients` con el cuerpo de ejemplo) → `403 {"error":{"code":"FORBIDDEN","message":"Insufficient permissions"}}`.

El token vence a los 15 minutos: si una operación responde `401 INVALID_TOKEN`, repite el login y vuelve a autorizar. La guía completa, con el equivalente en `curl`, está en [`docs/tarea-015/issue-06-openapi-bearer.md`](tarea-015/issue-06-openapi-bearer.md).

### Validar el contrato OpenAPI por consola

```bash
npx @redocly/cli lint docs/openapi.yaml
```

### Endurecimiento: cabeceras de seguridad, CSP y límite de login

Desde el issue #7 la API aplica la lista mínima de endurecimiento del README §6 (OWASP API2, API4 y API8):

- **`helmet`** agrega a **todas** las respuestas (API, `/docs`, `/openapi.yaml`, errores) cabeceras como `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer` y `Cross-Origin-Opener-Policy` / `Cross-Origin-Resource-Policy: same-origin`. La cabecera `X-Powered-By` no se envía. Se ven con `curl -I http://localhost:3000/api/health`.
- **CSP compatible con Swagger UI**: se usa la política por defecto de `helmet` **sin** `upgrade-insecure-requests`. Con esa directiva, al abrir `/docs` por `http` desde otro host (por ejemplo, una IP de la LAN) el navegador pide los assets y el **Try it out** por `https` y Swagger UI no carga. Swagger solo necesita scripts del mismo origen (`script-src 'self'`), estilos inline (`style-src 'unsafe-inline'`), imágenes `data:` (`img-src 'self' data:`) y `fetch` al mismo origen (`default-src 'self'`), todo incluido en la política por defecto. Además, el inicializador de Swagger usa `validatorUrl: "none"` para no pedir el badge a `validator.swagger.io`. La política servida es:

  ```text
  default-src 'self';base-uri 'self';font-src 'self' https: data:;form-action 'self';frame-ancestors 'self';img-src 'self' data:;object-src 'none';script-src 'self';script-src-attr 'none';style-src 'self' https: 'unsafe-inline'
  ```

- **Límite de intentos de login**: `POST /api/auth/login` acepta por defecto **10 intentos cada 15 minutos por IP** (configurable con `LOGIN_RATE_LIMIT_MAX` y `LOGIN_RATE_LIMIT_WINDOW_MS`). Cuentan todos los intentos: exitosos, con credenciales incorrectas y con body inválido. Las respuestas del login traen las cabeceras `RateLimit-Policy` y `RateLimit` (draft-7); superado el límite responde `429` con `Retry-After` y el cuerpo:

  ```json
  { "error": { "code": "TOO_MANY_REQUESTS", "message": "Too many login attempts, please try again later" } }
  ```

  El resto de las rutas no tiene límite (tampoco `/api/auth/refresh` ni `/api/auth/logout`: no son fuerza bruta posible, el token tiene 384 bits). El contador vive en memoria: se reinicia al terminar la ventana o al reiniciar el servidor. Si corres la colección de Postman/Newman muchas veces seguidas (cada corrida hace un login), puedes llegar al `429`: reinicia el servidor o sube `LOGIN_RATE_LIMIT_MAX`.

La guía con los comandos y salidas esperadas está en [`docs/tarea-015/issue-07-hardening-owasp.md`](tarea-015/issue-07-hardening-owasp.md).

---

## 5. Guía para correr pruebas automatizadas en Postman y Newman

El repositorio incluye la colección completa en formato Postman v2.1 y su entorno local:

| Archivo                                           | Propósito                                                                                          |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `docs/postman/Hospital-API.postman_collection.json` | **72 solicitudes** organizadas por carpeta (`Auth`, `Health`, `Users`, `Patients`, `Specialties`, `Doctors`, `Nurses`, `Appointments`) con autenticación `Bearer {{accessToken}}` a nivel de colección, datos dinámicos, encadenamiento de IDs y limpieza final |
| `docs/postman/Local.postman_environment.json`     | Entorno `Local` con `baseUrl = http://localhost:3000`                                              |

### Preparación previa

La colección realiza peticiones HTTP reales contra el servidor local y requiere el catálogo de especialidades sembrado:

```bash
docker compose up -d --wait
npm run db:sync
npm run db:seed
npm run dev
```

### Opción A — Ejecutar en Postman Desktop (Collection Runner)

1. Abre **Postman** y pulsa **Import**.
2. Importa `docs/postman/Hospital-API.postman_collection.json` y `docs/postman/Local.postman_environment.json`.
3. En el selector de entornos (esquina superior derecha), selecciona **Local**.
4. Haz clic derecho sobre la colección **Hospital API** → **Run collection**.
5. Verifica que las carpetas mantengan su orden original y pulsa **Run Hospital API**.
6. La carpeta `Auth` corre **primero**: `Login as admin` inicia sesión como `admin@hospital.local` (usuario sembrado por `npm run db:seed`) y guarda `accessToken` y `refreshToken` en variables de colección. La colección tiene autenticación `Bearer Token` con `{{accessToken}}`, así que todas las solicitudes siguientes (incluido `GET /api/auth/me`) envían `Authorization: Bearer {{accessToken}}`; `Login as admin`, `Refresh token`, `Logout` y `Health check` están marcadas como `No Auth`. `Refresh token` rota el par (manda `{{refreshToken}}` en el body y guarda los dos tokens nuevos) y `Logout` cierra la sesión con un `204` (ese refresh token queda revocado, pero el `accessToken` de la corrida sigue siendo válido hasta que vence). Como `ADMIN` tiene permiso en toda la matriz, la corrida completa funciona con ese único token; si `Login as admin` falla (servidor apagado o usuarios sin sembrar), el resto de la colección responde `401`. Las demás solicitudes capturan sus IDs automáticamente mediante scripts (`pm.collectionVariables`), validan el camino feliz, los filtros de turnos, la cancelación y los errores `400` / `404` / `409`, y eliminan al final los registros creados en la corrida.

### Opción B — Ejecutar de forma automatizada por terminal con Newman

Con el servidor corriendo en `http://localhost:3000`, abre otra terminal y ejecuta:

```bash
npx newman run docs/postman/Hospital-API.postman_collection.json \
  -e docs/postman/Local.postman_environment.json
```

Resultado esperado: **72 requests** y **72 assertions** con `0` fallos, dejando intacto el catálogo de 5 especialidades y sin residuos de prueba.

---

## 6. Guía para ejecutar los tests automatizados (`npm test`)

La suite automatizada utiliza `node:test` y `supertest` montando `createApp()` en memoria: **no abre el puerto `3000` ni requiere tener `npm run dev` encendido**. Solo necesita el contenedor PostgreSQL arriba y el archivo `.env.test` (con `DB_NAME=hospital_test` y `JWT_SECRET`).

### Ejecutar toda la suite

```bash
docker compose up -d --wait
npm test
```

### Ejecutar un único archivo de tests

```bash
node --env-file=.env.test --test --test-concurrency=1 test/appointments.test.js
```

### Garantías de aislamiento y cobertura

- **Protección de la base de desarrollo**: `assertTestDatabase()` en `test/setup.js` exige `DB_NAME === "hospital_test"` antes de ejecutar `sync({ force: true })` o `TRUNCATE`. Si `.env.test` falta o `DB_NAME` apunta a `hospitaldb`, la corrida aborta con código distinto de `0` sin tocar los datos de desarrollo.
- **Repetibilidad e independencia de orden**: `--test-concurrency=1` evita colisiones entre archivos y `beforeEach(resetTables)` ejecuta `TRUNCATE TABLE ... RESTART IDENTITY CASCADE` antes de cada caso.
- **Cierre limpio**: `after(closeDatabase)` limpia las tablas y cierra el pool con `sequelize.close()`, terminando el proceso sin conexiones abiertas.
- **Autenticación en los tests**: `test/setup.js` exporta `asAdmin` y `asRole(role)`, clientes que mandan `Authorization: Bearer <token>` firmado con `staffToken(role)` (igual al del login, sin crear una fila en `users`), y `tokenFor(role)`, que crea un usuario real con ese rol. Los helpers `create*` crean los datos como `ADMIN`.
- **Límite de login en los tests**: el cliente `request` de `test/setup.js` usa `createApp({ loginRateLimit: { limit: 1000 } })` para que ningún archivo dispare el `429` por accidente (por ejemplo, `test/auth-login.test.js` hace 12 logins); `test/hardening.test.js` prueba el limitador con límites chicos en apps propias.
- **Alcance (`325` tests en `17` archivos)**:
  - `test/authorization-matrix.test.js`: matriz de permisos del issue #5 recorrida como tabla sobre las 33 operaciones protegidas: sin token → `401 UNAUTHENTICATED`, rol fuera de la matriz → `403 FORBIDDEN` sin cambios en los datos, rol permitido → status de éxito; `401`/`403` antes que `400`/`404` de validación, `x-user-role` sin efecto, `POST /api/users` anónimo → `401`, endpoints públicos sin token y tokens reales del login.
  - `test/health-users.test.js`: `GET /api/health` y regresión completa de `users` (como `ADMIN`).
  - `test/auth-login.test.js`: `POST /api/auth/login` con `200 { data: { accessToken, tokenType, expiresIn, refreshToken, refreshExpiresIn } }`, claims del JWT (`sub`, `role`, `iss`, `aud`, `iat`, `exp`, `exp - iat = 900`) sin datos sensibles, el mismo `401 INVALID_CREDENTIALS` para email inexistente, contraseña incorrecta y usuario inactivo, `password` ausente en respuestas y logs, `400` por campos faltantes y fallo rápido del servidor sin `JWT_SECRET`.
  - `test/auth-refresh.test.js` (issue #8): el login devuelve un `refreshToken` opaco (64 caracteres Base64URL, no un JWT) y `refreshExpiresIn`, y la base guarda **solo** el SHA-256 (ninguna columna contiene el valor); el refresh válido devuelve un par nuevo, el access token nuevo funciona en `GET /api/auth/me` y el token usado queda revocado; reusar un token rotado da `401 INVALID_REFRESH_TOKEN` y revoca **todas** las sesiones del usuario (también la recién emitida y la de otro dispositivo); `logout` responde `204` sin cuerpo, es idempotente, acepta tokens inexistentes y no toca otras sesiones; token vencido (con `expiresAt` movido al pasado por el modelo), usuario inactivo y usuario borrado (`ON DELETE CASCADE`) → `401`; bodies inválidos → `400 VALIDATION_ERROR` en `/refresh` y `/logout`; dos refresh simultáneos del mismo token → exactamente un `200`; `REFRESH_TOKEN_TTL_DAYS` (por defecto 604800 s, `1` → 86400 s) y fallo rápido del servidor con un valor inválido.
  - `test/auth-middleware.test.js`: middlewares `authenticate` y `authorize` sobre `PATCH /api/users/:id/role`: `401 UNAUTHENTICATED` sin header o con un esquema distinto de `Bearer`, `401 INVALID_TOKEN` para tokens vencidos, firmados con otro secreto, con `iss`/`aud` incorrectos, con otro algoritmo, `alg: none`, alterados o mal formados, `403 FORBIDDEN` para `DOCTOR`/`RECEPTIONIST`, `200` con token `ADMIN` y el header `x-user-role` sin efecto; los rechazos no modifican el rol guardado.
  - `test/auth-me.test.js`: `GET /api/auth/me` con `200 { data: { id, name, email, role } }` para cada rol (sin `password` ni `isActive`), el rol leído de la base aunque cambie después de emitido el token, `401 UNAUTHENTICATED` sin token, `401 INVALID_TOKEN` para cada token inválido (vencido, otro secreto, `iss`/`aud` incorrectos, otro algoritmo, `alg: none`, alterado, mal formado) y `401 UNAUTHENTICATED` (`Authenticated user no longer active`) si el usuario fue borrado o desactivado después de emitido el token o si el `sub` firmado no corresponde a un id válido.
  - `test/users-roles.test.js`: roles `ADMIN` / `DOCTOR` / `RECEPTIONIST` en alta y en `PATCH /api/users/:id/role` (con token `ADMIN` en `Authorization: Bearer`), rechazo `400` de roles viejos o ausentes, `403 FORBIDDEN` con token de otro rol e `is_active = true` sin exponerse.
  - `test/seed.test.js`: usuarios de prueba con hash bcrypt (`$2b$12$`) e idempotencia de `scripts/seed.js`.
  - `test/native-enums.test.js`: creación de `user_role`, fallo rápido ante valores viejos y recreación con `reset: true`.
  - `test/docs.test.js`: Swagger UI en `/docs` y contrato en `/openapi.yaml`.
  - `test/hardening.test.js`: cabeceras de `helmet` y ausencia de `x-powered-by` en respuestas `200`, `401` y `404`; CSP de `/docs/`, sus assets y `/openapi.yaml` (la de `helmet` sin `upgrade-insecure-requests`, sin `'unsafe-eval'`, `script-src 'self'`, `img-src` con `data:`) y `validatorUrl: "none"`; límite de login: el intento `límite + 1` responde `429 TOO_MANY_REQUESTS` con `RateLimit-Policy`, `RateLimit` y `Retry-After`, cuentan los intentos fallidos, exitosos y con body inválido, el resto de las rutas (`/api/health`, `/api/auth/me`) sigue respondiendo, una app nueva empieza de cero, valores por defecto `10;w=900`, lectura de `LOGIN_RATE_LIMIT_MAX` / `LOGIN_RATE_LIMIT_WINDOW_MS` y fallo rápido ante valores inválidos.
  - `test/openapi.test.js`: contrato `docs/openapi.yaml` (parseado con `yaml`): esquema `bearerAuth` (`http`, `bearer`, `JWT`) y `security` global, `security: []` solo en las cuatro operaciones públicas (`GET /api/health`, `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`), `401`/`403` compartidos (`Unauthorized`/`Forbidden`) en cada operación protegida, roles de la matriz en cada descripción, `POST /api/auth/login` (incluido el `429 TOO_MANY_REQUESTS` y el par de tokens), `POST /api/auth/refresh` (mismo schema de respuesta que el login y `401 INVALID_REFRESH_TOKEN`), `POST /api/auth/logout` (`204` sin cuerpo), `GET /api/auth/me` y `PATCH /api/users/{id}/role` documentados, sin `x-user-role`, y las rutas de Express (leídas del stack del router) iguales a las operaciones del contrato.
  - `test/specialties.test.js`: listado, detalle, `404` e `INVALID_ID`.
  - `test/patients.test.js`: CRUD, `Location`, DTO de salida sin columnas internas, `400`, `404`, `409 DOCUMENT_NUMBER_TAKEN` e `INVALID_ID`.
  - `test/doctors.test.js`: CRUD, `specialty` anidada, `400 INVALID_REFERENCE`, `409 LICENSE_NUMBER_TAKEN`, `400`, `404` e `INVALID_ID`.
  - `test/nurses.test.js`: CRUD, `409 LICENSE_NUMBER_TAKEN`, rechazo de campos desconocidos (`specialtyId`), `400`, `404` e `INVALID_ID`.
  - `test/appointments.test.js`: CRUD, `409 DOCTOR_SLOT_TAKEN`, los cuatro filtros de búsqueda (`doctorId`, rango UTC `date`, `documentNumber`, `patientName`), cancelación y doble cancelación (`409 APPOINTMENT_ALREADY_CANCELLED`), restricción `409 PATIENT_HAS_APPOINTMENTS` al borrar paciente con turnos e `INVALID_ID`.

---

## 7. Checklist de verificación rápida

- [ ] `.env` y `.env.test` creados localmente e ignorados por Git (`git check-ignore -v .env .env.test`).
- [ ] `docker compose up -d --wait` deja el contenedor `hospitaldb` en estado `healthy`.
- [ ] `GET http://localhost:3000/api/health` responde `200 {"status":"ok"}`.
- [ ] `http://localhost:3000/docs` renderiza Swagger UI con las 38 operaciones y el botón **Authorize**, y `/openapi.yaml` sirve el contrato.
- [ ] Desde Swagger UI: login → **Authorize** con el `accessToken` (sin `Bearer`) → `GET /api/auth/me` responde `200`; sin token, `401`; con token de `DOCTOR`, `POST /api/patients` responde `403`.
- [ ] `curl -X POST http://localhost:3000/api/auth/refresh` con el `refreshToken` del login responde `200` con un par nuevo, y volver a mandar el token anterior responde `401 INVALID_REFRESH_TOKEN`.
- [ ] `curl -X POST http://localhost:3000/api/auth/logout` con el `refreshToken` responde `204` y ese token deja de servir en `/refresh`.
- [ ] `npx @redocly/cli lint docs/openapi.yaml` finaliza sin errores.
- [ ] `npx newman run docs/postman/Hospital-API.postman_collection.json -e docs/postman/Local.postman_environment.json` pasa las 72 solicitudes sin fallos.
- [ ] `.env` y `.env.test` definen `JWT_SECRET` (distintos entre sí, mínimo 32 caracteres).
- [ ] `curl http://localhost:3000/api/patients` sin token responde `401 UNAUTHENTICATED` y con `Authorization: Bearer <token>` de `admin@hospital.local` responde `200`.
- [ ] `curl -I http://localhost:3000/api/health` muestra las cabeceras de `helmet` (`Content-Security-Policy`, `X-Content-Type-Options: nosniff`, ...) y no muestra `X-Powered-By`.
- [ ] El intento número 11 de `POST /api/auth/login` en 15 minutos responde `429 TOO_MANY_REQUESTS`.
- [ ] `http://localhost:3000/docs/` carga sin errores de CSP en la consola del navegador.
- [ ] `npm test` pasa los 325 tests contra `hospital_test` con código de salida `0`.
- [ ] `Ctrl + C` detiene el servidor y cierra el pool de conexiones limpiamente.

---

## 8. Despliegue en producción (Railway)

Esta guía cubre el entorno **local** (Docker Compose + `hospital_test`). El camino a producción es otro y no se ejecuta desde la máquina: `main` se integra con PR, un tag `vX.Y.Z` construye la imagen **una sola vez** en GitHub Actions y la publica en GHCR, y la promoción a Railway despliega ese mismo **digest** con aprobación manual del environment `production`. `Railway` es también la base: un servicio **PostgreSQL 16** por red privada, con las `DB_*` cableadas por reference variables.

| Documento | Contenido |
| --- | --- |
| [`docs/despliegue-railway.md`](despliegue-railway.md) | Arquitectura Release Promotion, configuración de Railway y de GitHub, runbook de release/promoción/rollback y problemas frecuentes |
| [`Dockerfile`](../Dockerfile) | Imagen de producción (multi-stage `node:22-slim`, usuario `node`, `APP_VERSION` para `/api/health`) |
| [`.github/workflows/promote.yml`](../.github/workflows/promote.yml) | Deploy a Railway por digest + smoke test de `/api/health` |

La imagen se puede construir localmente para inspeccionarla (`docker build --build-arg APP_VERSION=dev -t hospital-api:dev .`); para correrla contra la base local hay que apuntar `DB_HOST` al host desde el contenedor. Los archivos de entorno nunca viajan dentro de la imagen (`.dockerignore` los excluye): la configuración entra por variables de entorno, como en Railway.

<sub>[⬅ Volver al README principal](../README.md)</sub>
