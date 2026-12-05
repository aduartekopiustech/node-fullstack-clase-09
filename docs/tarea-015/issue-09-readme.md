# Issue #9 — README: `/docs`, guía de uso de la API, Swagger UI, tecnologías y DER

> Tarea 015 — Autenticación y autorización en Hospital API. Issue: [#9](https://github.com/aduartekopiustech/node-fullstack-clase-09/issues/9) · Rama: `feat/9-readme-docs`.

---

## Qué se hizo

El issue original pedía una sola cosa: el README decía que Swagger UI estaba en `/api/docs`, pero `src/app.js` la sirve en `/docs`. Al empezar el trabajo, la consigna se amplió (decisión del usuario, L21 de la tarea 015): **actualizar el README con una guía de uso de la API, cómo ver Swagger UI, la lista de tecnologías y volver a traer el DER de la Clase 8 actualizado**.

| Cambio solicitado                               | Qué se hizo en `README.md`                                                                                                         |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `/api/docs` → `/docs`                          | Corregida la ruta en §7 y en el flujo de verificación; agregado el contrato real (`docs/openapi.yaml`, OpenAPI **3.2.1**) y `/openapi.yaml`. |
| Badge `OpenAPI_3.0`                            | Ahora dice `OpenAPI_3.2`, que es la versión que declara `docs/openapi.yaml`.                                                        |
| **Guía de uso de la API**                      | Nueva § 8: requisitos, puesta en marcha, scripts de npm, usuarios de prueba, autenticación paso a paso con `curl`, matriz de roles, tabla de las 36 operaciones, formato de respuestas, tabla de códigos de error, rate limit/cabeceras y links al detalle. |
| **Swagger UI**                                 | Nueva § 9: cómo abrirla, flujo **Authorize** paso a paso, qué se ve en `401`/`403`, cómo ver el contrato sin servidor y nota de red local/CSP. |
| **Tecnologías**                                | Nueva § 10: tabla con las 20 tecnologías, versión instalada y para qué se usa cada una.                                              |
| **DER de la Clase 8**                          | Nueva § 11: `erDiagram` de Mermaid actualizado a los modelos actuales, con la explicación de relaciones y las dos diferencias contra la Clase 8. |
| Índice                                         | § 8–11 nuevas y **Referencias** pasó a § 12, con los anchors del `CONTENIDO` actualizados.                                          |

El contenido didáctico de las secciones 1–7 quedó intacto: los snippets siguen siendo material de la clase (incluido el ejemplo `openapi: "3.0.3"` de §7, que ahora lleva una aclaración de que el contrato del repositorio es `docs/openapi.yaml`). Además se agregó [`docs/tarea-015/issue-09-readme.md`](issue-09-readme.md) (este archivo).

## Archivos modificados

- `README.md`: badge de OpenAPI, `CONTENIDO`, ruta de Swagger UI en §7, nota del contrato real y las secciones nuevas § 8 (guía de uso), § 9 (Swagger UI), § 10 (tecnologías) y § 11 (DER y relaciones); **Referencias** renumerada a § 12.
- `docs/tarea-015/issue-09-readme.md` (este archivo).

No se tocó código: `src/`, `test/`, `docs/openapi.yaml`, `docs/guia-ejecucion.md`, `package.json` y la colección de Postman quedaron iguales.

## Decisiones

- **README como puerta de entrada, `docs/guia-ejecucion.md` como manual operativo.** La guía de §8 es el camino corto (requisitos, los comandos de arranque, login con `curl`, matriz y tabla de endpoints) y **enlaza** al documento operativo en lugar de duplicarlo: variables de entorno detalladas, Postman/Newman, ejecución de tests y checklist siguen viviendo en [`docs/guia-ejecucion.md`](../guia-ejecucion.md). Así el README se lee como material de clase y la guía sigue siendo la referencia para "correr esto de punta a punta".
- **Tabla de endpoints derivada del contrato, no escrita a mano.** Las 36 operaciones y sus roles se obtuvieron de `docs/openapi.yaml` (parseado con `yaml`) y se cruzaron con `src/routes/*.routes.js`: los roles de cada fila salen de `Allowed roles: …` en la descripción de cada operación, que es la misma fuente que ya verifica `test/openapi.test.js`. La tabla tiene exactamente 36 filas, sin faltantes ni sobrantes.
- **DER actualizado, no copiado.** El diagrama de la Clase 8 se trajo con dos cambios, y ambos son de esta tarea: `users.role` pasa de `ROLE_USER`/`ROLE_ADMIN` **con** `DEFAULT 'ROLE_USER'` a `ADMIN`/`DOCTOR`/`RECEPTIONIST` **sin** default (el rol se elige al crear el usuario), y se agrega `users.is_active boolean NOT NULL DEFAULT true`. El resto del esquema es idéntico. La sección cita la fuente original con link ancla a la Clase 8.
- **Se dejó la contradicción del badge de Node.js, documentada.** El badge del encabezado dice `26.x LTS`; `package.json` no declara `engines` y `docs/guia-ejecucion.md` pide **Node.js 22 LTS o superior** (`node --env-file`, `node:test` y `node --watch` existen desde 22). En §8 se escribe el requisito real (22 LTS, probado en Node.js 24) con una nota sobre el badge, en vez de cambiar un badge que es parte del encabezado del material.
- **Códigos de error desde el código, con matices.** La tabla de §8 lista solo códigos que existen en `src/middlewares/error.middleware.js`, `src/middlewares/auth.middleware.js`, `src/middlewares/validate-*.middleware.js` y los controladores, incluidos los que el contrato OpenAPI no documenta (`INVALID_JSON`, `ROUTE_NOT_FOUND`, `DUPLICATE_VALUE`) y los `409` que nacen de las constraints (`EMAIL_TAKEN`, `DOCUMENT_NUMBER_TAKEN`, `LICENSE_NUMBER_TAKEN`, `SPECIALTY_NAME_TAKEN`, `DOCTOR_SLOT_TAKEN`, `PATIENT_HAS_APPOINTMENTS`, `DOCTOR_HAS_APPOINTMENTS`, `APPOINTMENT_ALREADY_CANCELLED`).
- **Versiones instaladas, no rangos.** La tabla de tecnologías de §10 usa las versiones exactas de `package-lock.json` (por ejemplo Express 5.3.0, Sequelize 6.37.8, PostgreSQL 16.15 del `docker-compose.yaml`, `swagger-ui-dist` 5.36.0) y aclara que `package.json` declara rangos `^`.

### Discrepancias detectadas (fuera del alcance de este issue, no corregidas)

- `src/middlewares/error.middleware.js` responde `400 VALIDATION_ERROR` con el mensaje **`Invalid user data`** para validaciones de cualquier modelo, no solo `users` (por ejemplo un paciente con `documentNumber` inválido). El README documenta el **código**, no ese mensaje.
- El badge de Node.js del encabezado (`26.x LTS`) no coincide con el mínimo real (22 LTS) ni con `package.json`, que no declara `engines` (ver Decisiones).
- El snippet didáctico de §5 devuelve `createdAt` en `/api/auth/me`; el DTO real (`toUserResponse`) devuelve solo `id`, `name`, `email` y `role`. Se dejó como material de clase: la §8 documenta el cuerpo real.

## Cómo revisarlo manualmente

### 1. Ruta de Swagger UI y badge

1. Abrir `README.md` en GitHub y buscar `/api/docs`: **no debe aparecer**. La §7 ahora dice `/docs` y menciona `/openapi.yaml`.
2. El badge de la cabecera dice `OpenAPI 3.2`, igual que `openapi: 3.2.1` en [`docs/openapi.yaml`](../openapi.yaml).
3. Buscar `#8-guía-de-uso-de-la-api` en el `CONTENIDO` y hacer clic: el índice salta a cada sección nueva (8, 9, 10 y 11) y a **Referencias**, que ahora es la 12.

### 2. Mermaid del DER

1. Abrir la § 11 en GitHub: el `erDiagram` tiene que **renderizar** como diagrama (seis entidades con PK/FK/UK y las tres relaciones), no como bloque de texto.
2. Compararlo con los modelos: `users` (`id`, `name`, `email`, `password`, `role`, `is_active`, timestamps), `specialties`, `patients`, `doctors` (`specialty_id`), `nurses`, `appointments` (`patient_id`, `doctor_id`, `scheduled_at`, `duration_minutes`, `reason`, `status`, `cancelled_at`).
3. Verificar los dos cambios contra la [Clase 8](https://github.com/aduartekopiustech/node-fullstack-clase-08#33-der-y-relaciones): `role` con `ADMIN`/`DOCTOR`/`RECEPTIONIST` y sin default, más `is_active`.

### 3. Puesta en marcha y autenticación (los comandos de §8)

1. Seguir los cinco comandos: `npm install` → `docker compose up -d --wait` → `npm run db:reset` → `npm run dev`, después `curl http://localhost:3000/api/health` → `{"status":"ok"}`.
2. Ejecutar el login de §8 y comparar el cuerpo: `{ "data": { "accessToken": "eyJ…", "tokenType": "Bearer", "expiresIn": 900 } }`.
3. Ejecutar el `GET /api/auth/me` con `$TOKEN`: `200` con `{ "data": { "id": 1, "name": "Admin Hospital", "email": "admin@hospital.local", "role": "ADMIN" } }`.
4. Ejecutar los tres errores de §8: sin token → `401 UNAUTHENTICATED`, token `abc.def.ghi` → `401 INVALID_TOKEN`, y `DOCTOR` haciendo `POST /api/patients` → `403 FORBIDDEN`. Los cuerpos tienen que coincidir carácter por carácter con los del README.
5. Comparar la tabla de endpoints con la interfaz: `/docs/` tiene que listar las **36 operaciones** que dice la tabla.

### 4. Swagger UI (los pasos de §9)

1. Abrir [http://localhost:3000/docs](http://localhost:3000/docs): redirige a `/docs/` y carga la interfaz con el botón **Authorize** y 34 candados.
2. Login desde Swagger → copiar `data.accessToken` → **Authorize** → pegar **sin** `Bearer` → **Close** → `GET /api/auth/me` con **Try it out** → `200`.
3. **Authorize** → **Logout** → ejecutar `GET /api/patients` → `401 UNAUTHENTICATED`.
4. Repetir con `doctor@hospital.local` / `Doctor123!` y `POST /api/patients` → `403 FORBIDDEN`.
5. Opcional (red local): abrir `http://<IP-de-tu-máquina>:3000/docs/` desde otro equipo. Debe cargar igual, sin errores de CSP en la consola y con las peticiones de **Try it out** por `http`.

## Tests automatizados

```bash
npm test
```

Corre contra la base aislada `hospital_test` (nunca contra `hospitaldb`) y necesita `JWT_SECRET` en `.env.test`. Resultado esperado: **310 tests, 0 fallos**. Este issue no cambió código, así que la suite queda igual que al cerrar el #7.

Verificaciones específicas de la documentación (descartables, no forman parte de la suite):

- **Tabla de endpoints ↔ contrato:** script con el paquete `yaml` que parsea `docs/openapi.yaml` y la tabla de §8. Resultado: `36` filas contra `36` operaciones, con método, ruta y roles coincidentes (`Público`, `Cualquier rol autenticado` y las tres combinaciones de `STAFF` / `ADMIN_RECEPTION` / `ADMIN_ONLY`).
- **DER ↔ modelos:** el mismo script lee el bloque `erDiagram` y los atributos de `src/models/*.js`: cada entidad y columna del diagrama existe en los modelos (y viceversa), los `PK` son primary keys, los `UK` son unique y los `FK` declaran `references`.
- **Ejemplos `curl` de §8:** archivo temporal `node:test` que ejecuta login, `GET /api/auth/me`, `GET /api/specialties`, el `401` sin token, el `401` con token alterado y el `403` de un `DOCTOR`, montando `createApp()` sobre `hospital_test`: los 7 casos devuelven los cuerpos exactos que muestra el README.

Los detalles de cómo correr la suite completa, Postman/Newman y el checklist están en [`docs/guia-ejecucion.md`](../guia-ejecucion.md).
