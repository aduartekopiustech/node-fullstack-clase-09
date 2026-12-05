<div align="center">

<a href="https://nodejs.org/en" target="_blank"><img src="https://user-images.githubusercontent.com/3438503/260495760-ca5d8c24-b382-43d9-8fbe-d905b4b208f0.png" width="260" alt="Logo de Node.js" /></a>

# Clase 9 de Node.js

### Kopius · The Academy · Cohort 05 · M3

**API REST: Autenticación y Autorización de usuarios via JSON Web Tokens (JWT)**

![Node.js](https://img.shields.io/badge/Node.js-26.x_LTS-5FA04E?style=for-the-badge&logo=nodedotjs&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-ES_Modules-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)
![JWT](https://img.shields.io/badge/JWT-HS256-000000?style=for-the-badge&logo=jsonwebtokens&logoColor=white)
![OpenAPI](https://img.shields.io/badge/Swagger-OpenAPI_3.2-85EA2D?style=for-the-badge&logo=swagger&logoColor=black)

</div>

---

> [!NOTE]
> En esta clase continuamos evolucionando la **Hospital REST API** construida en la Clase 8. Incorporamos autenticación sin estado (_stateless_) con **JSON Web Tokens (JWT)**, control de acceso basado en roles mediante middlewares, consulta del perfil autenticado, endurecimiento de seguridad alineado con **OWASP API Security Top 10** y documentación interactiva de endpoints protegidos en **Swagger / OpenAPI**.

## Mapa de planificación de la clase

| Bloque                     | Objetivo pedagógico                                                                               | Entregable en el proyecto                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| **1. Tokens**              | Comprender por qué las APIs REST modernas adoptan tokens _stateless_ frente a sesiones en memoria | Modelo conceptual de identidad y permisos                 |
| **2. Login y contraseñas** | Almacenar credenciales con _hashing_ adaptativo y validar credenciales de forma segura            | Endpoint `POST /api/auth/login`                           |
| **3. Anatomía de JWT**     | Firmar tokens, diseñar _claims_ mínimos e inspeccionar tokens en `jwt.io`                         | Utilidad `issueAccessToken` + variables de entorno        |
| **4. Protección de rutas** | Interceptar peticiones, validar firma/expiración y restringir acciones por rol                    | Middlewares `authenticate` y `authorize`                  |
| **5. Usuario autenticado** | Recuperar el perfil vigente a partir de la identidad verificada del token                         | Endpoint `GET /api/auth/me`                               |
| **6. Seguridad OWASP**     | Mitigar los riesgos más frecuentes en APIs REST (BOLA, BOPLA, BFLA, fuerza bruta)                 | Validaciones, DTOs seguros y políticas HTTP               |
| **7. Tarea 015 + Desafío** | Proteger **Hospital API**, habilitar `Bearer` en Swagger e introducir **Refresh Tokens**          | API protegida + OpenAPI actualizado + flujo de renovación |

---

## CONTENIDO

1. [Introducción a los tokens](#1-introducción-a-los-tokens)
2. [Login y contraseñas](#2-login-y-contraseñas)
3. [JWT: generación, estructura e inspección](#3-jwt-generación-estructura-e-inspección)
4. [Protección de rutas con token y middlewares](#4-protección-de-rutas-con-token-y-middlewares)
5. [Obtener información del usuario autenticado](#5-obtener-información-del-usuario-autenticado)
6. [Seguridad basada en OWASP Top 10 para REST Security](#6-seguridad-basada-en-owasp-top-10-para-rest-security)
7. [Tarea 015: Autenticación y autorización en Hospital API](#7-tarea-015-autenticación-y-autorización-en-hospital-api)
8. [Guía de uso de la API](#8-guía-de-uso-de-la-api)
9. [Swagger UI](#9-swagger-ui)
10. [Tecnologías](#10-tecnologías)
11. [DER y relaciones](#11-der-y-relaciones)
12. [Referencias](#12-referencias)

---

## 1. Introducción a los tokens

Antes de escribir código de seguridad conviene separar tres responsabilidades distintas dentro de una API REST:

| Concepto            | Pregunta que responde                               | Ejemplo en Hospital API                             |
| ------------------- | --------------------------------------------------- | --------------------------------------------------- |
| **Autenticación**   | ¿Quién realiza la petición?                         | Validar `email` y `password` en `/api/auth/login`   |
| **Autorización**    | ¿Qué tiene permitido hacer esa identidad?           | Permitir que solo `ADMIN` elimine registros médicos |
| **Token de acceso** | ¿Cómo demuestra su identidad en cada petición HTTP? | Enviar `Authorization: Bearer <token>` firmado      |

### ¿Qué problemas resolvieron los tokens?

En arquitecturas web clásicas basadas en **sesiones de servidor (_stateful_)**, el servidor crea una sesión en memoria o base de datos al iniciar sesión y entrega un `sessionId` mediante una cookie. A medida que las aplicaciones evolucionaron hacia APIs consumidas por múltiples clientes y desplegadas en múltiples instancias, aparecieron limitaciones claras:

| Problema con sesiones tradicionales                                                                                                                                                                                                | Cómo lo resuelven los tokens (_stateless_)                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Estado acoplado a la memoria del servidor:** si una API escala horizontalmente a varias instancias detrás de un balanceador, otra instancia no conoce la sesión local sin infraestructura adicional (Redis o _sticky sessions_). | El token contiene los datos de identidad firmados criptográficamente; cualquier instancia con la clave de verificación valida el token sin consultar memoria local. |
| **Clientes heterogéneos (Web SPA, Mobile, CLI, servicios B2B):** las cookies dependen del modelo de navegador y políticas de dominio.                                                                                              | El estándar `Authorization: Bearer <token>` funciona de manera uniforme en navegadores, apps móviles nativas e integraciones servidor a servidor.                   |
| **Dominios cruzados (CORS y microservicios):** compartir cookies entre dominios distintos exige configuraciones delicadas de `SameSite` y exposición a CSRF.                                                                       | El cliente adjunta explícitamente la cabecera HTTP hacia la API autorizada, simplificando el consumo entre dominios independientes.                                 |
| **Acoplamiento entre autenticación y negocio:** cada servicio debía consultar el almacén central de sesiones en cada lectura.                                                                                                      | Un servicio emisor firma el token y los demás servicios verifican la firma de forma autónoma.                                                                       |

> [!IMPORTANT]
> **Compromiso de diseño (_tradeoff_):** como un token _stateless_ es válido mientras su firma sea correcta y no haya expirado, no se invalida automáticamente en todos los clientes al cambiar permisos si tiene una vida larga. Por eso los **Access Tokens** deben tener tiempos de expiración breves (por ejemplo, `15m`).

<sub>[⬆ Volver al índice](#contenido)</sub>

---

## 2. Login y contraseñas

### Instalación de dependencias

```bash
npm install jsonwebtoken bcrypt
```

### Almacenamiento seguro de contraseñas

Las contraseñas **jamás** se guardan en texto plano ni con funciones de resumen rápidas (`MD5`, `SHA-1`, `SHA-256`). Se utiliza un algoritmo de _hashing_ adaptativo para contraseñas como **bcrypt** (o **Argon2id**), que incorpora una _sal_ aleatoria única por usuario y un factor de costo configurable:

```javascript
import bcrypt from "bcrypt";

const SALT_ROUNDS = 12;

export const hashPassword = async (plainPassword) => {
  return bcrypt.hash(plainPassword, SALT_ROUNDS);
};

export const verifyPassword = async (plainPassword, passwordHash) => {
  return bcrypt.compare(plainPassword, passwordHash);
};
```

### Creación de la ruta `POST /api/auth/login`

```mermaid
sequenceDiagram
    participant C as Cliente
    participant API as POST /api/auth/login
    participant DB as Base de Datos

    C->>API: { email, password }
    API->>DB: Buscar usuario por email
    DB-->>API: Usuario (con passwordHash y role)
    API->>API: bcrypt.compare(password, passwordHash)
    alt Credenciales válidas
        API->>API: Firmar Access Token (JWT)
        API-->>C: 200 OK { accessToken, tokenType: "Bearer", expiresIn }
    else Email inexistente o contraseña incorrecta
        API-->>C: 401 Unauthorized { error: INVALID_CREDENTIALS }
    end
```

Ejemplo de controlador y ruta de autenticación:

```javascript
// src/controllers/auth.controller.js
import { verifyPassword } from "../utils/password.js";
import { issueAccessToken } from "../utils/jwt.js";
import { UserRepository } from "../repositories/user.repository.js";

export const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    const user = await UserRepository.findByEmailWithPassword(email);
    const isValid = user
      ? await verifyPassword(password, user.passwordHash)
      : false;

    if (!isValid) {
      return res.status(401).json({
        error: {
          code: "INVALID_CREDENTIALS",
          message: "Invalid email or password",
        },
      });
    }

    const accessToken = issueAccessToken(user);

    return res.status(200).json({
      accessToken,
      tokenType: "Bearer",
      expiresIn: 900,
    });
  } catch (error) {
    next(error);
  }
};
```

```javascript
// src/routes/auth.routes.js
import { Router } from "express";
import { login, getAuthenticatedUser } from "../controllers/auth.controller.js";
import { authenticate } from "../middlewares/auth.middleware.js";

const authRouter = Router();

authRouter.post("/login", login);
authRouter.get("/me", authenticate, getAuthenticatedUser);

export default authRouter;
```

```javascript
// Registro en src/app.js
app.use("/api/auth", authRouter);
```

> [!TIP]
> **Prevención de enumeración de cuentas:** ante un correo inexistente o una contraseña errónea, el endpoint debe devolver exactamente el mismo código `401` y el mismo mensaje genérico (`Invalid email or password`), sin revelar cuál de los dos datos falló.

<sub>[⬆ Volver al índice](#contenido)</sub>

---

## 3. JWT: generación, estructura e inspección

Un **JSON Web Token (JWT)** definido en el estándar [RFC 7519](https://www.rfc-editor.org/rfc/rfc7519) es una cadena compacta compuesta por **tres segmentos codificados en Base64URL** y separados por puntos:

```text
xxxxx.yyyyy.zzzzz
Header.Payload.Signature
```

| Segmento      | Contenido                                                          | Propósito                                                                       |
| ------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| **Header**    | `{ "alg": "HS256", "typ": "JWT" }`                                 | Declara el algoritmo criptográfico de firma y el tipo de token                  |
| **Payload**   | `{ "sub": "42", "role": "DOCTOR", "iss": "hospital-api", ... }`    | Transporta las declaraciones (_claims_) sobre la identidad y metadatos          |
| **Signature** | `HMACSHA256(base64Url(header) + "." + base64Url(payload), secret)` | Garantiza integridad y autenticidad: detecta cualquier alteración del contenido |

### Explicación de campos (_Claims_)

| Claim                     | Tipo          | Significado y uso recomendado                                                     |
| ------------------------- | ------------- | --------------------------------------------------------------------------------- |
| `sub` (_Subject_)         | Estándar      | Identificador único e inmutable del usuario (por ejemplo, `"42"` o UUID)          |
| `iss` (_Issuer_)          | Estándar      | Sistema que emitió el token (`"hospital-api"`)                                    |
| `aud` (_Audience_)        | Estándar      | Destinatario previsto del token (`"hospital-clients"`)                            |
| `iat` (_Issued At_)       | Estándar      | Marca temporal Unix (segundos) en que fue emitido                                 |
| `exp` (_Expiration Time_) | Estándar      | Marca temporal Unix tras la cual el token debe ser rechazado                      |
| `role`                    | Personalizado | Rol de negocio (`"ADMIN"`, `"DOCTOR"`, `"RECEPTIONIST"`) para autorización rápida |

### Generación de JWT en Node.js

```javascript
// src/utils/jwt.js
import jwt from "jsonwebtoken";

export const issueAccessToken = (user) => {
  return jwt.sign(
    {
      sub: String(user.id),
      role: user.role,
    },
    process.env.JWT_SECRET,
    {
      algorithm: "HS256",
      issuer: "hospital-api",
      audience: "hospital-clients",
      expiresIn: "15m",
    },
  );
};
```

> [!WARNING]
> `JWT_SECRET` debe ser una cadena aleatoria de alta entropía (mínimo 32 bytes / 256 bits para `HS256`), definida únicamente en variables de entorno y distinta para desarrollo, pruebas y producción. Nunca debe subirse al repositorio.

### Inspección desde `jwt.io`: decodificar vs. desencriptar

> [!IMPORTANT]
> **Aclaración conceptual crítica:** suele hablarse coloquialmente de _"desencriptar un JWT"_, pero un JWT firmado estándar (**JWS**) **no está cifrado: solo está codificado en Base64URL y firmado**. Cualquier persona o script que intercepte el token puede leer su `Header` y su `Payload` sin conocer el `JWT_SECRET`. Nunca incluyas contraseñas, historias clínicas, documentos sensibles ni secretos dentro del payload.

#### Ejemplo práctico en [jwt.io](https://jwt.io)

1. Ejecuta `POST /api/auth/login` y copia el valor de `accessToken` recibido.
2. Abre [https://jwt.io](https://jwt.io) y pega el token en el panel **Encoded**.
3. Observa en el panel **Decoded** cómo se visualizan inmediatamente el **HEADER** y el **PAYLOAD** sin ingresar ninguna clave:

   ```json
   // HEADER: ALGORITHM & TOKEN TYPE
   {
     "alg": "HS256",
     "typ": "JWT"
   }

   // PAYLOAD: DATA
   {
     "sub": "12",
     "role": "DOCTOR",
     "iat": 1764115200,
     "exp": 1764116100,
     "aud": "hospital-clients",
     "iss": "hospital-api"
   }
   ```

4. Prueba de integridad:
   - Si cambias un solo carácter del segmento intermedio (por ejemplo, intentando modificar `"DOCTOR"` por `"ADMIN"`), `jwt.io` mostrará **Invalid Signature**.
   - Si introduces el mismo `JWT_SECRET` del servidor en la sección **Verify Signature**, `jwt.io` confirmará **Signature Verified** únicamente si el token original permanece intacto.

También puedes comprobar en la terminal de Node.js que el payload es simple Base64URL:

```javascript
const [, payloadSegment] = accessToken.split(".");
const decodedPayload = JSON.parse(
  Buffer.from(payloadSegment, "base64url").toString("utf8"),
);
console.log(decodedPayload);
```

<sub>[⬆ Volver al índice](#contenido)</sub>

---

## 4. Protección de rutas con token y middlewares

Una vez emitido el token, el cliente debe enviarlo en cada petición a recursos protegidos mediante la cabecera estándar HTTP:

```http
GET /api/patients HTTP/1.1
Host: localhost:3000
Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
```

### Middlewares de autenticación y autorización por roles

Separar la verificación de identidad (`authenticate`) de la evaluación de permisos (`authorize`) mantiene las rutas declarativas y reutilizables:

```javascript
// src/middlewares/auth.middleware.js
import jwt from "jsonwebtoken";

export const authenticate = (req, res, next) => {
  const authHeader = req.headers.authorization ?? "";
  const [scheme, token] = authHeader.split(" ");

  if (scheme !== "Bearer" || !token) {
    return res.status(401).json({
      error: {
        code: "UNAUTHENTICATED",
        message: "Authentication token is required",
      },
    });
  }

  try {
    req.auth = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
      issuer: "hospital-api",
      audience: "hospital-clients",
    });
    return next();
  } catch {
    return res.status(401).json({
      error: {
        code: "INVALID_TOKEN",
        message: "Invalid or expired token",
      },
    });
  }
};

export const authorize = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.auth || !allowedRoles.includes(req.auth.role)) {
      return res.status(403).json({
        error: {
          code: "FORBIDDEN",
          message: "Insufficient permissions for this resource",
        },
      });
    }
    return next();
  };
};
```

### Aplicación en las rutas de Hospital API

```javascript
// src/routes/patient.routes.js
import { Router } from "express";
import { authenticate, authorize } from "../middlewares/auth.middleware.js";
import * as PatientController from "../controllers/patient.controller.js";

const patientRouter = Router();

// Todas las rutas de pacientes exigen un usuario autenticado
patientRouter.use(authenticate);

patientRouter.get(
  "/",
  authorize("ADMIN", "DOCTOR", "RECEPTIONIST"),
  PatientController.listPatients,
);
patientRouter.get(
  "/:id",
  authorize("ADMIN", "DOCTOR", "RECEPTIONIST"),
  PatientController.getPatientById,
);
patientRouter.post(
  "/",
  authorize("ADMIN", "RECEPTIONIST"),
  PatientController.createPatient,
);
patientRouter.patch(
  "/:id",
  authorize("ADMIN", "RECEPTIONIST"),
  PatientController.updatePatient,
);
patientRouter.delete(
  "/:id",
  authorize("ADMIN"),
  PatientController.deletePatient,
);

export default patientRouter;
```

### Diferencia entre `401` y `403`

| Código HTTP        | Significado real en la API                         | Cuándo devolverlo                                                           |
| ------------------ | -------------------------------------------------- | --------------------------------------------------------------------------- |
| `401 Unauthorized` | No autenticado: falta identidad válida             | Ausencia de cabecera `Authorization`, firma inválida o token expirado       |
| `403 Forbidden`    | No autorizado: identidad conocida pero sin permiso | Un usuario con rol `RECEPTIONIST` intenta ejecutar `DELETE /api/patients/5` |

<sub>[⬆ Volver al índice](#contenido)</sub>

---

## 5. Obtener información del usuario autenticado

Guardar demasiados datos del usuario dentro del JWT aumenta el tamaño de cada cabecera HTTP y expone información potencialmente desactualizada hasta que el token venza. La práctica recomendada es mantener el JWT liviano (`sub` y `role`) y exponer un endpoint dedicado como `GET /api/auth/me` (o `GET /api/users/me`).

### ¿Para qué sirve `GET /api/auth/me`?

- Permite al cliente (por ejemplo, una aplicación web al recargar la página) reconstruir el estado del perfil actual usando su `accessToken`.
- Obtiene datos frescos desde la base de datos (nombre actualizado, estado activo de la cuenta, correo) sin esperar a reemitir el token.
- Garantiza mediante un **DTO de salida** que campos internos como `passwordHash` jamás abandonen el servidor.

### Implementación del endpoint

```javascript
// En src/controllers/auth.controller.js
export const getAuthenticatedUser = async (req, res, next) => {
  try {
    const userId = Number(req.auth.sub);
    const user = await UserRepository.findPublicProfileById(userId);

    if (!user || !user.isActive) {
      return res.status(401).json({
        error: {
          code: "UNAUTHENTICATED",
          message: "Authenticated user no longer active",
        },
      });
    }

    return res.status(200).json({
      data: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt,
      },
    });
  } catch (error) {
    next(error);
  }
};
```

Flujo de uso:

```text
GET /api/auth/me + Authorization: Bearer <token>
  → middleware authenticate verifica firma y extrae req.auth.sub
  → controlador busca perfil activo en base de datos (sin passwordHash)
  → responde 200 OK con el DTO público del usuario
```

<sub>[⬆ Volver al índice](#contenido)</sub>

---

## 6. Seguridad basada en OWASP Top 10 para REST Security

Proteger una API REST va mucho más allá de agregar un login. El proyecto **OWASP API Security Top 10 (2023)** y la **OWASP REST Security Cheat Sheet** sintetizan las vulnerabilidades más críticas en producción y sus controles concretos en Node.js / Express:

| Riesgo OWASP API Top 10                                            | Qué ocurre cuando falla                                                                                                                       | Mitigación concreta en Hospital API                                                                                               |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **API1:2023 — Broken Object Level Authorization (BOLA)**           | Un usuario autenticado cambia el `{id}` en la URL (`/api/patients/99`) y accede a recursos ajenos a su alcance.                               | Validar pertenencia o alcance de negocio sobre el ID solicitado, no solo que el token exista.                                     |
| **API2:2023 — Broken Authentication**                              | Secretos débiles, ausencia de expiración, aceptación de `alg: "none"` o ataques de fuerza bruta sobre `/api/auth/login`.                      | Fijar `algorithms: ["HS256"]` en `jwt.verify`, `expiresIn` corto, `bcrypt` y _rate limiting_ en `/api/auth/login`.                |
| **API3:2023 — Broken Object Property Level Authorization (BOPLA)** | Exposición de campos sensibles (`passwordHash`) en respuestas o _Mass Assignment_ (`req.body.role = "ADMIN"` al registrarse o editar perfil). | Filtrar campos de entrada con esquemas explícitos y responder siempre mediante DTOs de salida.                                    |
| **API4:2023 — Unrestricted Resource Consumption**                  | Peticiones con _payloads_ gigantes o listados sin límite agotan memoria, CPU o conexiones a base de datos.                                    | Configurar `express.json({ limit: "100kb" })`, paginación con tope máximo y limitadores de tasa (_rate limit_).                   |
| **API5:2023 — Broken Function Level Authorization (BFLA)**         | Endpoints administrativos (`DELETE`, alta de médicos o usuarios) quedan accesibles a roles operativos por omisión del middleware.             | Aplicar `authenticate` por defecto en routers privados y declarar `authorize("ADMIN")` explícitamente en operaciones sensibles.   |
| **API8:2023 — Security Misconfiguration**                          | CORS abierto (`*`) con credenciales, cabeceras inseguras, HTTP sin TLS o trazas internas (_stack traces_) visibles al cliente.                | Exigir HTTPS en producción, usar `helmet`, restringir orígenes en `cors` y devolver errores estandarizados sin detalles internos. |

### Lista mínima de endurecimiento en Express

```javascript
import helmet from "helmet";
import rateLimit from "express-rate-limit";

// 1. Cabeceras HTTP de seguridad y límite de tamaño de body
app.use(helmet());
app.use(express.json({ limit: "100kb" }));

// 2. Limitador específico contra fuerza bruta en autenticación
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    error: {
      code: "TOO_MANY_REQUESTS",
      message: "Too many login attempts, please try again later",
    },
  },
});

app.use("/api/auth/login", loginLimiter);
```

<sub>[⬆ Volver al índice](#contenido)</sub>

---

## 7. Tarea 015: Autenticación y autorización en Hospital API

> [!IMPORTANT]
> **Objetivo:** evolucionar el proyecto **Hospital API** desarrollado en la Clase 8 incorporando autenticación de usuarios mediante credenciales seguras, autorización de acceso a los recursos protegidos vía **Access Token (JWT)** y actualización completa de la especificación **Swagger / OpenAPI** para autenticar y probar las rutas desde la interfaz interactiva.

### Alcance funcional a implementar

1. **Modelo y persistencia de usuarios:** contar con entidad/tabla de usuarios con `email` único, `passwordHash`, `name`, `role` (`ADMIN`, `DOCTOR`, `RECEPTIONIST`) y estado activo, incluyendo un _seed_ o usuario inicial de prueba con contraseña hasheada.
2. **Endpoints de autenticación:**
   - `POST /api/auth/login`: valida credenciales y emite un `accessToken` firmado con expiración corta.
   - `GET /api/auth/me`: devuelve la información pública del usuario autenticado a partir del token.
3. **Protección de recursos de Hospital API:** proteger los endpoints existentes del hospital (pacientes, médicos, especialidades y demás recursos construidos en la Clase 8) usando los middlewares `authenticate` y `authorize(...roles)`.
4. **Actualización de Swagger / OpenAPI:** documentar `/api/auth/login`, `/api/auth/me`, el esquema de seguridad `bearerAuth` y aplicarlo en los recursos protegidos para poder obtener un `accessToken` y autorizar peticiones directamente desde Swagger UI.

### Configuración de Swagger / OpenAPI para Bearer Token

En la definición OpenAPI 3.0 del proyecto, registra `securitySchemes.bearerAuth` dentro de `components` y vincula `security: [{ bearerAuth: [] }]` en las operaciones protegidas:

```javascript
// Fragmento en src/config/swagger.js (u openapi.yaml equivalente)
export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "Hospital REST API",
    version: "1.1.0",
    description: "Hospital API protegida con autenticación y autorización JWT",
  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
        description: "Ingresa el accessToken obtenido en POST /api/auth/login",
      },
    },
  },
  paths: {
    "/api/auth/login": {
      post: {
        tags: ["Auth"],
        summary: "Autenticar usuario y obtener Access Token",
        security: [],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["email", "password"],
                properties: {
                  email: {
                    type: "string",
                    format: "email",
                    example: "admin@hospital.local",
                  },
                  password: {
                    type: "string",
                    format: "password",
                    example: "Admin123!",
                  },
                },
              },
            },
          },
        },
        responses: {
          200: { description: "Login exitoso — devuelve accessToken" },
          401: { description: "Credenciales inválidas" },
        },
      },
    },
    "/api/patients": {
      get: {
        tags: ["Patients"],
        summary: "Listar pacientes (recurso protegido)",
        security: [{ bearerAuth: [] }],
        responses: {
          200: { description: "Listado de pacientes" },
          401: { description: "Token ausente, inválido o expirado" },
          403: { description: "Rol sin permisos suficientes" },
        },
      },
    },
  },
};
```

> [!NOTE]
> El ejemplo de arriba es material de la clase. El contrato real de este repositorio vive en [`docs/openapi.yaml`](docs/openapi.yaml) (**OpenAPI 3.2.1**) y se sirve en `/openapi.yaml`; la interfaz interactiva está en `/docs` (ver [§9](#9-swagger-ui)).

**Flujo de verificación en Swagger UI (`/docs`):**

1. Ejecutar `POST /api/auth/login` con las credenciales de prueba y copiar el valor `accessToken`.
2. Hacer clic en el botón **Authorize** (candado superior derecho en Swagger UI) y pegar el token (sin escribir la palabra `Bearer`, Swagger la antepone automáticamente en esquemas `type: "http", scheme: "bearer"`).
3. Invocar `GET /api/auth/me` y los recursos protegidos de Hospital API verificando respuestas `200`, `401` (sin token) y `403` (con rol insuficiente).

### Criterios de aceptación

- [ ] `POST /api/auth/login` valida credenciales con `bcrypt` y entrega un JWT con `sub`, `role`, `iss`, `aud` y `exp`.
- [ ] Ningún endpoint ni log expone `passwordHash`; las credenciales fallidas devuelven un `401` uniforme.
- [ ] `GET /api/auth/me` retorna los datos públicos del usuario autenticado usando `req.auth.sub`.
- [ ] Los recursos de Hospital API rechazan peticiones sin token o con token vencido/alterado con `401`, y restringen operaciones no permitidas para el rol con `403`.
- [ ] Swagger UI expone la ruta `/api/auth/login`, habilita el botón **Authorize** con esquema `bearerAuth` y marca con candado los endpoints protegidos documentando respuestas `401` y `403`.
- [ ] `JWT_SECRET` reside exclusivamente en `.env` y el archivo `.env.example` documenta las variables requeridas con valores ficticios seguros.

---

### Desafío: Concepto e implementación de Refresh Token

> [!TIP]
> **¿Por qué no alcanza un único Access Token en aplicaciones reales?**
>
> - Si el **Access Token** dura demasiado (por ejemplo, `7d`), su robo compromete la cuenta durante días porque es _stateless_.
> - Si dura poco (por ejemplo, `15m`), obligar al usuario a escribir correo y contraseña cada 15 minutos deteriora la experiencia de uso.
>
> La arquitectura de **Refresh Token** combina seguridad y usabilidad separando responsabilidades en dos tokens distintos.

#### Comparación entre Access Token y Refresh Token

| Característica      | Access Token                                                                  | Refresh Token                                                                                                  |
| ------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Propósito**       | Autorizar llamadas a los recursos de la API (`/api/patients`, `/api/doctors`) | Solicitar un nuevo Access Token cuando el anterior expira                                                      |
| **Duración típica** | Corta (`5m` a `15m`)                                                          | Larga (`7d` a `30d`)                                                                                           |
| **Validación**      | _Stateless_ (verificación de firma JWT)                                       | _Stateful_ (se guarda su hash en base de datos para permitir revocación)                                       |
| **Dónde se envía**  | En cada petición a la API (`Authorization: Bearer`)                           | **Solo** a `/api/auth/refresh` y `/api/auth/logout` (idealmente en cookie `HttpOnly; Secure; SameSite=Strict`) |

#### Flujo de rotación y revocación

```mermaid
sequenceDiagram
    participant C as Cliente
    participant API as Hospital API
    participant DB as Tabla refresh_tokens

    C->>API: POST /api/auth/login
    API->>DB: Guardar hash del Refresh Token (userId, expiresAt)
    API-->>C: accessToken (15m) + refreshToken (7d en Cookie HttpOnly)
    Note over C,API: Pasados 15 minutos el accessToken expira (401)
    C->>API: POST /api/auth/refresh (envía refreshToken)
    API->>DB: Verificar que existe, no expiró y no fue revocado
    API->>DB: Revocar token usado y registrar nuevo refreshToken (rotación)
    API-->>C: Nuevo accessToken (15m) + Nuevo refreshToken
    C->>API: POST /api/auth/logout
    API->>DB: Marcar refreshToken como revocado (revokedAt = now)
    API-->>C: 204 No Content (limpia cookie)
```

#### Guía de implementación para el desafío

1. **Persistencia (`refresh_tokens`):** crear un modelo/tabla con `id`, `userId`, `tokenHash` (hash SHA-256 de un token aleatorio generado con `crypto.randomBytes(48).toString("base64url")`), `expiresAt` y `revokedAt`.
2. **Emisión en `/api/auth/login`:** además del `accessToken`, generar el `refreshToken` opaco, persistir su `tokenHash` en base de datos y entregarlo en una cookie `HttpOnly` (o documentar su envío explícito para clientes no navegador).
3. **Renovación con rotación (`POST /api/auth/refresh`):**
   - Hashear el `refreshToken` recibido y buscarlo en `refresh_tokens`.
   - Si no existe, expiró o `revokedAt !== null`, responder `401` (si ya estaba revocado, revocar preventivamente todas las sesiones activas de ese `userId` por posible robo de token).
   - En una transacción: marcar el registro actual con `revokedAt = new Date()`, persistir un nuevo `refreshToken` y devolver un nuevo `accessToken`.
4. **Cierre de sesión real (`POST /api/auth/logout`):** marcar `revokedAt = new Date()` en el registro correspondiente y limpiar la cookie, logrando invalidación efectiva del lado servidor.

<sub>[⬆ Volver al índice](#contenido)</sub>

---

## 8. Guía de uso de la API

Esta sección es el camino corto: levantar **Hospital API**, autenticarse y hacer la primera petición. La guía operativa completa —variables de entorno, Postman/Newman, tests y checklist— está en [`docs/guia-ejecucion.md`](docs/guia-ejecucion.md).

### Requisitos

| Requisito                          | Detalle                                                                                                                                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Node.js 22 LTS o superior**      | Hace falta para ejecutar el proyecto sin transpilar: ES Modules, `node --watch`, `node --test` y `node --env-file`. El badge del encabezado menciona `26.x LTS`; el mínimo real es 22 LTS (esta suite se corre sobre Node.js 24). |
| **Docker con Compose v2**          | Levanta PostgreSQL `16.15` en el contenedor `hospitaldb` según [`docker-compose.yaml`](docker-compose.yaml). Los datos quedan en `./postgres`. Usar `docker compose` (plugin de Docker), no el `docker-compose` viejo. |
| **`curl` u otro cliente HTTP**     | Para los ejemplos de esta sección. También sirven **Swagger UI** (§9), **Postman** o la colección de **Newman** de `docs/postman/`.                                                                              |

PostgreSQL no se instala en el host: corre en el contenedor y se conecta por `127.0.0.1:5432`.

### Puesta en marcha

1. **Crear los archivos de entorno locales** a partir de las plantillas versionadas (los reales están ignorados por Git):

   ```bash
   cp .env.example .env
   cp .env.test.example .env.test
   ```

   - `DB_PASSWORD`: la misma en ambos archivos (es la contraseña del contenedor PostgreSQL local).
   - `JWT_SECRET`: **distinto** en cada archivo y de **32 caracteres como mínimo**; es el secreto HS256 con el que se firman los Access Tokens. Para generar uno:

     ```bash
     node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
     ```

   Sin `JWT_SECRET` (o con menos de 32 caracteres) el servidor no arranca: `Failed to start server: Missing required environment variable: JWT_SECRET`.

2. **Instalar dependencias, levantar la base, crear el esquema con datos de prueba y arrancar el servidor**:

   ```bash
   npm install
   docker compose up -d --wait
   npm run db:reset
   npm run dev
   ```

3. **Comprobar que responde**:

   ```bash
   curl http://localhost:3000/api/health
   # {"status":"ok"}
   ```

> [!WARNING]
> `npm run db:reset` ejecuta `sync({ force: true })`: **borra todas las tablas y los tipos ENUM nativos** de la base configurada en `.env` (`hospitaldb`) y después siembra las 5 especialidades y los 3 usuarios de prueba. Para actualizar el esquema sin borrar datos: `npm run db:sync`; para sembrar el catálogo y los usuarios sin tocar lo existente: `npm run db:seed`.

### Scripts de npm

Definidos en [`package.json`](package.json):

| Comando            | Qué ejecuta                                                                              | Base que usa                  | Cuándo usarlo                                                              |
| ------------------ | ---------------------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------- |
| `npm run dev`      | `node --watch src/server.js`                                                             | `.env` → `hospitaldb`         | Desarrollo local con recarga automática al guardar un archivo               |
| `npm start`        | `node src/server.js`                                                                     | `.env` → `hospitaldb`         | Ejecución estándar, sin recarga                                            |
| `npm run db:sync`  | `node scripts/sync.js` (ENUMs + `sync({ alter: true })`)                                  | `.env` → `hospitaldb`         | Crear o actualizar tablas sin vaciar registros                              |
| `npm run db:seed`  | `node scripts/seed.js` (5 especialidades + 3 usuarios, idempotente)                       | `.env` → `hospitaldb`         | Sembrar datos de prueba sin borrar nada                                    |
| `npm run db:reset` | `node scripts/sync.js --force && node scripts/seed.js`                                    | `.env` → `hospitaldb`         | Recrear todo desde cero (**borra datos**)                                  |
| `npm test`         | `node --env-file=.env.test --test --test-concurrency=1 "test/**/*.test.js"`                | `.env.test` → `hospital_test` | Suite de integración aislada (nunca toca la base de desarrollo)             |

### Usuarios de prueba

[`scripts/seed.js`](scripts/seed.js) crea un usuario por rol con la contraseña guardada como hash bcrypt (`$2b$12$…`), nunca en texto plano:

| Email                         | Contraseña         | Rol            |
| ----------------------------- | ------------------ | -------------- |
| `admin@hospital.local`        | `Admin123!`        | `ADMIN`        |
| `doctor@hospital.local`       | `Doctor123!`       | `DOCTOR`       |
| `receptionist@hospital.local` | `Receptionist123!` | `RECEPTIONIST` |

> [!CAUTION]
> Estas credenciales son **solo para desarrollo y tests**. Nunca las uses en un entorno real: viven en el repositorio porque el script que las siembra es parte del material de la clase.

### Autenticación paso a paso

Todos los recursos exigen `Authorization: Bearer <accessToken>` salvo `GET /api/health`, `POST /api/auth/login`, `POST /api/auth/refresh` y `POST /api/auth/logout`. El **access token** es un JWT firmado con **HS256**, `iss: hospital-api`, `aud: hospital-clients` y `expiresIn: 900` (15 minutos). Para no repetir el login cada 15 minutos, el login también entrega un **refresh token** opaco (7 días por defecto) que se canjea en `POST /api/auth/refresh` por un par nuevo.

El refresh token viaja en el **body del JSON** (decisión del issue #8), no en una cookie: sirve igual para clientes navegador, scripts y `curl`. La base guarda **solo su hash SHA-256**, nunca el valor. La variable opcional `REFRESH_TOKEN_TTL_DAYS` (entero positivo; por defecto `7`) cambia su duración y, si tiene un valor inválido, el servidor no arranca (`Failed to start server: REFRESH_TOKEN_TTL_DAYS must be a positive integer`). El detalle completo está en [`docs/tarea-015/issue-08-refresh-token.md`](docs/tarea-015/issue-08-refresh-token.md).

1. **Iniciar sesión** y leer el `accessToken`:

   ```bash
   curl -s -X POST http://localhost:3000/api/auth/login \
     -H 'Content-Type: application/json' \
     -d '{"email":"admin@hospital.local","password":"Admin123!"}'
   ```

   ```json
   {
     "data": {
       "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
       "tokenType": "Bearer",
       "expiresIn": 900,
       "refreshToken": "cTwAUZ4J7R8PMnrqUSr6GArpXavLgDoReARbInPVC0RKo6KqKUQOI0FiMOeg1NNR",
       "refreshExpiresIn": 604800
     }
   }
   ```

   `refreshToken` es opaco (48 bytes aleatorios en Base64URL, 64 caracteres): **no** es un JWT y no se puede decodificar. `refreshExpiresIn` está en segundos (604800 = 7 días).

2. **Guardar el token en una variable de shell** (sin copiar y pegar):

   ```bash
   TOKEN=$(curl -s -X POST http://localhost:3000/api/auth/login \
     -H 'Content-Type: application/json' \
     -d '{"email":"admin@hospital.local","password":"Admin123!"}' \
     | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).data.accessToken))')
   ```

3. **Consultar el perfil autenticado** (`GET /api/auth/me` lee `name`, `email` y `role` de la base, no del token):

   ```bash
   curl -s http://localhost:3000/api/auth/me -H "Authorization: Bearer $TOKEN"
   # {"data":{"id":1,"name":"Admin Hospital","email":"admin@hospital.local","role":"ADMIN"}}
   ```

4. **Consumir un recurso protegido**:

   ```bash
   curl -s http://localhost:3000/api/specialties -H "Authorization: Bearer $TOKEN"
   # {"data":[{"id":1,"name":"Cardiología",...}, ...]}
   ```

5. **Renovar el par cuando vence el access token** (a los 15 minutos, o cuando quieras): `POST /api/auth/refresh` recibe el refresh token en el body y devuelve un par nuevo. El token usado deja de servir en ese mismo momento (rotación).

   ```bash
   REFRESH=$(curl -s -X POST http://localhost:3000/api/auth/login \
     -H 'Content-Type: application/json' \
     -d '{"email":"admin@hospital.local","password":"Admin123!"}' \
     | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).data.refreshToken))')

   curl -s -X POST http://localhost:3000/api/auth/refresh \
     -H 'Content-Type: application/json' \
     -d "{\"refreshToken\":\"$REFRESH\"}"
   # {"data":{"accessToken":"eyJ...","tokenType":"Bearer","expiresIn":900,"refreshToken":"<otro>","refreshExpiresIn":604800}}
   ```

   Volver a mandar el token viejo responde `401 INVALID_REFRESH_TOKEN` **y revoca todas las sesiones del usuario** (se interpreta como token robado): el par recién emitido también deja de servir.

6. **Cerrar la sesión** (`POST /api/auth/logout`) revoca ese refresh token y responde `204` sin cuerpo, exista o no el token (idempotente, sin oráculo):

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' -X POST http://localhost:3000/api/auth/logout \
     -H 'Content-Type: application/json' \
     -d "{\"refreshToken\":\"$REFRESH\"}"
   # 204

   curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/auth/refresh \
     -H 'Content-Type: application/json' \
     -d "{\"refreshToken\":\"$REFRESH\"}"
   # {"error":{"code":"INVALID_REFRESH_TOKEN","message":"Invalid or expired refresh token"}} 401
   ```

   El access token sigue siendo válido hasta que vence (es _stateless_), así que un logout real del lado del cliente consiste en olvidar los dos tokens y cerrar la sesión en el servidor con `logout`.

7. **Ver los tres errores de autorización** (el cuerpo es siempre `{ "error": { "code", "message" } }`):

   ```bash
   # Sin token: 401
   curl -s -w ' %{http_code}\n' http://localhost:3000/api/patients
   # {"error":{"code":"UNAUTHENTICATED","message":"Authentication token is required"}} 401

   # Token alterado o vencido: 401
   curl -s -w ' %{http_code}\n' http://localhost:3000/api/patients \
     -H "Authorization: Bearer abc.def.ghi"
   # {"error":{"code":"INVALID_TOKEN","message":"Invalid or expired token"}} 401

   # Rol sin permiso: 403 (DOCTOR no puede crear pacientes)
   DOCTOR_TOKEN=$(curl -s -X POST http://localhost:3000/api/auth/login \
     -H 'Content-Type: application/json' \
     -d '{"email":"doctor@hospital.local","password":"Doctor123!"}' \
     | node -e 'process.stdin.on("data", (d) => console.log(JSON.parse(d).accessToken))')
   curl -s -w ' %{http_code}\n' -X POST http://localhost:3000/api/patients \
     -H "Authorization: Bearer $DOCTOR_TOKEN" -H 'Content-Type: application/json' -d '{}'
   # {"error":{"code":"FORBIDDEN","message":"Insufficient permissions"}} 403
   ```

   El header `x-user-role` **no** otorga ningún permiso: el rol sale siempre del token verificado.

### Matriz de roles

Los roles son un ENUM nativo de PostgreSQL (`user_role`): `ADMIN`, `DOCTOR` y `RECEPTIONIST`. Los grupos se declaran a mano en [`src/config/roles.js`](src/config/roles.js) —`STAFF` = los tres, `ADMIN_RECEPTION` = `ADMIN` + `RECEPTIONIST`, `ADMIN_ONLY` = `ADMIN`— y cada router los aplica con `authorize(...)`.

| Recurso                                  | Lectura (`GET /`, `/search`, `/:id`) | `POST` / `PATCH`                                   | `DELETE` |
| ---------------------------------------- | ------------------------------------ | -------------------------------------------------- | -------- |
| `/api/specialties`                       | `ADMIN`, `DOCTOR`, `RECEPTIONIST`    | —                                                  | —        |
| `/api/patients`                          | `ADMIN`, `DOCTOR`, `RECEPTIONIST`    | `ADMIN`, `RECEPTIONIST`                            | `ADMIN`  |
| `/api/doctors`                           | `ADMIN`, `DOCTOR`, `RECEPTIONIST`    | `ADMIN`                                            | `ADMIN`  |
| `/api/nurses`                            | `ADMIN`, `DOCTOR`, `RECEPTIONIST`    | `ADMIN`                                            | `ADMIN`  |
| `/api/appointments`                      | `ADMIN`, `DOCTOR`, `RECEPTIONIST`    | `ADMIN`, `RECEPTIONIST` (incluye cancelar con `PATCH`) | `ADMIN`  |
| `/api/users` (incluye `PATCH /:id/role`) | `ADMIN`                              | `ADMIN`                                            | `ADMIN`  |
| `/api/auth/me`                           | Cualquier rol autenticado            | —                                                  | —        |

El orden de los middlewares importa: `authenticate` y `authorize` van **antes** de `validateId`, `validateBody` y `validateQuery`, así que un pedido sin permiso recibe `401`/`403` y nunca un `400`/`404` que revele si el recurso existe.

### Endpoints

Las **38 operaciones** del contrato [`docs/openapi.yaml`](docs/openapi.yaml) (OpenAPI 3.2.1), con los roles de la matriz:

| Método   | Ruta                          | Roles permitidos                          |
| -------- | ----------------------------- | ----------------------------------------- |
| `GET`    | `/api/health`                 | Público                                   |
| `POST`   | `/api/auth/login`             | Público                                   |
| `POST`   | `/api/auth/refresh`           | Público (recibe el refresh token en el body) |
| `POST`   | `/api/auth/logout`            | Público (recibe el refresh token en el body) |
| `GET`    | `/api/auth/me`                | Cualquier rol autenticado                 |
| `GET`    | `/api/users`                  | `ADMIN`                                   |
| `POST`   | `/api/users`                  | `ADMIN`                                   |
| `GET`    | `/api/users/search`           | `ADMIN`                                   |
| `GET`    | `/api/users/{id}`             | `ADMIN`                                   |
| `PATCH`  | `/api/users/{id}`             | `ADMIN`                                   |
| `DELETE` | `/api/users/{id}`             | `ADMIN`                                   |
| `PATCH`  | `/api/users/{id}/role`        | `ADMIN`                                   |
| `GET`    | `/api/patients`               | `ADMIN`, `DOCTOR`, `RECEPTIONIST`         |
| `POST`   | `/api/patients`               | `ADMIN`, `RECEPTIONIST`                   |
| `GET`    | `/api/patients/search`        | `ADMIN`, `DOCTOR`, `RECEPTIONIST`         |
| `GET`    | `/api/patients/{id}`          | `ADMIN`, `DOCTOR`, `RECEPTIONIST`         |
| `PATCH`  | `/api/patients/{id}`          | `ADMIN`, `RECEPTIONIST`                   |
| `DELETE` | `/api/patients/{id}`          | `ADMIN`                                   |
| `GET`    | `/api/specialties`            | `ADMIN`, `DOCTOR`, `RECEPTIONIST`         |
| `GET`    | `/api/specialties/{id}`       | `ADMIN`, `DOCTOR`, `RECEPTIONIST`         |
| `GET`    | `/api/doctors`                | `ADMIN`, `DOCTOR`, `RECEPTIONIST`         |
| `POST`   | `/api/doctors`                | `ADMIN`                                   |
| `GET`    | `/api/doctors/search`         | `ADMIN`, `DOCTOR`, `RECEPTIONIST`         |
| `GET`    | `/api/doctors/{id}`           | `ADMIN`, `DOCTOR`, `RECEPTIONIST`         |
| `PATCH`  | `/api/doctors/{id}`           | `ADMIN`                                   |
| `DELETE` | `/api/doctors/{id}`           | `ADMIN`                                   |
| `GET`    | `/api/nurses`                 | `ADMIN`, `DOCTOR`, `RECEPTIONIST`         |
| `POST`   | `/api/nurses`                 | `ADMIN`                                   |
| `GET`    | `/api/nurses/search`          | `ADMIN`, `DOCTOR`, `RECEPTIONIST`         |
| `GET`    | `/api/nurses/{id}`            | `ADMIN`, `DOCTOR`, `RECEPTIONIST`         |
| `PATCH`  | `/api/nurses/{id}`            | `ADMIN`                                   |
| `DELETE` | `/api/nurses/{id}`            | `ADMIN`                                   |
| `GET`    | `/api/appointments`           | `ADMIN`, `DOCTOR`, `RECEPTIONIST`         |
| `POST`   | `/api/appointments`           | `ADMIN`, `RECEPTIONIST`                   |
| `GET`    | `/api/appointments/search`    | `ADMIN`, `DOCTOR`, `RECEPTIONIST`         |
| `GET`    | `/api/appointments/{id}`      | `ADMIN`, `DOCTOR`, `RECEPTIONIST`         |
| `PATCH`  | `/api/appointments/{id}`      | `ADMIN`, `RECEPTIONIST` (cancelar: `{ "status": "CANCELLED" }`) |
| `DELETE` | `/api/appointments/{id}`      | `ADMIN`                                   |

Rutas con `/search` declaradas **antes** de `/:id`: si se invirtiera el orden, `search` se leería como un id y respondería `INVALID_ID`.

### Formato de las respuestas

| Caso                         | Cuerpo                                                                  |
| ---------------------------- | ----------------------------------------------------------------------- |
| Éxito (`200`, `201`)         | `{ "data": ... }` — un objeto en detalle/alta, un array en los listados |
| Éxito sin contenido (`204`)  | Sin cuerpo (los `DELETE`)                                               |
| Error (`4xx`, `5xx`)         | `{ "error": { "code": "...", "message": "...", "details": [...]? } }`  |

`details` solo aparece en los `400 VALIDATION_ERROR` y trae el listado de mensajes de validación (DTO de Yup o modelo de Sequelize). Los errores `5xx` **nunca** devuelven el mensaje interno: siempre `{ "error": { "code": "INTERNAL_ERROR", "message": "Unexpected server error" } }` y el detalle queda en el log del servidor. Las altas responden `201` con el `data` del recurso creado y la cabecera `Location` (`/api/patients/7`, por ejemplo).

### Códigos de error

Los códigos se arman en [`src/middlewares/error.middleware.js`](src/middlewares/error.middleware.js), en los controladores y en [`src/middlewares/auth.middleware.js`](src/middlewares/auth.middleware.js):

| HTTP  | Código                                                                                                  | Cuándo                                                                                       |
| ----- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `400` | `VALIDATION_ERROR`                                                                                      | El DTO de Yup o el modelo rechazan los datos (`details` lista los motivos)                     |
| `400` | `INVALID_ID`                                                                                            | El `:id` de la ruta no es un entero positivo                                                  |
| `400` | `INVALID_JSON`                                                                                          | El cuerpo no es JSON válido (`express.json`)                                                  |
| `400` | `INVALID_REFERENCE`                                                                                     | Una FK enviada no existe (por ejemplo `specialtyId` de un médico)                             |
| `401` | `UNAUTHENTICATED`                                                                                       | Falta el header, el esquema no es `Bearer`, o el usuario del token ya no existe o está inactivo |
| `401` | `INVALID_TOKEN`                                                                                         | Firma, `alg`, `iss`, `aud` incorrectos, token vencido o mal formado                           |
| `401` | `INVALID_CREDENTIALS`                                                                                   | Login con email inexistente, contraseña incorrecta o usuario inactivo (mismo cuerpo para los tres) |
| `401` | `INVALID_REFRESH_TOKEN`                                                                                 | Refresh token inexistente, vencido o revocado (mismo cuerpo para los tres; el reuso revoca todas las sesiones) |
| `403` | `FORBIDDEN`                                                                                             | Token válido con un rol fuera de la matriz                                                    |
| `404` | `USER_NOT_FOUND`, `SPECIALTY_NOT_FOUND`, `PATIENT_NOT_FOUND`, `DOCTOR_NOT_FOUND`, `NURSE_NOT_FOUND`, `APPOINTMENT_NOT_FOUND` | El recurso pedido no existe            |
| `404` | `ROUTE_NOT_FOUND`                                                                                       | La ruta no existe                                                                             |
| `409` | `EMAIL_TAKEN`                                                                                           | `users.email` repetido en alta o `PATCH`                                                      |
| `409` | `DOCUMENT_NUMBER_TAKEN`                                                                                 | `patients.document_number` repetido                                                           |
| `409` | `LICENSE_NUMBER_TAKEN`                                                                                 | `doctors.license_number` o `nurses.license_number` repetido                                    |
| `409` | `SPECIALTY_NAME_TAKEN`                                                                                  | `specialties.name` repetido                                                                   |
| `409` | `DOCTOR_SLOT_TAKEN`                                                                                     | Ya hay un turno de ese médico en ese horario (índice `appointments_doctor_slot_unique`)        |
| `409` | `APPOINTMENT_ALREADY_CANCELLED`                                                                         | Se intenta cancelar un turno ya cancelado                                                     |
| `409` | `PATIENT_HAS_APPOINTMENTS` / `DOCTOR_HAS_APPOINTMENTS`                                                  | Se intenta borrar un paciente o médico con turnos (`ON DELETE RESTRICT`)                       |
| `409` | `DUPLICATE_VALUE`                                                                                       | Respaldo genérico para un valor único repetido cuando la constraint no tiene un código propio    |
| `429` | `TOO_MANY_REQUESTS`                                                                                     | Se superó el límite de intentos de login                                                      |
| `500` | `INTERNAL_ERROR`                                                                                        | Error no esperado: el detalle queda en el log, no en la respuesta                             |

### Límite de intentos y cabeceras de seguridad

- **Login**: `POST /api/auth/login` acepta **10 intentos cada 15 minutos por IP** (configurable con `LOGIN_RATE_LIMIT_MAX` y `LOGIN_RATE_LIMIT_WINDOW_MS`). Cuentan todos los intentos, también los fallidos. El intento 11 responde `429 TOO_MANY_REQUESTS` con las cabeceras `RateLimit-Policy`, `RateLimit` y `Retry-After`. El resto de las rutas no tiene límite y el contador vive en memoria (se reinicia al terminar la ventana o al reiniciar el servidor). `POST /api/auth/refresh` y `POST /api/auth/logout` tampoco lo tienen: no son un vector de fuerza bruta (el token tiene 384 bits de entropía y no se puede adivinar) y ya exigen una sesión válida que se consume en el intento.
- **Cabeceras**: `helmet` agrega a todas las respuestas `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer`, entre otras, y `X-Powered-By` no se envía. Se ven con `curl -I http://localhost:3000/api/health`. El detalle y la justificación de la CSP están en [`docs/tarea-015/issue-07-hardening-owasp.md`](docs/tarea-015/issue-07-hardening-owasp.md).

### Más detalle

| Documento                                                                                    | Contenido                                                                                  |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [`docs/guia-ejecucion.md`](docs/guia-ejecucion.md)                                            | Puesta en marcha, variables de entorno, scripts, Postman/Newman, tests y checklist          |
| [`docs/postman/`](docs/postman/)                                                              | Colección de Postman v2.1 (72 solicitudes) y entorno `Local` para el Collection Runner o Newman |
| [`docs/tarea-015/issue-05-proteger-recursos.md`](docs/tarea-015/issue-05-proteger-recursos.md) | Matriz de roles operación por operación, con un token por rol                               |
| [`docs/tarea-015/issue-06-openapi-bearer.md`](docs/tarea-015/issue-06-openapi-bearer.md)       | `bearerAuth` en el contrato y el flujo de **Authorize** en Swagger UI                       |
| [`docs/tarea-015/issue-07-hardening-owasp.md`](docs/tarea-015/issue-07-hardening-owasp.md)     | `helmet`, CSP compatible con Swagger UI y límite de intentos de login                       |
| [`docs/tarea-015/issue-08-refresh-token.md`](docs/tarea-015/issue-08-refresh-token.md)         | Refresh token opaco, rotación con detección de reuso, logout y decisión de transporte       |

<sub>[⬆ Volver al índice](#contenido)</sub>

---

## 9. Swagger UI

La API sirve el contrato **OpenAPI 3.2.1** de [`docs/openapi.yaml`](docs/openapi.yaml) y una interfaz **Swagger UI** estática (`swagger-ui-dist`) desde la propia app: no hay build ni servidor aparte.

### Cómo verla

1. Arrancar el servidor: `npm run dev`.
2. Abrir [http://localhost:3000/docs](http://localhost:3000/docs). La ruta redirige con `301` a `/docs/` (la barra final es necesaria: el `index.html` de `swagger-ui-dist` carga sus assets con rutas relativas).
3. El contrato crudo queda en [http://localhost:3000/openapi.yaml](http://localhost:3000/openapi.yaml) para descargarlo o pasarlo a otra herramienta.

Se ven las **38 operaciones** agrupadas por tag (`Health`, `Auth`, `Users`, `Patients`, `Doctors`, `Nurses`, `Appointments`, `Specialties`). El contrato declara el esquema `bearerAuth` (`type: http`, `scheme: bearer`, `bearerFormat: JWT`) a nivel global, así que arriba a la derecha aparece el botón **Authorize** y las 34 operaciones protegidas muestran un candado. Son públicas `GET /api/health`, `POST /api/auth/login`, `POST /api/auth/refresh` y `POST /api/auth/logout`.

### Autenticarse en Swagger UI (Authorize)

1. Desplegar `POST /api/auth/login` → **Try it out** → **Execute** con el cuerpo de ejemplo (`admin@hospital.local` / `Admin123!`). La respuesta `200` trae `data.accessToken`.
2. Copiar **solo** el valor del token (sin comillas).
3. Pulsar **Authorize** (candado de arriba a la derecha), pegar el token en el campo `Value` de `bearerAuth` **sin escribir `Bearer`** (Swagger UI arma `Authorization: Bearer <token>` por su cuenta) → **Authorize** → **Close**. Los candados quedan cerrados.
4. Probar `GET /api/auth/me` con **Try it out** → **Execute**: `200` con `{ "data": { "id", "name", "email", "role" } }`.
5. Para "desloguearse": **Authorize** → **Logout**.

> [!TIP]
> El access token vence a los 15 minutos. Si una operación responde `401` con `code: "INVALID_TOKEN"`, renová el par con `POST /api/auth/refresh` (tag `Auth`) o repetí el login y volvé a autorizar. El **Logout** de Swagger UI solo olvida el token en el navegador; para cerrar la sesión del lado del servidor está `POST /api/auth/logout`, que se llama a mano desde Swagger UI o con `curl` (no está conectado a ese botón).

### Qué se ve cuando falta permiso

| Situación                                     | Respuesta en Swagger UI                                                                            |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Sin autorizar (o después de **Logout**)       | `401 { "error": { "code": "UNAUTHENTICATED", "message": "Authentication token is required" } }`   |
| Token vencido o alterado                      | `401 { "error": { "code": "INVALID_TOKEN", "message": "Invalid or expired token" } }`            |
| Token válido con rol fuera de la matriz       | `403 { "error": { "code": "FORBIDDEN", "message": "Insufficient permissions" } }`                |

Ejemplo del `403`: entrar con `doctor@hospital.local` / `Doctor123!` y ejecutar `POST /api/patients`. Cada operación documenta su `401` y su `403` (salvo `GET /api/auth/me`, que acepta cualquier rol y solo documenta `401`) y su descripción indica `Allowed roles: …`.

### Ver el contrato sin levantar el servidor

- Abrir [`docs/openapi.yaml`](docs/openapi.yaml) con cualquier editor, o
- pegar su contenido en [https://editor.swagger.io](https://editor.swagger.io) para renderizarlo en el navegador sin backend, o
- validarlo por consola: `npx @redocly/cli lint docs/openapi.yaml`.

> [!NOTE]
> **Red local y CSP.** Swagger UI funciona igual abriéndola por `http` desde otra máquina de la LAN (`http://<IP>:3000/docs/`): la Content-Security-Policy de `helmet` se sirve sin `upgrade-insecure-requests`, así que el navegador no reescribe los assets ni el **Try it out** a `https`. La interfaz tampoco muestra el badge del validador externo (`validatorUrl: "none"`), para no pedirle una imagen a `validator.swagger.io` ni enviarle la URL del contrato.

<sub>[⬆ Volver al índice](#contenido)</sub>

---

## 10. Tecnologías

Versiones **instaladas** (tomadas de `package-lock.json`; `package.json` las declara con rangos `^`):

| Tecnología                  | Versión   | Para qué se usa en esta API                                                        |
| --------------------------- | --------- | ---------------------------------------------------------------------------------- |
| **Node.js**                 | 22 LTS o superior (probado con 24.21.0) | Runtime: ES Modules, servidor HTTP, scripts y suite de tests |
| **Express**                 | 5.3.0     | Framework HTTP: routers por recurso, middlewares y manejo centralizado de errores   |
| **Sequelize**               | 6.37.8    | ORM: modelos, asociaciones, validaciones y `sync`                                   |
| **PostgreSQL**              | 16.15     | Base de datos relacional (imagen `postgres:16.15` en `docker-compose.yaml`)         |
| **pg**                      | 8.23.1    | Driver de PostgreSQL que usa Sequelize                                              |
| **pg-hstore**               | 2.3.4     | Serialización de columnas `hstore` que Sequelize espera del driver                  |
| **bcrypt**                  | 6.0.0     | Hash adaptativo de contraseñas (`SALT_ROUNDS = 12`) y verificación en el login       |
| **jsonwebtoken**            | 9.0.3     | Firma y verificación de los Access Tokens (HS256, `iss`, `aud`, `exp`)               |
| **Yup**                     | 1.7.1     | DTOs de entrada y de query en el borde HTTP                                         |
| **cors**                    | 2.8.6     | Orígenes permitidos (`CORS_ORIGIN`, por defecto `http://localhost:5173`)             |
| **helmet**                  | 8.3.0     | Cabeceras de seguridad (CSP, HSTS, `nosniff`, `X-Frame-Options`, ...)                |
| **express-rate-limit**      | 8.7.5     | Límite de intentos en `POST /api/auth/login` (`429`)                                |
| **dotenv**                  | 18.0.10   | Carga de variables de entorno desde `.env` / `.env.test`                            |
| **swagger-ui-dist**         | 5.36.0    | Archivos estáticos de Swagger UI servidos en `/docs/`                               |
| **OpenAPI**                 | 3.2.1     | Contrato del API en [`docs/openapi.yaml`](docs/openapi.yaml), servido en `/openapi.yaml` |
| **Docker Compose**          | Compose v2 | Contenedor `hospitaldb` con PostgreSQL y volumen local `./postgres`                |
| **`node:test`**             | Incluido en Node.js | Runner de la suite de integración                                         |
| **supertest**               | 7.3.2     | Cliente HTTP de los tests: monta `createApp()` sin abrir el puerto 3000             |
| **yaml**                    | 2.9.1     | Parseo del contrato OpenAPI en `test/openapi.test.js` (dependencia de desarrollo)    |
| **Postman / Newman**        | Colección v2.1 | `docs/postman/`: 72 solicitudes ejecutables en Postman o con `npx newman`      |

> [!NOTE]
> `yaml`, `supertest` y la colección de Postman no forman parte del runtime de la API: solo se usan para probarla. Las dependencias de desarrollo (`supertest`, `yaml`) hacen falta para `npm test`; la colección de Postman se ejecuta con `npx newman`, que no es una dependencia del proyecto.

<sub>[⬆ Volver al índice](#contenido)</sub>

---

## 11. DER y relaciones

> [!NOTE]
> Esta sección retoma el **DER de la Clase 8** ([`node-fullstack-clase-08` § 3.3](https://github.com/aduartekopiustech/node-fullstack-clase-08#33-der-y-relaciones)) y lo actualiza con los cambios de la Tarea 015: los roles nuevos y el estado activo del usuario.

**DER** (Diagrama Entidad-Relación) es la foto del esquema: qué tablas existen, qué columnas tienen y cómo se conectan. Se lee de las claves: la **PK** identifica, la **FK** referencia y la **UK** garantiza unicidad.

```mermaid
erDiagram
    USERS {
        int id PK
        varchar name
        varchar email UK
        varchar password "NOT NULL — guarda el hash bcrypt"
        user_role role "NOT NULL — sin default"
        boolean is_active "NOT NULL DEFAULT true"
        timestamptz created_at
        timestamptz updated_at
    }

    REFRESH_TOKENS {
        int id PK
        int user_id FK
        varchar token_hash UK "SHA-256 del token opaco, en hexadecimal"
        timestamptz expires_at "NOT NULL"
        timestamptz revoked_at "NULL mientras la sesión está activa"
        timestamptz created_at
        timestamptz updated_at
    }

    SPECIALTIES {
        int id PK
        varchar name UK
        timestamptz created_at
        timestamptz updated_at
    }

    PATIENTS {
        int id PK
        varchar first_name
        varchar last_name
        varchar document_number UK
        date birth_date
        timestamptz created_at
        timestamptz updated_at
    }

    DOCTORS {
        int id PK
        varchar first_name
        varchar last_name
        varchar license_number UK
        int specialty_id FK
        timestamptz created_at
        timestamptz updated_at
    }

    NURSES {
        int id PK
        varchar first_name
        varchar last_name
        varchar license_number UK
        timestamptz created_at
        timestamptz updated_at
    }

    APPOINTMENTS {
        int id PK
        int patient_id FK
        int doctor_id FK
        timestamptz scheduled_at
        int duration_minutes "DEFAULT 30"
        varchar reason "NULL"
        appointment_status status "DEFAULT SCHEDULED"
        timestamptz cancelled_at "NULL"
        timestamptz created_at
        timestamptz updated_at
    }

    SPECIALTIES ||--o{ DOCTORS : "agrupa"
    PATIENTS ||--o{ APPOINTMENTS : "agenda"
    DOCTORS ||--o{ APPOINTMENTS : "atiende"
    USERS ||--o{ REFRESH_TOKENS : "inicia sesión"
```

**Qué cambió respecto de la Clase 8**

- `users.role` dejó de ser `ROLE_USER` / `ROLE_ADMIN` y ahora es `ADMIN` / `DOCTOR` / `RECEPTIONIST`, **sin valor por defecto**: el rol se elige explícitamente al crear el usuario y un rol fuera del ENUM devuelve `400`.
- `users.is_active` es nueva (`boolean NOT NULL DEFAULT true`): un usuario inactivo conserva sus datos pero no puede iniciar sesión (`401 INVALID_CREDENTIALS`) ni usar un token emitido antes de la baja (`401 UNAUTHENTICATED` en `/api/auth/me`).
- `refresh_tokens` es nueva también (issue #8): una fila por sesión abierta. Guarda el **hash** SHA-256 del refresh token (nunca el valor), cuándo vence y cuándo se revocó (rotación, logout, reuso o usuario dado de baja). Un usuario tiene cero o muchas sesiones; borrar el usuario borra sus sesiones.

El resto del esquema —`specialties`, `patients`, `doctors`, `nurses`, `appointments`, sus FK con `ON DELETE RESTRICT` y los índices únicos— no cambió en esta tarea.

**Cómo leerlo**

| Símbolo    | Significado                                                       |
| ---------- | ----------------------------------------------------------------- |
| `PK`       | Primary key: identifica la fila, única y no nula                  |
| `FK`       | Foreign key: referencia la PK de otra tabla                       |
| `UK`       | Unique key: no admite repetidos, pero puede cambiar               |
| `\|\|--o{` | Uno a cero-o-muchos: una especialidad tiene cero o muchos médicos |

**Las relaciones, en palabras**

| Relación                    | Cardinalidad | Regla                                                                                                        |
| --------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------ |
| `specialties` → `doctors`   | 1 : N        | Una especialidad agrupa muchos médicos; un médico pertenece a una                                            |
| `patients` → `appointments` | 1 : N        | Un paciente agenda cero o muchos turnos; cada turno es de un paciente                                        |
| `doctors` → `appointments`  | 1 : N        | Un médico atiende cero o muchos turnos; cada turno es de un médico                                           |
| `patients` ↔ `doctors`      | N : M        | **A través de `appointments`.** No es una relación directa: siempre pasa por un turno con fecha, hora y estado |
| `nurses` ↔ todo             | —            | Independiente en este MVP                                                                                    |
| `users` → `refresh_tokens`  | 1 : N        | Un usuario abre cero o muchas sesiones (una por login o dispositivo); cada sesión pertenece a un usuario. Es la **única** FK del esquema con `ON DELETE CASCADE` (ver abajo) |
| `users` ↔ todo              | —            | Independiente **en el DER**: no hay FK entre `users` y el personal médico. La relación es lógica (una persona con cuenta y rol) y ahora sí autoriza: el `role` del token decide qué operaciones puede llamar |

> [!NOTE]
> `password` guarda el **hash** bcrypt, no la contraseña: el DTO de salida es la frontera donde el valor deja de significar lo mismo. Ni la respuesta HTTP ni el contrato OpenAPI exponen esa columna.

> [!IMPORTANT]
> `scheduled_at` es `TIMESTAMPTZ`, no `DATE`: un turno ocurre en un instante concreto. Por eso las búsquedas por fecha usan un rango (00:00 del día → 00:00 del día siguiente) y nunca `=`.

> [!TIP]
> `ON DELETE` es parte del modelo, no un detalle del ORM. Con `RESTRICT`, borrar un paciente o un médico con turnos **falla** y la API responde `409` (`PATIENT_HAS_APPOINTMENTS` / `DOCTOR_HAS_APPOINTMENTS`): el motor avisa que dejaría datos huérfanos. Con `CASCADE` se borrarían turnos —y con ellos el registro de las cancelaciones— sin que nadie lo pidiera.

> [!NOTE]
> La excepción es `refresh_tokens`, la única relación con `ON DELETE CASCADE`: un refresh token no es un dato clínico que deba sobrevivir, es una **credencial**. Si se borra el usuario, sus sesiones tienen que desaparecer con él; con `RESTRICT` no se podría borrar ningún usuario que hubiera iniciado sesión y las sesiones huérfanas seguirían siendo válidas. Un refresh token que sobrevive a su usuario es un problema de seguridad.

<sub>[⬆ Volver al índice](#contenido)</sub>

---

## 12. Referencias

- 📘 [RFC 7519 — JSON Web Token (JWT)](https://www.rfc-editor.org/rfc/rfc7519)
- 🛠️ [JWT.io Debugger — Inspección y verificación de tokens](https://jwt.io/)
- 📦 [jsonwebtoken — Documentación en npm](https://www.npmjs.com/package/jsonwebtoken)
- 🛡️ [OWASP API Security Top 10 (2023)](https://owasp.org/API-Security/editions/2023/en/0x11-t10/)
- 🛡️ [OWASP REST Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html)
- 🔐 [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- 📄 [OpenAPI 3.0 — Bearer Authentication](https://swagger.io/docs/specification/v3_0/authentication/bearer-authentication/)

## Mentor

**Ariel Duarte** · Kopius · The Academy

<sub>[⬆ Volver al índice](#contenido)</sub>
