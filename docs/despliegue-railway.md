# Despliegue en Railway con Release Promotion — Hospital API

Esta guía cubre el **camino de producción** de la Hospital API: cómo se construye el artefacto, cómo se promueve a producción y qué hay que configurar —una sola vez— en Railway y en GitHub para que funcione.

En una frase: **un tag SemVer sobre `main` construye la imagen una única vez, la publica en GHCR y crea un GitHub Release en estado _prerelease_; publicar ese release (o lanzar el workflow a mano) despliega en Railway exactamente el mismo digest, con aprobación manual de por medio.**

Archivos que participan: [`Dockerfile`](../Dockerfile), [`.dockerignore`](../.dockerignore), [`.github/workflows/ci.yml`](../.github/workflows/ci.yml), [`.github/workflows/release.yml`](../.github/workflows/release.yml), [`.github/workflows/promote.yml`](../.github/workflows/promote.yml), [`scripts/sync.js`](../scripts/sync.js) y [`src/app.js`](../src/app.js).

---

## 1. Arquitectura de Release Promotion

```
    Pull Request / push a main
              │
              ▼
    ┌──────────────────────────────────────┐
    │ ci.yml                               │
    │   tests: Node 22 + PostgreSQL 16     │
    │   docker build (sin push)            │
    └──────────────────────────────────────┘
              │
              │  git tag -a vX.Y.Z  +  git push origin vX.Y.Z
              ▼
    ┌──────────────────────────────────────────────────────────────────┐
    │ release.yml      (on: push tags v*.*.*)                          │
    │                                                                  │
    │ 1. tests    ── reutiliza ci.yml (workflow_call)                  │
    │ 2. validate ── SemVer estricto + tag de un commit de main        │
    │ 3. build    ── UNA sola vez, linux/amd64                         │
    │       └─▶ GHCR  ghcr.io/aduartekopiustech/hospital-api           │
    │             :X.Y.Z   :sha-<short>   @sha256:…                    │
    │ 4. release  ── GitHub Release vX.Y.Z (PRERELEASE)                │
    │             con el digest en el cuerpo                           │
    └──────────────────────────────────────────────────────────────────┘
              │
              │  acto humano: publicar el release (Release label → Latest)
              ▼
    ┌──────────────────────────────────────────────────────────────────┐
    │ promote.yml   (on: release released | workflow_dispatch)         │
    │                                                                  │
    │ 1. validar tag + resolver el digest en GHCR (sin reconstruir)    │
    │ 2. environment `production` ◀── aprobación manual                │
    │ 3. railway api · serviceInstanceUpdate  image@sha256:…           │
    │ 4. read-back: el servicio quedó con esa imagen exacta            │
    │ 5. railway api · serviceInstanceDeployV2 → id del deployment     │
    │ 6. polling del estado del deployment hasta SUCCESS (tope 15 min) │
    │ 7. smoke test  GET $PRODUCTION_URL/api/health == X.Y.Z           │
    └──────────────────────────────────────────────────────────────────┘
              │
              ▼
    ┌────────────────────────────────────────────────┐
    │ Railway: servicio api                          │
    │   imagen@sha256:… (sin build)                  │
    │   dominio HTTPS + /api/health                  │
    └────────────────────────────────────────────────┘
                  │  red privada
                  ▼
    ┌────────────────────────────────────────────────┐
    │ Railway: PostgreSQL 16                         │
    │   sin proxy público / TCP                      │
    │   admin: railway connect Postgres              │
    └────────────────────────────────────────────────┘
```

### Cada principio, en el archivo que lo implementa

| Principio (S1)              | Dónde se implementa concretamente                                                                                                                                                                                       |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Git Tags**                | `release.yml` es el único workflow que produce un artefacto desplegable y su disparador es `on: push: tags: ["v*.*.*"]`. Sin tag no hay imagen.                                                                          |
| **GitHub Releases**         | `release.yml` crea la release como **prerelease** con el digest de la imagen en el cuerpo; `promote.yml` escucha `release: types: [released]`. El estado del release es el "ambiente".                                    |
| **GitHub Actions**          | Tres workflows: `ci.yml` (verificación), `release.yml` (construcción), `promote.yml` (despliegue). `release.yml` **reutiliza** `ci.yml` con `uses: ./.github/workflows/ci.yml`, así los tests que habilitan un release son los mismos de cada PR. | 
| **GitHub Environments**     | `promote.yml` declara `environment: name: production` + `url: ${{ vars.PRODUCTION_URL }}`; el environment exige _required reviewers_, así que el deploy queda esperando aprobación humana (ver §3).                        |
| **Semantic Versioning**     | Regex estricto `^v(0\|[1-9][0-9]*)\.(0\|[1-9][0-9]*)\.(0\|[1-9][0-9]*)(-(0\|[1-9][0-9]*\|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(\.(0\|[1-9][0-9]*\|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*)?$` en `validate` (release), y en `promote` uno equivalente, para que el `workflow_dispatch` no acepte cualquier tag. El prerelease son identificadores separados por punto, no vacíos y sin ceros a la izquierda en los numéricos (`v1.2.3-0` sí, `v1.2.3-01` no); build metadata (`+…`) se rechaza. El tag de imagen es la versión **sin** la `v`. |
| **Trunk-Based Development** | `main` es la única rama de integración: `ci.yml` corre en `pull_request` y `push` a `main`. `validate` exige con `git merge-base --is-ancestor` que el commit del tag sea ancestro de `origin/main`; un tag sobre un commit suelto no se puede promover. |
| **Immutable Artifacts**     | Un tag = un build = un digest. La imagen desplegable se referencia como `imagen@sha256:…`, no por tag móvil. Si `X.Y.Z` ya existe en GHCR, `release.yml` compara el label `org.opencontainers.image.revision` con el commit del tag: **mismo commit** → reutiliza el digest publicado y **saltea el build** (así un re-run completa un release fallido); **otro commit** → corta antes del build (se corta un tag patch nuevo). `promote.yml` valida que el digest del release coincida con el del registro y **nunca** reconstruye. |
| **Build Once, Deploy Many** | Hay exactamente un `docker build-push-action` con `push: true` (en `release.yml`). Promover o hacer rollback es apuntar el servicio a otro digest ya publicado y redesplegar: no se compila nada.                         |

