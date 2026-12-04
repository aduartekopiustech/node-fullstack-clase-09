# Issue #7 — Hardening OWASP: `helmet` y límite de intentos de login

> Tarea 015 — Autenticación y autorización en Hospital API. Issue: [#7](https://github.com/aduartekopiustech/node-fullstack-clase-09/issues/7) · Rama: `feat/7-owasp-hardening`.

---

## Qué se hizo

La sección 6 del README (OWASP API Security Top 10) propone una lista mínima de endurecimiento para Express. Antes de este issue la API no enviaba cabeceras de seguridad y `POST /api/auth/login` aceptaba intentos ilimitados, así que se podía probar contraseñas por fuerza bruta. El límite de body (`express.json({ limit: "100kb" })`) ya estaba aplicado.

| Riesgo OWASP                                  | Qué se agregó                                                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| **API2:2023 — Broken Authentication**         | Límite de intentos en `POST /api/auth/login` (por defecto 10 cada 15 minutos por IP) → `429`.           |
| **API4:2023 — Unrestricted Resource Consumption** | El mismo limitador corta el login antes de parsear el body o consultar la base (y de calcular bcrypt). |
| **API8:2023 — Security Misconfiguration**     | `helmet` en todas las respuestas, sin `X-Powered-By`, con una CSP que Swagger UI soporta.              |

En detalle:

- **`helmet()`** se aplica antes de cualquier ruta: todas las respuestas (API, errores `401`/`404`/`429`, `/docs`, `/openapi.yaml`) llevan `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, `Origin-Agent-Cluster`, `X-DNS-Prefetch-Control`, `X-Download-Options`, `X-Permitted-Cross-Domain-Policies` y `X-XSS-Protection: 0`. `X-Powered-By` no se envía (`app.disable("x-powered-by")` se mantiene y `helmet` también la quita).
- **CSP**: la de `helmet` por defecto **sin** `upgrade-insecure-requests` (ver Decisiones). La política servida en `/docs/` (y en el resto de las rutas) es exactamente:

  ```text
  default-src 'self';base-uri 'self';font-src 'self' https: data:;form-action 'self';frame-ancestors 'self';img-src 'self' data:;object-src 'none';script-src 'self';script-src-attr 'none';style-src 'self' https: 'unsafe-inline'
  ```

- **Swagger UI**: el inicializador (`/docs/swagger-initializer.js`) agrega `validatorUrl: "none"`.
- **`express-rate-limit`** en `POST /api/auth/login` (solo ese método y esa ruta): 10 intentos cada 15 minutos por IP por defecto, cabeceras estándar `RateLimit-Policy` y `RateLimit` (`standardHeaders: "draft-7"`, `legacyHeaders: false`) y, superado el límite, `429` con `Retry-After` y el formato de error estándar del proyecto:

  ```json
  { "error": { "code": "TOO_MANY_REQUESTS", "message": "Too many login attempts, please try again later" } }
  ```

- **Configurable**: `createApp({ loginRateLimit: { limit, windowMs } })` o las variables opcionales `LOGIN_RATE_LIMIT_MAX` y `LOGIN_RATE_LIMIT_WINDOW_MS`.
- **OpenAPI**: `POST /api/auth/login` documenta el `429` (respuesta `TooManyLoginAttempts` con el schema `Error`, el ejemplo exacto y las cabeceras `RateLimit-Policy`, `RateLimit` y `Retry-After`).

## Archivos modificados

- `package.json` / `package-lock.json`: dependencias `helmet` (8.x) y `express-rate-limit` (8.x).
- `src/app.js`: `helmet` con la CSP ajustada, limitador montado con `app.post("/api/auth/login", loginLimiter)` antes de `express.json()`, `createApp({ loginRateLimit })` y `validatorUrl: "none"` en el inicializador de Swagger.
- `src/config/rate-limit.js` (nuevo): valores por defecto, lectura y validación de `LOGIN_RATE_LIMIT_MAX` / `LOGIN_RATE_LIMIT_WINDOW_MS` y de las opciones de `createApp`.
- `src/middlewares/rate-limit.middleware.js` (nuevo): `createLoginLimiter(options)`; al superar el límite llama a `next(new AppError(..., { status: 429, code: "TOO_MANY_REQUESTS" }))` para que `error.middleware.js` arme el cuerpo.
- `test/hardening.test.js` (nuevo): cabeceras, CSP y limitador vía HTTP.
- `test/setup.js`: el cliente compartido `request` usa `createApp({ loginRateLimit: { limit: 1000 } })`.
- `test/openapi.test.js`: verifica el `429` documentado en el login.
- `docs/openapi.yaml`: `429` en `POST /api/auth/login`, respuesta `TooManyLoginAttempts` y nota en la descripción del login.
- `docs/guia-ejecucion.md`: variables nuevas, sección "Endurecimiento", checklist y cantidad de tests.
- `docs/tarea-015/issue-07-hardening-owasp.md` (este archivo).

## Decisiones

- **CSP: quitar solo `upgrade-insecure-requests`.** Revisamos lo que carga Swagger UI (`node_modules/swagger-ui-dist/index.html` y nuestro `/docs/swagger-initializer.js`): tres scripts y dos hojas de estilo del mismo origen, sin scripts inline; estilos inline e íconos `data:` generados por la interfaz; `fetch` de `/openapi.yaml` y de **Try it out** al mismo origen. Todo eso lo permite la política por defecto de `helmet` (`script-src 'self'`, `style-src 'self' https: 'unsafe-inline'`, `img-src 'self' data:`, `default-src 'self'` para `connect-src`). El único problema es `upgrade-insecure-requests`: si abres `/docs` por `http` desde otro host (por ejemplo `http://192.168.0.10:3000/docs/` en la LAN), el navegador reescribe los assets y las peticiones de **Try it out** a `https://`, que el servidor de desarrollo no atiende, y Swagger UI queda en blanco. Como todos nuestros recursos son relativos al mismo origen, detrás de TLS esa directiva no aporta nada; en producción HTTPS lo impone `Strict-Transport-Security` (que los navegadores ignoran cuando se recibe por `http`, así que no molesta en desarrollo). No se agregó `'unsafe-eval'` ni comodines en `script-src` (el bundle solo usa `new Function` como alternativa de `globalThis`, que no se ejecuta en navegadores actuales).
- **`validatorUrl: "none"` en vez de ampliar `img-src`.** Cuando la URL del contrato no es `localhost`, Swagger UI muestra un badge que es una imagen de `https://validator.swagger.io`. La CSP la bloquearía (error en la consola) y además le enviaría la URL del contrato a un tercero. Desactivar el badge mantiene `img-src 'self' data:`.
- **Limitador solo en `POST /api/auth/login`.** Se monta con `app.post(...)` (no `app.use("/api/auth/login", ...)` como en el fragmento del README) para que otros métodos sobre la misma ruta sigan respondiendo `404` normal y el resto de la API no tenga límite. Va después de `cors` (el navegador puede leer el `429`) y antes de `express.json()`: un intento bloqueado no parsea el body, no consulta la base ni calcula bcrypt.
- **Se cuentan todos los intentos.** Igual que el ejemplo del README (sin `skipSuccessfulRequests`): exitosos, con credenciales incorrectas y con body inválido. Así un atacante no puede intercalar logins válidos para reiniciar el contador, y el límite también frena el consumo de CPU de bcrypt.
- **`429` por el manejador de errores.** El `handler` del limitador lanza un `AppError` con `status: 429` y `code: "TOO_MANY_REQUESTS"`; `error.middleware.js` arma `{ error: { code, message } }` como en el resto de la API. Las cabeceras `RateLimit*` y `Retry-After` ya quedan puestas por el limitador.
- **Configuración y fallo rápido.** Prioridad: opciones de `createApp({ loginRateLimit })` > `LOGIN_RATE_LIMIT_MAX` / `LOGIN_RATE_LIMIT_WINDOW_MS` > valores por defecto (10 y 900000). Las variables son opcionales: si no están (o están vacías) se usa el valor por defecto. Si tienen un valor que no es un entero positivo (`abc`, `0`, `-5`, `1.5`, `15m`...), `createApp()` lanza `LOGIN_RATE_LIMIT_MAX must be a positive integer` (o `LOGIN_RATE_LIMIT_WINDOW_MS ...`) y el servidor termina con `Failed to start server: ...`, igual que con `JWT_SECRET`. Elegimos fallar en vez de volver al valor por defecto en silencio: un error de tipeo no debería dejar la API con un límite que nadie pidió.
- **Tests sin disparar el límite por accidente.** `node --test` corre cada archivo en su propio proceso y cada `createApp()` tiene su propio contador. `test/auth-login.test.js` hace 12 logins con el cliente compartido de `test/setup.js`, más que el límite por defecto; por eso ese cliente usa `limit: 1000` (vía la opción, no apagando el limitador). `test/hardening.test.js` arma apps propias con `limit: 3` y prueba también los valores por defecto (`RateLimit-Policy: 10;w=900`).
- **Contador en memoria.** Con un solo proceso alcanza el store en memoria de `express-rate-limit`. El contador se reinicia al terminar la ventana o al reiniciar el servidor. Con varias instancias detrás de un balanceador haría falta un store compartido (Redis) y configurar `trust proxy` para que la IP sea la del cliente; queda fuera del alcance de la clase.

## Cómo probarlo manualmente

Requisitos: contenedor `hospitaldb` arriba (`docker compose up -d --wait`), `.env` con `JWT_SECRET` (ver [`docs/guia-ejecucion.md`](../guia-ejecucion.md)), usuarios de prueba sembrados (`npm run db:seed`) y el servidor corriendo (`npm run dev`) sin `LOGIN_RATE_LIMIT_MAX` ni `LOGIN_RATE_LIMIT_WINDOW_MS` definidas (valores por defecto).

### 1. Cabeceras de `helmet`

```bash
curl -I http://localhost:3000/api/health
```

Salida esperada (el orden, `Date`, `ETag` y `Connection` pueden variar):

```text
HTTP/1.1 200 OK
Content-Security-Policy: default-src 'self';base-uri 'self';font-src 'self' https: data:;form-action 'self';frame-ancestors 'self';img-src 'self' data:;object-src 'none';script-src 'self';script-src-attr 'none';style-src 'self' https: 'unsafe-inline'
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-origin
Origin-Agent-Cluster: ?1
Referrer-Policy: no-referrer
Strict-Transport-Security: max-age=31536000; includeSubDomains
X-Content-Type-Options: nosniff
X-DNS-Prefetch-Control: off
X-Download-Options: noopen
X-Frame-Options: SAMEORIGIN
X-Permitted-Cross-Domain-Policies: none
X-XSS-Protection: 0
Vary: Origin
Content-Type: application/json; charset=utf-8
Content-Length: 15
ETag: W/"f-VaSQ4oDUiZblZNAEkkN+sX+q3Sg"
Date: ...
```

No aparece `X-Powered-By: Express`. Las mismas cabeceras salen en `curl -I http://localhost:3000/docs/`.

### 2. Límite de intentos de login: `401` × 10 y luego `429`

```bash
for i in $(seq 1 11); do
  echo "--- intento $i"
  curl -s -i -X POST http://localhost:3000/api/auth/login \
    -H 'Content-Type: application/json' \
    -d '{"email":"admin@hospital.local","password":"wrong"}' \
    | grep -iE '^HTTP/|^ratelimit|^retry-after|^\{'
done
```

Salida esperada (los segundos de `reset` y `Retry-After` bajan con el tiempo):

```text
--- intento 1
HTTP/1.1 401 Unauthorized
RateLimit-Policy: 10;w=900
RateLimit: limit=10, remaining=9, reset=900
{"error":{"code":"INVALID_CREDENTIALS","message":"Invalid credentials"}}
--- intento 2
HTTP/1.1 401 Unauthorized
RateLimit-Policy: 10;w=900
RateLimit: limit=10, remaining=8, reset=900
{"error":{"code":"INVALID_CREDENTIALS","message":"Invalid credentials"}}
...
--- intento 10
HTTP/1.1 401 Unauthorized
RateLimit-Policy: 10;w=900
RateLimit: limit=10, remaining=0, reset=898
{"error":{"code":"INVALID_CREDENTIALS","message":"Invalid credentials"}}
--- intento 11
HTTP/1.1 429 Too Many Requests
RateLimit-Policy: 10;w=900
RateLimit: limit=10, remaining=0, reset=898
Retry-After: 898
{"error":{"code":"TOO_MANY_REQUESTS","message":"Too many login attempts, please try again later"}}
```

Mientras dure la ventana, también un login **válido** responde `429` (cuentan todos los intentos):

```bash
curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@hospital.local","password":"Admin123!"}'
# {"error":{"code":"TOO_MANY_REQUESTS","message":"Too many login attempts, please try again later"}} 429
```

El resto de la API no tiene límite:

```bash
curl -s -w ' %{http_code}\n' http://localhost:3000/api/health
# {"status":"ok"} 200
```

El límite se reinicia al terminar la ventana (15 minutos desde el primer intento) o al reiniciar el servidor (`Ctrl + C` y `npm run dev`; con `npm run dev`, guardar un archivo de `src/` también lo reinicia). Para probar con otros valores: `LOGIN_RATE_LIMIT_MAX=3 LOGIN_RATE_LIMIT_WINDOW_MS=60000 npm run dev` (el cuarto intento responde `429` y `RateLimit-Policy: 3;w=60`). Con `LOGIN_RATE_LIMIT_MAX=abc npm run dev` el servidor no arranca: `Failed to start server: LOGIN_RATE_LIMIT_MAX must be a positive integer`.

### 3. Swagger UI sigue funcionando con la CSP (en el navegador)

1. Reinicia el servidor si acabas de hacer el paso 2 (para poder hacer login).
2. Abre [http://localhost:3000/docs/](http://localhost:3000/docs/) con las herramientas de desarrollo abiertas (pestaña **Console**).
3. La interfaz carga con las 36 operaciones y **no** hay errores `Refused to load ...` / `Content Security Policy` en la consola.
4. En la pestaña **Network**, la respuesta de `/docs/` muestra la cabecera `Content-Security-Policy` de arriba y ninguna petición queda bloqueada (`blocked:csp`).
5. `POST /api/auth/login` → **Try it out** → **Execute** con el cuerpo de ejemplo → `200` con `accessToken`. Pulsa **Authorize**, pega el token (sin `Bearer`) y ejecuta `GET /api/auth/me` → `200`.
6. Opcional (red local): abre `http://<IP-de-tu-máquina>:3000/docs/` desde otro equipo de la red. Debe cargar igual y las peticiones de **Try it out** deben ir por `http://` (no hay `upgrade-insecure-requests`).

### Qué quedó verificado y qué falta verificar a mano

- **Verificado durante el desarrollo** (prueba descartable con `node:test` sobre `createApp()` escuchando en un puerto efímero contra `hospital_test`, con la configuración por defecto, ejecutando los mismos comandos `curl` de arriba; no forma parte de la suite): la salida de `curl -I` de la sección 1, la CSP exacta de `/docs/`, el bucle de 11 intentos de la sección 2 (`401` × 10 con `remaining` de 9 a 0, `429` en el 11.º con `Retry-After` y el cuerpo exacto), el login válido bloqueado con `429`, `GET /api/health` `200` después del límite y el arranque de `src/server.js` con `LOGIN_RATE_LIMIT_MAX=abc` (código `1`, `Failed to start server: LOGIN_RATE_LIMIT_MAX must be a positive integer`).
- **Pendiente de verificar en el navegador** (no hay tests de navegador en el repositorio): que Swagger UI cargue sin errores de CSP en la consola y que **Authorize** y **Try it out** sigan funcionando (sección 3), también desde una IP de la LAN. Los tests solo comprueban las cabeceras que el servidor envía, no cómo las interpreta el navegador.

## Tests automatizados

```bash
npm test
```

Corre contra la base aislada `hospital_test` (nunca contra `hospitaldb`) y necesita `JWT_SECRET` en `.env.test`. Resultado esperado: `310` tests, `0` fallos.

`test/hardening.test.js` (cada caso arma su propia app con `createApp()`):

- Cabeceras de `helmet` (valores exactos) y ausencia de `x-powered-by` en respuestas `200` (`/api/health`), `401` (`/api/patients` sin token) y `404`; los cuerpos de esas rutas no cambian.
- CSP de `/docs/`: exactamente la de `helmet` sin `upgrade-insecure-requests`; `script-src 'self'`, `script-src-attr 'none'`, `style-src` con `'unsafe-inline'`, `img-src` con `data:`, `default-src 'self'` sin `connect-src` propio, sin `'unsafe-eval'` ni comodines en `script-src`. La misma política en `/docs/swagger-ui-bundle.js`, `/docs/swagger-initializer.js` y `/openapi.yaml`, y `validatorUrl: "none"` en el inicializador.
- Con `limit: 3`: body inválido (`400`), contraseña incorrecta (`401`) y login válido (`200`) cuentan; el 4.º intento, aunque sea válido, responde `429` con el cuerpo exacto, `RateLimit-Policy: 3;w=60`, `RateLimit`, `Retry-After` y sin cabeceras `X-RateLimit-*`.
- Credenciales incorrectas: `401, 401, 401, 429`.
- Después del límite, `GET /api/health` y `GET /api/auth/me` siguen en `200` (sin cabecera `RateLimit`) y `GET /api/auth/login` sigue en `404 ROUTE_NOT_FOUND`.
- Una app nueva no hereda el contador.
- Configuración: por defecto `RateLimit-Policy: 10;w=900`; `LOGIN_RATE_LIMIT_MAX=2` y `LOGIN_RATE_LIMIT_WINDOW_MS=30000` → `2;w=30`; las opciones de `createApp` pisan las variables; valores inválidos en variables u opciones lanzan el error exacto.

`test/openapi.test.js` además verifica que `POST /api/auth/login` documente el `429` con el schema `Error` y el ejemplo `TOO_MANY_REQUESTS` exacto.