### S2 — sin ramas por ambiente

No existen `develop`, `staging` ni `production`. El "ambiente" no lo dice una rama: lo dice el **estado del release** (`prerelease` = artefacto construido y sin promover; `released` = promovido) y el **environment de GitHub** (`production`) que gatea el deploy. Y como la decisión (S5) es tener **solo producción**, no hay más que un environment y un servicio de Railway.

Lo que este pipeline **no** hace, a propósito:

- No corre `railway up` ni conecta el repositorio de GitHub al servicio: Railway no construye desde el código fuente.
- No reconstruye en la promoción: si reconstruyera, la misma versión tendría bytes distintos y dejaría de ser inmutable.
- No despliega desde un PR ni desde una rama: solo desde un tag cuyo commit ya está en `main`.

---

## 2. Configuración en Railway (una sola vez)

Se hace en el dashboard de Railway, dentro de **un único proyecto** (por ejemplo `hospital-api`) con **un único environment: `production`**.

### 2.1 Checklist

- [ ] **1. Proyecto y environment.** `New Project → Empty Project`, nombre `hospital-api`. El environment que trae por defecto se llama `production`: es el único que se usa (S5). Si el proyecto tiene otro environment (`staging`, `dev`), no se configura ni se despliega nada allí.
- [ ] **2. Servicio PostgreSQL.** `+ New → Database → Add PostgreSQL`, versión **16** (el mismo major que `postgres:16.15` de `docker-compose.yaml` y del service container de CI). Renombrar el servicio exactamente **`Postgres`**: de ese nombre cuelgan las reference variables del paso 4.
  - **Ojo con la versión del template**: el template de PostgreSQL de Railway ya ofrece la versión **18** como última. Si el servicio se creó con 18 y se quiere paridad con `docker-compose.yaml` y con el CI (16), hay que elegir la 16 al crearlo o cambiar la imagen del servicio antes de conectar la API; si se acepta la 18, el curso deja de tener un único major en todos los entornos (la API funciona igual: usa `pg` a través de la red privada).
  - **Sin** `Public Networking` / TCP Proxy: la API llega por la red privada (`Postgres.railway.internal`). La base no queda expuesta a internet.
  - Administración y consultas manuales: con la CLI enlazada al proyecto (`railway link`) se abre una sesión `psql` contra el servicio con `railway connect Postgres`; `railway variables --service Postgres` muestra `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD` y `PGDATABASE`.
- [ ] **3. Servicio `api` (vacío, sin repo conectado).** `+ New → Empty Service`, renombrar `api`. En `Settings → Source` elegir **Docker Image** y escribir la imagen publicada, por ejemplo `ghcr.io/aduartekopiustech/hospital-api:1.0.0`. **No** conectar el repositorio de GitHub (`Connect Repo` desactivado): el pipeline es el único que fija la fuente, y lo hace por digest.
  - Este paso se puede dejar para después del primer release: hasta que exista una imagen, el servicio no tiene nada que desplegar.
- [ ] **4. Variables del servicio `api`.** Para las cinco de PostgreSQL usar `New Variable → Add Reference` (o pegar el texto): son **reference variables**, Railway resuelve `${{Postgres.PG…}}` contra el servicio real y no hay credenciales copiadas a mano en ningún lado.

  | Variable                   | Valor                                                     | Notas                                                                                                                                  |
  | -------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
  | `DB_HOST`                  | `${{Postgres.PGHOST}}`                                    | Reference variable. El servicio Postgres tiene que estar en el **mismo environment**.                                                   |
  | `DB_PORT`                  | `${{Postgres.PGPORT}}`                                    | Reference variable.                                                                                                                    |
  | `DB_NAME`                  | `${{Postgres.PGDATABASE}}`                                | Reference variable.                                                                                                                    |
  | `DB_USER`                  | `${{Postgres.PGUSER}}`                                    | Reference variable.                                                                                                                    |
  | `DB_PASSWORD`              | `${{Postgres.PGPASSWORD}}`                                | Reference variable.                                                                                                                    |
  | `JWT_SECRET`               | valor propio, **mínimo 32 caracteres**                    | Secreto HS256 de los Access Tokens. Generarlo con `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. Rotarlo invalida todos los access tokens vigentes. |
  | `REFRESH_TOKEN_TTL_DAYS`   | `7` (opcional)                                            | Entero positivo; con un valor inválido el proceso no arranca.                                                                          |
  | `CORS_ORIGIN`              | origen(es) del frontend, separados por coma                | Si no se define, el default es `http://localhost:5173`: en producción el cliente del frontend no va a poder llamar a la API.            |
  | `DB_LOGGING`               | `false` (opcional)                                        | `true` imprime **todas** las consultas SQL en los logs.                                                                                |
  | `PORT`                     | `8080`                                                    | **Definirla explícitamente** e igual al puerto que se pide al generar el dominio (§2.1 paso 5, *target port*, p. ej. `8080`). Si la variable queda **vacía**, [`src/server.js`](../src/server.js) hace `Number("") === 0` y el proceso escucha en un puerto al azar: el healthcheck de Railway y el smoke test nunca lo alcanzan. El `ENV PORT=3000` del `Dockerfile` es solo el fallback para `docker run` local. |

  `DB_NAME`, `DB_USER`, `DB_PASSWORD` y `JWT_SECRET` son obligatorias ([`src/config/env.js`](../src/config/env.js)): si falta alguna, el contenedor falla al arrancar y el deploy no llega a estar sano.
- [ ] **5. Dominio público.** `Settings → Networking → Public Networking → Generate Domain` en el servicio `api` → `https://hospital-api-production-xxxx.up.railway.app`. Al generarlo Railway pregunta el puerto donde escucha la app (*target port*): usar **el mismo valor que `PORT`** (`8080`, paso 4); si no coinciden, el proxy no llega al contenedor. Ese hostname (sin barra final) es el `PRODUCTION_URL` de GitHub (§3). Railway termina TLS; la app corre detrás de **un** proxy, y por eso [`src/app.js`](../src/app.js) fija `app.set("trust proxy", 1)` para que el límite de intentos de login cuente IPs de clientes y no la del proxy.
- [ ] **6. Healthcheck.** `Settings → Deploy → Healthcheck Path`: `/api/health`. Railway no manda tráfico a un deploy que no responde ahí; el endpoint devuelve `{ "status": "ok", "version": "<X.Y.Z>" }`. Dejar un `Healthcheck Timeout` que cubra el arranque en frío (60 s es razonable).
- [ ] **7. Restart policy.** `Settings → Deploy → Restart Policy`: **On Failure** (default, 10 reintentos). Un fallo de configuración se ve como reinicios en loop en los logs, no como un servicio "vivo" que no responde.
- [ ] **8. Pre-deploy command.** `Settings → Deploy → Pre-deploy Command`: `npm run db:sync`. Corre **dentro de la misma imagen**, antes de cambiar el tráfico: crea los ENUMs nativos y sincroniza las tablas (`scripts/sync.js`, `sync({ alter: true })`).

> [!WARNING]
> `npm run db:sync` usa `alter: true`, que compara modelo y tabla **en las dos direcciones**: agrega columnas que faltan y también **borra las columnas que existen en la base y no están declaradas en el modelo**. Es una decisión temporal (S4, L3) hasta que haya migraciones. Antes de promover un release que toca modelos, leer el SQL que imprime el pre-deploy en los logs del deployment. Si el pre-deploy falla, Railway no cambia el tráfico y sigue sirviendo el deployment anterior.

- [ ] **9. Token para el pipeline.** Crear un **project token** de Railway (Project → `Settings → Tokens`, o `Account Settings → Tokens` con alcance al proyecto `hospital-api` y al environment `production`). Ese valor es el secret `RAILWAY_TOKEN` del environment `production` en GitHub (§3).

> [!IMPORTANT]
> El token tiene que poder **escribir la configuración** del servicio y **crear deployments**: `promote.yml` usa la API GraphQL (`railway api`) con `serviceInstanceUpdate` (fija `source.image` al digest) y `serviceInstanceDeployV2` (crea el deployment). Si esas mutaciones responden `not authorized`, regenerar el project token con acceso de escritura al proyecto y al environment (§2.1 paso 9), y revisar que los `RAILWAY_*_ID` del environment de GitHub (§3.1) sean de este proyecto.
>
> `railway environment edit --service-config … source.image` **no** se usa: en la primera corrida real (v1.0.0, CLI 5.59) respondió `{"committed":false,"message":"No changes to apply"}` con exit 0 y dejó el servicio con `source: null`; `railway redeploy --from-source` respondió `{"success":true}` sin crear ningún deployment. La ruta GraphQL fue la única que aplicó el cambio.

### 2.2 Cómo queda el proyecto

| Servicio   | Fuente                              | Variables                                                                                                 | Networking                         |
| ---------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `Postgres` | template PostgreSQL 16              | las del template (`PGHOST`, `PGPORT`, …)                                                                  | solo red privada                   |
| `api`      | Docker Image `ghcr.io/…@sha256:…`   | `DB_*` (reference variables), `JWT_SECRET`, `REFRESH_TOKEN_TTL_DAYS`, `CORS_ORIGIN`, `DB_LOGGING`, `PORT=8080` | dominio HTTPS (target port 8080) + `/api/health` |

Las únicas variables temporales son `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` del bootstrap del primer admin (§5): se cargan en el servicio `api` solo para correr `npm run db:bootstrap-admin` una vez y después se borra `ADMIN_PASSWORD`.

---

## 3. Configuración en GitHub (una sola vez)

### 3.1 Environment `production`

`Settings → Environments → New environment` → nombre exacto **`production`** (es el que declara [`promote.yml`](../.github/workflows/promote.yml)).

- **Required reviewers**: al menos una persona (por ejemplo, el maintainer). Es el gate humano de la promoción: el job se queda esperando aprobación y nadie despliega por accidente al publicar un release.
- **Deployment branches and tags**: `Selected branches and tags` → agregar una regla de tipo **tag** con el patrón `v*`. Así solo un tag SemVer de este repositorio puede entrar al environment (no una rama).
- **Environment secrets**: `RAILWAY_TOKEN`.
- **Environment variables** (`vars.*`, no secretos):

| Nombre                   | De dónde sale                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `RAILWAY_PROJECT_ID`     | Dashboard de Railway (ID del proyecto) o `railway status --json` con el proyecto enlazado.                          |
| `RAILWAY_ENVIRONMENT_ID` | Ídem: el environment `production` del proyecto.                                                                     |
| `RAILWAY_SERVICE_ID`     | Ídem: el servicio `api`.                                                                                            |
| `PRODUCTION_URL`         | El dominio generado en 2.1 paso 5, con esquema (`https://hospital-api-production-xxxx.up.railway.app`). El workflow normaliza: si falta el esquema agrega `https://` y quita la barra final. |

Son los cuatro nombres de la tabla, más el secret `RAILWAY_TOKEN`, los que valida el paso "Validar la configuración del environment": si falta alguno, el workflow falla de entrada con `::error::Faltan en el environment production: …` en vez de fallar a mitad del deploy.

> [!NOTE]
> Secret y variables viven en el **environment**, no en el repositorio: `promote.yml` los lee desde `production`, y con eso el deploy queda además atado a la aprobación del environment.

### 3.2 Paquete GHCR público (después del primer release)

La decisión (S5) es imagen **pública**: Railway la descarga sin credenciales de registry.

1. Correr el primer release (§4.1) para que exista el paquete.
2. En GitHub: repositorio → **Packages** → `hospital-api` → `Package settings` → `Danger Zone` → `Change visibility` → **Public**.

Mientras el paquete sea privado, Railway no puede hacer _pull_ de la imagen. Si se quiere probar antes de publicar el paquete, hay que cargar credenciales de GHCR en el servicio de Railway (`Settings → Source → Registry credentials`: usuario de GitHub + PAT con `read:packages`).

### 3.3 Rulesets (protección de `main` y de los tags)

- **`main`**: `Settings → Rules → Rulesets → New branch ruleset`. Target `main`, con:
  - `Require a pull request before merging` (S2: nada entra a `main` sin PR).
  - `Require status checks to pass`, con los checks de `ci.yml`: **`Tests (Node 22 + PostgreSQL 16)`** y **`Docker build (sin push)`** (son los `name:` de cada job; GitHub muestra esos nombres en el selector).
  - Bloquear _force push_ y borrado de la rama.
- **Tags `v*`**: `New tag ruleset` con target `v*`, habilitando `Restrict updates` y `Restrict deletions`. El digest del release tiene que seguir apuntando a lo mismo dentro de un año: un tag movido rompería justamente la garantía de artefacto inmutable. (Si hay que rehacer un tag por un error, se hace con acceso de administrador y se documenta.)

### 3.4 Permisos de los workflows

`Settings → Actions → General → Workflow permissions`: **Read repository contents and packages permissions** (mínimo). Cada workflow pide lo que necesita por job y no hace falta ningún secret extra además de `RAILWAY_TOKEN`:

| Workflow      | `permissions`                                                                                |
| ------------- | -------------------------------------------------------------------------------------------- |
| `ci.yml`      | `contents: read`                                                                              |
| `release.yml` | `contents: read` (validate/tests); `contents: write` + `packages: write` (build: release + GHCR) |
| `promote.yml` | `contents: read` + `packages: read` (resolver el digest en GHCR)                              |

No hace falta habilitar "Allow GitHub Actions to create and approve pull requests": el pipeline nunca abre PRs.

---

## 4. Runbook

### 4.1 Publicar un release

Requisito: el commit ya está en `main` (PR mergeado y CI verde). No se taggea una rama de trabajo.

```bash
git switch main
git pull
git tag -a v1.0.0 -m "Hospital API v1.0.0"
git push origin v1.0.0
```

Qué hace [`release.yml`](../.github/workflows/release.yml) con ese push:

1. **tests**: reutiliza `ci.yml` completo (suite con PostgreSQL 16 real + `docker build` sin push).
2. **validate**: rechaza el tag si no es SemVer estricto o si su commit no es ancestro de `origin/main`.
3. **build**: construye **una** vez (`linux/amd64`), publica en GHCR con los tags `X.Y.Z` y `sha-<short>`, y pasa `APP_VERSION=X.Y.Z` y `GIT_SHA` como build args (de ahí sale el `version` de `/api/health`).
4. **GitHub Release** `vX.Y.Z` como **prerelease**, con el digest en el cuerpo.

> [!IMPORTANT]
> Una versión publicada **no se reconstruye**, pero un release **incompleto** sí se puede completar. Antes de construir, `release.yml` verifica si `ghcr.io/aduartekopiustech/hospital-api:X.Y.Z` ya existe en GHCR (paso **Verificar la versión publicada**): si existe y el label de revisión es **este mismo commit**, reutiliza el digest ya publicado y **saltea el build**, así que re-ejecutar la corrida fallida del mismo tag regenera el GitHub Release sin reconstruir nada. Si la imagen existente vino de **otro commit** (o no se puede leer su revisión), la corrida falla ahí mismo y el artefacto no se toca: eso requiere un tag **patch nuevo** (`vX.Y.Z+1`). Para volver atrás se promueve el digest de una versión anterior (§4.4).

Dónde ver el digest:

- En la corrida de Actions: job **`Build once + push GHCR + GitHub Release`** → *Summary*, tabla **"Artefacto publicado"** (tag, versión, commit, imagen, digest).
- En el cuerpo del release, bloque `text` con `ghcr.io/aduartekopiustech/hospital-api@sha256:…`.
- En GitHub → Packages → `hospital-api`: el digest de cada versión.

### 4.2 Promover a producción

**Opción A (recomendada): publicar el release.**

1. GitHub → **Releases** → el prerelease `vX.Y.Z` → **Edit**.
2. En **Release label** elegir **`Latest`** y guardar (`Update release`). El selector muestra `None` / `Pre-release` / `Latest`; en el **primer** release del repositorio solo aparecen `None` y `Pre-release`, así que en ese caso se elige `None`. (En la UI anterior esto era desmarcar "Set as a pre-release".)
3. Se dispara `promote.yml` (`release: released`) y el job queda esperando en el environment `production`.
4. Actions → la corrida de **Promote** → **Review deployments** → aprobar. Recién ahí corre el deploy.

**Opción B: manual, con el tag.** Actions → **Promote** → `Run workflow` → `tag` = `vX.Y.Z`. Sirve para re-promover una versión ya publicada y es la vía del rollback (§4.4).

La aprobación es también el punto de control: si el release es el equivocado, se rechaza la aprobación y no se toca producción.

> [!NOTE]
> `promote.yml` escucha `release: released`, que se emite cuando un release **pasa a publicado**. Editar un release que ya estaba publicado no vuelve a disparar el workflow: para repetir una promoción se usa la opción B.

### 4.3 Verificar el deploy

```bash
curl -s https://hospital-api-production-xxxx.up.railway.app/api/health
# {"status":"ok","version":"1.0.0"}
```

El `version` es el tag sin la `v`, inyectado en el build: si coincide con el release promovido, lo que está corriendo es **ese** digest. Para confirmarlo del lado de Railway: servicio `api` → `Deployments` → el deployment activo muestra la imagen `ghcr.io/…@sha256:…` que figura en el release.

`promote.yml` hace este mismo chequeo solo, en el paso **Smoke test (GET /api/health)**: reintenta durante 10 minutos hasta que el `version` respondido sea el promovido; si no, la corrida falla. El smoke normaliza `PRODUCTION_URL` (sin esquema → `https://`, sin barra final) y usa `curl -L`, así que un hostname cargado como `host.up.railway.app` ya no rompe el chequeo con un `301` sin cuerpo. Antes del smoke, el job espera el estado del deployment (`serviceInstanceDeployV2` → polling de `deployment(id).status`): `SUCCESS` sigue, `FAILED`/`CRASHED`/`REMOVED`/`SKIPPED` cortan con ese estado y un deployment que no termina en 15 minutos también. El id del deployment queda en el *Summary* del job. Otras comprobaciones útiles:

```bash
curl -sI https://hospital-api-production-xxxx.up.railway.app/api/health   # cabeceras de helmet, sin X-Powered-By
curl -s  https://hospital-api-production-xxxx.up.railway.app/openapi.yaml | head -1   # openapi: 3.2.1
curl -s  https://hospital-api-production-xxxx.up.railway.app/docs/ | head -5          # Swagger UI
```

En `/docs/` el selector **Servers** arranca en el servidor relativo `/` (el mismo origen donde se abrió Swagger UI), así que **Try it out** ya pega contra producción; `Local` y `Production (Railway)` quedan como entradas explícitas del selector.

Login y operaciones protegidas requieren un usuario en la base: el primer `ADMIN` se crea una sola vez con `npm run db:bootstrap-admin` (ver §5).

### 4.4 Rollback

El rollback **no revierte commits ni reconstruye**: vuelve a desplegar un digest que ya existe.

1. Actions → **Promote** → `Run workflow` con el tag de la versión anterior (por ejemplo `v0.9.0`).
2. Aprobar el deployment en el environment `production`.
3. El smoke test ahora espera `version=0.9.0`.

Es el mismo mecanismo de la promoción (`imagetools inspect` sobre un tag ya publicado → `serviceInstanceUpdate` con `source.image` por digest → `serviceInstanceDeployV2` → polling hasta `SUCCESS`), así que el rollback tarda lo que tarda un deploy y no depende de que el build funcione.

> [!WARNING]
> Rollback de la **aplicación** no es rollback del **esquema**. El pre-deploy `db:sync (alter: true)` corre también con la imagen anterior, y esa imagen no conoce las columnas que agregó la versión más nueva: pueden quedar huérfanas o ser eliminadas. Antes de hacer rollback después de un cambio de modelos, revisar el SQL del pre-deploy y decidir a conciencia (§6).

Alternativa manual (sin aprobación registrada): cambiar `Settings → Source → Docker Image` a `ghcr.io/…@sha256:…` de la versión anterior y redesplegar. Se prefiere el workflow porque deja rastro de quién aprobó qué y ejecuta el smoke test.

### 4.5 Problemas frecuentes

| Síntoma                                                                 | Causa probable                                                                                              | Qué hacer                                                                                                                              |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `::error::El commit … del tag … no es ancestro de origin/main (trunk-based)` | El tag se creó sobre un commit que no está en `main` (rama de trabajo, commit local sin PR).                | Mergear a `main` primero; después recrear el tag sobre el commit de `main` y volver a empujarlo.                                        |
| `::error::El tag 'vX.Y' no es SemVer estricto (vMAJOR.MINOR.PATCH[-prerelease])` | Tag corto, con ceros a la izquierda (`v01.0.0`, `v1.2.3-01`) o con build metadata (`+build`).                     | Usar `vMAJOR.MINOR.PATCH` o `vMAJOR.MINOR.PATCH-rc.1`.                                                                                 |
| `::error::La versión X.Y.Z ya está publicada en GHCR … desde otro commit (…)` | Se reintentó **Release** para un tag cuya imagen existe pero la construyó **otro** commit: una versión publicada es inmutable. | Si la corrida anterior falló **después** del push y el commit es el mismo, el re-run se completa solo (reutiliza el digest, no reconstruye). Si el commit es distinto, no re-taggear: cortar un tag patch nuevo sobre `main`. Para rollback, promover el tag anterior (§4.4). |
| `::error::… no se pudo leer el label org.opencontainers.image.revision …`   | La imagen `X.Y.Z` existe pero es anterior a este pipeline (sin label OCI de revisión), así que no se puede probar que sea el mismo artefacto. | Revisar a mano `docker buildx imagetools inspect ghcr.io/…:X.Y.Z`; si la imagen no es la esperada, cortar un tag patch nuevo. No reetiquetar. |
| `::error::No se pudo comprobar si … ya existe …`                        | La verificación de tag existente recibió un error distinto de "no encontrado" (red, permisos, paquete privado). | Revisar el login en GHCR y la visibilidad del paquete (§3.2); reintentar la corrida.                                                     |
| `::error::El digest del release (…) no coincide con el del registro (…)` | Alguien reetiquetó la imagen en GHCR: el tag `X.Y.Z` ahora apunta a otro digest.                       | No reetiquetar nunca. La versión `X.Y.Z` ya está publicada: cortar un patch nuevo (o, si el reetiquetado fue un error, restaurar el digest original). |
| `{"committed":false,"message":"No changes to apply"}` y el servicio queda con `source: null` | Una versión anterior del workflow usaba `railway environment edit … source.image`, que responde exit 0 sin aplicar nada (visto en la primera corrida real de v1.0.0, CLI 5.59). | Actualizar `promote.yml`: la fuente se aplica con la mutación `serviceInstanceUpdate` (`railway api`) y el paso **Verificar la fuente aplicada (read-back)** corta la corrida si `source.image` no es el digest. |
| `::error::La fuente del servicio … no quedó aplicada: se esperaba … y Railway muestra …` | El read-back leyó la configuración real y `source.image` no es el digest promovido: la mutación no persistió el cambio o `RAILWAY_SERVICE_ID` apunta a otro servicio. | Revisar el id del servicio (`railway status --json`) y volver a correr la promoción (§4.2, opción B). En el dashboard, `api → Settings → Source` tiene que mostrar la imagen por digest. |
| `::error::serviceInstanceUpdate devolvió errores …` / `… no confirmó el cambio de fuente …` | El project token no puede escribir la configuración del environment, o los IDs del environment no son de ese proyecto. | Regenerar `RAILWAY_TOKEN` con permiso de escritura (§2.1 paso 9) y revisar `RAILWAY_PROJECT_ID`/`RAILWAY_ENVIRONMENT_ID`/`RAILWAY_SERVICE_ID` (§3.1). |
| `::error::serviceInstanceDeployV2 no devolvió un id de deployment` | La mutación no creó ningún deployment: token sin permiso de deploy o servicio inexistente en ese environment. | Mirar la respuesta en el log del paso, el token y los IDs del environment (§3.1). |
| `::error::El deployment … terminó en FAILED` (o `CRASHED`)                     | El deployment existe pero falló: pre-deploy `db:sync` roto, `DB_*` mal resueltas, `PORT` vacío o la imagen no se pudo bajar (paquete GHCR privado). | Ver `Deployments` en Railway (logs del deployment y del pre-deploy) y `railway logs --service api`; corregir la causa y re-promover el mismo tag. |
| `::error::El deployment … no terminó en 900 s`                                  | El deployment quedó colgado: imagen que no baja, pre-deploy esperando la base o healthcheck que nunca responde. | Revisar el estado en el dashboard; si el servicio terminó sano después, re-promover el mismo tag. |
| `::error::No se pudo resolver el digest de …`                            | La imagen no se publicó (el release falló antes del push) o el paquete no es legible.                   | Revisar la corrida de **Release** y la visibilidad del paquete GHCR (§3.2).                                                            |
| `…/api/health no respondió version=X en 600 s`                          | El servicio no arrancó o arrancó con otra versión: `DB_*` mal resueltas, `JWT_SECRET` ausente, pre-deploy `db:sync` fallido, `PORT` vacío o el dominio apuntando a otro puerto. (Un `PRODUCTION_URL` sin esquema ya no rompe el smoke: el workflow le agrega `https://` y sigue el redirect.) | Ver `railway logs --service api` y `railway status`; revisar los logs del deployment en el dashboard; probar `/api/health` a mano. |
| `::error::Faltan en el environment production: …`                       | Falta un secret o una variable del environment (§3.1).                                                     | Completar los cinco datos exactos (las cuatro variables + el secret `RAILWAY_TOKEN`) y volver a correr el workflow.                                                                     |
| `railway api` responde `not authorized` / `Unauthorized`                     | El project token es de solo lectura (o es de otro proyecto/environment).                                  | Regenerar `RAILWAY_TOKEN` con permiso de escritura sobre el proyecto y el environment `production` (§2.1 paso 9).                       |
| Railway no puede bajar la imagen (`unauthorized` / `not found`)          | El paquete GHCR sigue privado y el servicio no tiene credenciales.                                         | Hacer público el paquete (§3.2) o cargar credenciales de GHCR en Railway.                                                              |

Para depurar desde la terminal: `railway link` (una vez), `railway status`, `railway logs --service api`, `railway variables --service api` (muestra las referencias ya resueltas, salvo los secretos) y `railway connect Postgres` para inspeccionar el esquema.

---

## 5. Crear el primer ADMIN en producción (una sola vez)

El pre-deploy solo corre `db:sync`: crea las tablas vacías, sin usuarios. Hasta que exista un usuario `ADMIN`, `POST /api/auth/login` responde `401` y no se puede operar la API (el resto de la API exige `Authorization: Bearer <token>`).

El primer admin se crea con [`scripts/bootstrap-admin.js`](../scripts/bootstrap-admin.js), que ya viaja dentro de la imagen (`scripts/` se copia en el `Dockerfile`):

| Variable         | Obligatoria | Uso                                                                                                                |
| ---------------- | ----------- | ------------------------------------------------------------------------------------------------------------------ |
| `ADMIN_EMAIL`    | sí          | Email del admin. Se normaliza igual que en la API (trim + minúsculas) y es la clave de idempotencia.                |
| `ADMIN_PASSWORD` | sí          | Contraseña en claro, **solo** el tiempo que dura el bootstrap. Se guarda como hash bcrypt (`$2b$12$…`).             |
| `ADMIN_NAME`     | no          | Nombre visible. Por defecto `Administrator`.                                                                        |

Qué garantiza el script:

- **Valida antes de conectarse** con las mismas reglas que `POST /api/users` (`src/dtos/user.dto.js`): email válido, contraseña de 8 a 72 caracteres, nombre de 2 a 120. Si falta `ADMIN_EMAIL`/`ADMIN_PASSWORD` o el valor no cumple, escribe el error en **stderr** y termina con código `1` **sin tocar la base**.
- **Es idempotente**: si el email ya existe no modifica nada (ni rol, ni contraseña, ni estado) y termina con código `0` con `Admin user <email> already exists: nothing to do`. Para cambiar la contraseña después hay que usar `PATCH /api/users/:id` con el token del admin, no volver a correr el script.
- **Nunca imprime la contraseña ni el hash**: solo el email y si el usuario se creó o ya existía.

### 5.1 Ejecutarlo dentro del servicio (camino recomendado)

La base de Railway **no está expuesta**: `DB_HOST` es una reference variable que resuelve a `postgres.railway.internal`, un hostname que solo existe dentro de la red privada del proyecto. Por eso `railway run npm run db:bootstrap-admin` **no sirve**: [`railway run`](https://docs.railway.com/reference/cli-api) ejecuta el comando **en tu máquina** con las variables del environment, así que el proceso intentaría conectarse a `postgres.railway.internal` desde tu red y fallaría. La forma correcta es ejecutarlo **dentro del contenedor del servicio `api`**, que sí está en esa red.

1. **Cargar las variables solo en el servicio `api`** (nunca en el repositorio, nunca en la imagen). Desde el dashboard: `api → Variables → New Variable`, o con la CLI, que además dispara un redeploy para que la instancia nueva las tenga:

   ```bash
   railway link                                    # una sola vez
   railway variable set ADMIN_EMAIL=tu-email@dominio.com --service api
   railway variable set ADMIN_NAME="Ariel Duarte" --service api
   echo "tu-password-elegida" | railway variable set ADMIN_PASSWORD --stdin --service api
   ```

   El `--stdin` evita que la contraseña quede en el historial del shell. Esperar a que el servicio vuelva a estar sano (`railway logs --service api`) antes del paso siguiente: el `railway ssh` se conecta a la instancia activa.

2. **Abrir una shell dentro del servicio y correr el script una sola vez**:

   ```bash
   railway ssh --service api
   # ya dentro del contenedor, con las DB_* y las ADMIN_* del servicio:
   npm run db:bootstrap-admin
   # Admin user tu-email@dominio.com created
   exit
   ```

3. **Verificar el login** (esto se puede hacer desde cualquier máquina):

   ```bash
   curl -s -X POST https://hospital-api-production-xxxx.up.railway.app/api/auth/login \
     -H 'Content-Type: application/json' \
     -d '{"email":"tu-email@dominio.com","password":"tu-password-elegida"}'
   # {"data":{"accessToken":"eyJhbGciOi…","tokenType":"Bearer","expiresIn":900,…}}
   ```

   Con ese `accessToken`, `GET /api/auth/me` devuelve `"role": "ADMIN"`. Con el admin ya se puede crear el catálogo (especialidades, doctores, enfermeros) por la API.

4. **Borrar `ADMIN_PASSWORD` de las variables del servicio.** Es lo único que evita que la contraseña quede guardada en Railway después del bootstrap:

   ```bash
   railway variable delete ADMIN_PASSWORD --service api
   ```

   En el dashboard: `api → Variables → ADMIN_PASSWORD → Delete`. Opcionalmente borrar también `ADMIN_EMAIL` y `ADMIN_NAME` (no son secretos, pero el script ya no los necesita). **Re-ejecutar el script después de esto falla con `Missing required environment variable: ADMIN_PASSWORD` y no toca la base**: es el comportamiento esperado.

> [!IMPORTANT]
> El `railway ssh` se hace sobre la instancia activa de la imagen promovida, así que corre el `scripts/bootstrap-admin.js` de ese digest. Si el servicio tiene más de una réplica, el script se ejecuta una vez en la instancia a la que te conectaste; el `findOrCreate` por email más el índice único de `users.email` impiden duplicados aunque se corra desde dos instancias a la vez.

### 5.2 Alternativa: `railway run` desde la máquina (requiere exponer la base)

Si algún día el servicio `Postgres` tiene **TCP Proxy** (público), `railway run` funciona, pero hay que apuntar `DB_HOST`/`DB_PORT` al proxy porque las variables del servicio traen el host privado:

```bash
# Valores del TCP Proxy del servicio Postgres (dashboard → Postgres → Settings → Networking)
DB_HOST=<tcp-proxy-domain> DB_PORT=<tcp-proxy-port> \
ADMIN_EMAIL=tu-email@dominio.com ADMIN_PASSWORD='tu-password-elegida' \
railway run --service api -- npm run db:bootstrap-admin
```

No es el camino recomendado: expone la base a internet solo para un comando que se corre una vez.

### 5.3 `npm run db:seed` NO se usa en producción

`npm run db:seed` crea usuarios con **contraseñas fijas escritas en el código** (`admin@hospital.local` / `Admin123!`, `doctor@hospital.local` / `Doctor123!`, `receptionist@hospital.local` / `Receptionist123!`), documentadas en el README §8. El repositorio es público: cualquiera puede leerlas y entrar como `ADMIN` a la API de producción. **Nunca** lo agregues al pre-deploy ni lo corras contra la base de Railway. En producción:

- Usuarios: solo el primero con `npm run db:bootstrap-admin`; los demás, por `POST /api/users` con el token del admin.
- Catálogo: las especialidades se crean por la API (`POST /api/specialties`), no con el seed.

---

## 6. Pendientes conocidos

- **Especialidades y datos iniciales de producción.** El bootstrap del §5 crea el primer `ADMIN`; el catálogo de especialidades, doctores y enfermeros se carga por la API con ese admin. No hay seed de producción ni migraciones de datos iniciales.
- **`npm run db:seed` no se usa en producción** (§5.3): siembra credenciales fijas y públicas. Tampoco está en el pre-deploy de Railway.
- **`sync` en lugar de migraciones.** `npm run db:sync` es una decisión temporal (S4, L3): `alter: true` puede borrar columnas con datos. Mientras no haya migraciones (trabajo posterior del curso), cada cambio de modelos exige leer el SQL del pre-deploy antes de aprobar la promoción, y el rollback de la app no revierte el esquema.
- **El pipeline ya corrió una vez en GitHub (y encontró dos bugs silenciosos).** La primera corrida real fue la de v1.0.0 (run 47866924935): `railway environment edit … source.image` respondió `{"committed":false,"message":"No changes to apply"}` con exit 0 y el servicio quedó con `source: null`; `railway redeploy --from-source` respondió `{"success":true}` sin desplegar nada; y el smoke falló porque `PRODUCTION_URL` estaba cargada sin esquema. `promote.yml` ahora aplica la fuente con `serviceInstanceUpdate`, verifica el resultado con un read-back, despliega con `serviceInstanceDeployV2`, espera el estado del deployment y normaliza `PRODUCTION_URL`. Falta re-ejecutar la promoción de v1.0.0 (opción B de §4.2) para confirmar el camino completo en Actions.
- **Solo producción (S5).** No hay staging: el único gate entre un tag y los usuarios es la aprobación del environment más el smoke test. Y como la imagen es pública, cualquiera puede descargarla; el contenido de la imagen no tiene secretos (`.dockerignore` excluye los archivos de entorno), pero es una decisión consciente.
- **Escalado y límite de login.** El contador de intentos de login vive en memoria del proceso: con más de una réplica en Railway, cada réplica cuenta por su lado. Con una sola réplica el límite se comporta como está documentado.

---

## Referencias

- [Docker — Build Once, Deploy Many](https://docs.docker.com/build/building/best-practices/)
- [GitHub Actions — Reusable workflows](https://docs.github.com/en/actions/using-workflows/reusing-workflows)
- [GitHub — Deployment environments](https://docs.github.com/en/actions/deployment/targeting-different-environments/using-environments-for-deployment)
- [GitHub — Rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets)
- [Semantic Versioning 2.0.0](https://semver.org/lang/es/)
- [Railway — Deploy from a Docker image](https://docs.railway.com/guides/docker-images)
- [Railway — Variables and reference variables](https://docs.railway.com/guides/variables)
- [Railway CLI](https://docs.railway.com/reference/cli-api)

---

<sub>[⬅ Volver al README principal](../README.md) · [Guía de ejecución](guia-ejecucion.md)</sub>
