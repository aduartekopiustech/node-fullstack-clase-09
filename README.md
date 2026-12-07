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
9. [Refresh token: mecanismo y consumo desde React + axios](#9-refresh-token-mecanismo-y-consumo-desde-react--axios)
10. [Swagger UI](#10-swagger-ui)
11. [Tecnologías](#11-tecnologías)
12. [DER y relaciones](#12-der-y-relaciones)
13. [Despliegue en Railway (Release Promotion)](#13-despliegue-en-railway-release-promotion)
14. [Referencias](#14-referencias)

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
> El ejemplo de arriba es material de la clase. El contrato real de este repositorio vive en [`docs/openapi.yaml`](docs/openapi.yaml) (**OpenAPI 3.2.1**) y se sirve en `/openapi.yaml`; la interfaz interactiva está en `/docs` (ver [§10](#10-swagger-ui)).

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

#### Implementación en este repositorio

El desafío está implementado en la rama principal desde el issue [#8](https://github.com/aduartekopiustech/node-fullstack-clase-09/issues/8), con estas decisiones:

- **Refresh token opaco de 48 bytes aleatorios** (`crypto.randomBytes(48).toString("base64url")`, 64 caracteres) con **7 días** de vida por defecto, configurable con `REFRESH_TOKEN_TTL_DAYS`.
- **Solo se guarda su hash SHA-256** en la tabla `refresh_tokens` (`token_hash` único, `expires_at`, `revoked_at`): el valor en claro nunca se persiste ni se loguea.
- **Rotación en cada refresh**: el token usado queda revocado en la misma transacción que crea el nuevo, con `SELECT … FOR UPDATE` para que dos refresh simultáneos no emitan dos pares válidos.
- **Detección de reuso**: presentar un token ya rotado o deslogueado devuelve `401 INVALID_REFRESH_TOKEN` y revoca **todas** las sesiones del usuario (esa revocación se comitea aunque la respuesta sea `401`).
- **Logout `204` idempotente y sin oráculo**, y `ON DELETE CASCADE` en `refresh_tokens`: borrar el usuario cierra sus sesiones.

> [!IMPORTANT]
> **Transporte: body JSON, no cookie.** A diferencia de lo que recomienda la guía de arriba, en este repositorio el refresh token viaja en el **cuerpo JSON** del login (respuesta) y de `/api/auth/refresh` y `/api/auth/logout` (request). El motivo es que la API se consume desde clientes que no son un navegador con nuestra página (Swagger UI, Postman/Newman, `curl`, un front en otro origen): con cookie haría falta `credentials: "include"`, CORS con origen explícito y `SameSite=None; Secure` para orígenes cruzados, y todo el flujo quedaría atado al navegador. **Costo asumido:** el cliente debe guardar el refresh token donde pueda leerlo (`localStorage`/memoria), así que un XSS puede robarlo; se compensa con rotación, detección de reuso y revocación total, pero **la cookie `HttpOnly` sigue siendo la opción más segura para un navegador** porque el JavaScript de la página no puede leerla. El código del cliente elige explícitamente entre memoria, `sessionStorage` y `localStorage` en [§9](#9-refresh-token-mecanismo-y-consumo-desde-react--axios).

El mecanismo completo del backend, los errores que importan al cliente y la implementación de referencia con **React + axios** (interceptores, single-flight, varias pestañas, `AuthProvider`) están en [§9](#9-refresh-token-mecanismo-y-consumo-desde-react--axios).

<sub>[⬆ Volver al índice](#contenido)</sub>

---

## 8. Guía de uso de la API

Esta sección es el camino corto: levantar **Hospital API**, autenticarse y hacer la primera petición. La guía operativa completa —variables de entorno, Postman/Newman, tests y checklist— está en [`docs/guia-ejecucion.md`](docs/guia-ejecucion.md).

### Requisitos

| Requisito                          | Detalle                                                                                                                                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Node.js 22 LTS o superior**      | Hace falta para ejecutar el proyecto sin transpilar: ES Modules, `node --watch`, `node --test` y `node --env-file`. El badge del encabezado menciona `26.x LTS`; el mínimo real es 22 LTS (esta suite se corre sobre Node.js 24). |
| **Docker con Compose v2**          | Levanta PostgreSQL `16.15` en el contenedor `hospitaldb` según [`docker-compose.yaml`](docker-compose.yaml). Los datos quedan en `./postgres`. Usar `docker compose` (plugin de Docker), no el `docker-compose` viejo. |
| **`curl` u otro cliente HTTP**     | Para los ejemplos de esta sección. También sirven **Swagger UI** (§10), **Postman** o la colección de **Newman** de `docs/postman/`.                                                                              |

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
| `npm run db:bootstrap-admin` | `node scripts/bootstrap-admin.js` (lee `ADMIN_EMAIL`, `ADMIN_PASSWORD` y opcional `ADMIN_NAME`) | La base del entorno (`DB_*`) | Crear el primer `ADMIN` de un entorno real sin credenciales en el repo (issue #23) |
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
> Estas credenciales son **solo para desarrollo y tests**. Nunca las uses en un entorno real: viven en el repositorio porque el script que las siembra es parte del material de la clase. En producción el primer `ADMIN` se crea con `npm run db:bootstrap-admin`, que toma `ADMIN_EMAIL` y `ADMIN_PASSWORD` de variables de entorno (ver [`docs/despliegue-railway.md`](docs/despliegue-railway.md) §5).

### Autenticación paso a paso

Todos los endpoints de la API exigen `Authorization: Bearer <accessToken>` salvo `GET /api/health`, `POST /api/auth/login`, `POST /api/auth/refresh` y `POST /api/auth/logout`. Las rutas de documentación también son públicas y se sirven sin token: `GET /docs` (con sus assets bajo `/docs/`) y el contrato `GET /openapi.yaml`. El **access token** es un JWT firmado con **HS256**, `iss: hospital-api`, `aud: hospital-clients` y `expiresIn: 900` (15 minutos). Para no repetir el login cada 15 minutos, el login también entrega un **refresh token** opaco (7 días por defecto) que se canjea en `POST /api/auth/refresh` por un par nuevo.

El refresh token viaja en el **body del JSON** (decisión del issue #8), no en una cookie: sirve igual para clientes navegador, scripts y `curl`. La base guarda **solo su hash SHA-256**, nunca el valor. La variable opcional `REFRESH_TOKEN_TTL_DAYS` (entero positivo; por defecto `7`) cambia su duración y, si tiene un valor inválido, el servidor no arranca (`Failed to start server: REFRESH_TOKEN_TTL_DAYS must be a positive integer`). El detalle completo está en [`docs/tarea-015/issue-08-refresh-token.md`](docs/tarea-015/issue-08-refresh-token.md).

El mecanismo (rotación, detección de reuso, qué hace el cliente ante cada código de error) y el consumo desde un frontend con **React + axios** están en [§9](#9-refresh-token-mecanismo-y-consumo-desde-react--axios).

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

## 9. Refresh token: mecanismo y consumo desde React + axios

El desafío de [§7](#desafío-concepto-e-implementación-de-refresh-token) explica _por qué_ existen dos tokens; esta sección explica **cómo funciona el que está implementado en este repositorio** (issue [#8](https://github.com/aduartekopiustech/node-fullstack-clase-09/issues/8)) y **cómo lo consume un frontend React con axios**, que es el cliente real para el que se diseñó.

### Cómo funciona el par de tokens en la API

| Pieza                     | Valor en este repositorio                                                                                                                                                                 |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Access token**          | JWT firmado (HS256, `iss: hospital-api`, `aud: hospital-clients`), `expiresIn: 900` → **15 minutos**                                                                                       |
| **Refresh token**         | Opaco: 48 bytes aleatorios en Base64URL (64 caracteres, 384 bits de entropía). **No** es un JWT: no tiene puntos ni claims                                                                  |
| **Vida del refresh**      | 7 días (`refreshExpiresIn: 604800`, en segundos), configurable con `REFRESH_TOKEN_TTL_DAYS` (entero positivo; un valor inválido impide arrancar)                                            |
| **Por dónde viaja**       | En el **body JSON**: lo devuelve el login, y lo reciben `/api/auth/refresh` y `/api/auth/logout`. **No** se usa cookie (decisión del issue #8, ver [§7](#desafío-concepto-e-implementación-de-refresh-token)) |
| **Qué se guarda**         | Solo el **hash SHA-256** en `refresh_tokens.token_hash` (único e indexado). El valor en claro no se persiste ni se loguea                                                                   |
| **Rotación**              | Cada refresh revoca el token usado e inserta el nuevo en la **misma transacción** (`SELECT … FOR UPDATE`): nunca hay dos tokens activos de la misma sesión                                  |
| **Detección de reuso**    | Presentar un token ya revocado (rotado o deslogueado) devuelve `401 INVALID_REFRESH_TOKEN` y revoca **todas** las sesiones activas del usuario                                             |
| **Logout**                | `POST /api/auth/logout` → `204` sin cuerpo, idempotente y sin oráculo. Revoca solo ese token: las demás sesiones siguen vivas                                                                |
| **Baja del usuario**      | `users` → `refresh_tokens` es la **única** FK del esquema con `ON DELETE CASCADE`: un refresh token es una credencial, no un dato clínico                                                    |
| **Rate limit**            | Solo `POST /api/auth/login` (10 intentos cada 15 minutos por IP). `/refresh` y `/logout` no llevan limitador: el token tiene 384 bits y cada refresh ya consume una sesión válida. Queda como seguimiento en el issue [#19](https://github.com/aduartekopiustech/node-fullstack-clase-09/issues/19) |

La rotación es la pieza que más condiciona al frontend: **cada refresh token sirve una sola vez**. Guardar el token en una variable, en el estado de un componente o en dos pestañas a la vez y refrescar desde los dos lados no es un detalle de estilo: el segundo intento se interpreta como robo y cierra **todas** las sesiones del usuario.

### Endpoints de autenticación

| Operación              | Request                                                                 | Respuesta exitosa                                                                                                                                            |
| ---------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /api/auth/login` | `{ "email": "admin@hospital.local", "password": "Admin123!" }`       | `200 { "data": { "accessToken": "eyJ…", "tokenType": "Bearer", "expiresIn": 900, "refreshToken": "cTw…", "refreshExpiresIn": 604800 } }`             |
| `POST /api/auth/refresh` | `{ "refreshToken": "cTw…" }`                                         | `200` con **exactamente el mismo cuerpo** que el login: par nuevo, el anterior queda revocado en ese instante                                                |
| `POST /api/auth/logout` | `{ "refreshToken": "cTw…" }`                                          | `204` sin cuerpo (también si el token no existía o ya estaba revocado)                                                                                       |
| `GET /api/auth/me`     | Header `Authorization: Bearer <accessToken>`                            | `200 { "data": { "id": 1, "name": "Admin Hospital", "email": "admin@hospital.local", "role": "ADMIN" } }`                                            |

Consecuencias directas para el cliente:

- **Login y refresh devuelven el mismo shape** (`data` con los cinco campos), así que una sola función reemplaza el par en los dos casos.
- **`/refresh` y `/logout` son públicas y no llevan `Authorization`**: se autentican con el refresh token del body. Si se les manda un access token vencido no cambia nada, porque el middleware `authenticate` no participa.
- Un body inválido (`{}`, campo desconocido, valor que no es string) es `400 VALIDATION_ERROR`, **no** `401`: el DTO se valida antes del controlador.

### Qué significa cada error para el cliente

| HTTP  | `error.code`            | Cuándo lo devuelve la API                                                                     | Qué hace el frontend                                                        |
| ----- | ----------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `401` | `UNAUTHENTICATED`       | No hay header `Authorization`, el esquema no es `Bearer`, o el usuario del token ya no existe / está inactivo | Ir a login: no hay nada que refrescar                                       |
| `401` | `INVALID_TOKEN`         | El access token venció, está alterado, o la firma / `iss` / `aud` / `alg` no coincide          | Intentar **un** refresh y reintentar la petición original                    |
| `401` | `INVALID_REFRESH_TOKEN` | El refresh token no existe, venció, fue revocado **o se reusó** (en ese caso además se revocan todas las sesiones) | Limpiar los tokens y volver a login                                         |
| `401` | `INVALID_CREDENTIALS`   | Login con email inexistente, contraseña incorrecta o usuario inactivo                          | Mostrar error de credenciales; no refrescar                                  |
| `403` | `FORBIDDEN`             | El access token es válido pero el rol no alcanza para la operación                             | Mostrar "sin permisos"; **nunca** refrescar                                  |
| `429` | `TOO_MANY_REQUESTS`     | Se superó el límite de intentos de login                                                       | Esperar lo que indique `Retry-After`                                         |

> [!IMPORTANT]
> **Solo `INVALID_TOKEN` habilita el refresh.** Los cuatro `401` comparten el mismo formato de error, pero significan cosas distintas: refrescar ante cualquier `401` convierte un login fallido (`INVALID_CREDENTIALS`) o una sesión sin identidad (`UNAUTHENTICATED`) en un bucle de refreshes. Y un `403` no se arregla con un token nuevo: el rol no cambia al refrescar.

### Diagrama de secuencia

```mermaid
sequenceDiagram
    autonumber
    participant C as Componente React
    participant AX as axios (api)
    participant API as Hospital API
    participant DB as refresh_tokens

    C->>AX: api.get("/api/patients")
    AX->>API: GET /api/patients + Bearer <vencido>
    API-->>AX: 401 INVALID_TOKEN
    Note over AX: single-flight: una sola promesa de refresh<br/>compartida por todas las peticiones que fallaron
    AX->>API: POST /api/auth/refresh { refreshToken }
    API->>DB: SELECT … FOR UPDATE por token_hash
    DB-->>API: fila activa
    API->>DB: revoked_at = now (el usado) + INSERT del hash nuevo
    API-->>AX: 200 { accessToken, refreshToken, expiresIn: 900, … }
    AX->>AX: tokenStore.set(par nuevo)
    AX->>API: reintento GET /api/patients + Bearer <nuevo> (una sola vez)
    API-->>AX: 200 { data: [...] }
    AX-->>C: 200 { data: [...] }

    Note over AX,API: Camino de falla
    AX->>API: POST /api/auth/refresh { refreshToken revocado o vencido }
    API-->>AX: 401 INVALID_REFRESH_TOKEN
    Note over AX: tokenStore.clear() + onSessionExpired()
    AX-->>C: la promesa original se rechaza (no hay reintento)
    Note over C: logout local y redirección a /login
```

### Implementación con React + axios

Todo lo que sigue es código de un frontend Vite, copiable tal cual. El único supuesto es la variable de entorno `VITE_API_URL` (por defecto `http://localhost:3000`, el puerto de esta API).

#### Dónde se guardan los tokens

| Opción             | Sobrevive al F5 | Sobrevive a cerrar el navegador | Legible por JavaScript (XSS) |
| ------------------ | --------------- | ------------------------------- | ---------------------------- |
| Variable en memoria | No             | No                              | No                           |
| `sessionStorage`   | Sí (misma pestaña) | No                           | Sí                           |
| `localStorage`     | Sí              | Sí                              | Sí                           |
| Cookie `HttpOnly`  | Sí              | Según `Max-Age`                  | **No** (el navegador la envía sola) |

- **Access token → en memoria.** Vive 15 minutos, así que perderlo con un F5 no cuesta nada: se recupera con un refresh. En memoria ningún script inyectado lo lee desde el almacenamiento del navegador.
- **Refresh token → persistido.** Si viviera solo en memoria, cada recarga de la página expulsaría al usuario al login y el refresh token perdería su propósito.

> [!WARNING]
> **Decisión del ejemplo:** el refresh token se guarda en **`localStorage`**. Es lo más simple y lo que permite compartir la sesión entre pestañas, pero **cualquier XSS puede leerlo**. Si preferís acotar la ventana, cambiá `localStorage` por `sessionStorage` (sobrevive a la recarga, muere al cerrar la pestaña y no se comparte); el resto del código no cambia. La solución de fondo es la del [§7](#desafío-concepto-e-implementación-de-refresh-token): devolver el refresh token en una cookie `HttpOnly; Secure; SameSite`, que el JavaScript de la página no puede leer. Este backend no lo hace (viaja en el body para servir igual a navegador, Postman y `curl`), así que el riesgo de XSS se compensa con rotación, detección de reuso y revocación total — no desaparece.

#### `src/api/tokenStore.js`

Un único dueño del par de tokens: el cliente axios, el `AuthProvider` y el logout leen de acá. Cambiar la persistencia se hace en este archivo y en ningún otro.

```javascript
// src/api/tokenStore.js
const REFRESH_TOKEN_KEY = "hospital.refreshToken";

// El access token queda solo en memoria: no sobrevive a una recarga y ningún
// XSS lo encuentra en el almacenamiento del navegador.
let accessToken = null;
let accessTokenExpiresAt = 0;

export const tokenStore = {
  getAccessToken: () => accessToken,

  // Se lee del almacenamiento en cada llamada (no se cachea en una variable):
  // así esta pestaña ve el token que dejó otra. Es la base de la mitigación
  // multi-pestaña de más abajo.
  getRefreshToken: () => window.localStorage.getItem(REFRESH_TOKEN_KEY),

  // Acepta el objeto `data` del login y del refresh tal cual.
  set({ accessToken: nextAccessToken, refreshToken, expiresIn = 900 }) {
    accessToken = nextAccessToken;
    accessTokenExpiresAt = Date.now() + expiresIn * 1000;
    window.localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
  },

  // Lo usa el refresh proactivo opcional para saber cuándo conviene renovar.
  getAccessTokenExpiresAt: () => accessTokenExpiresAt,

  clear() {
    accessToken = null;
    accessTokenExpiresAt = 0;
    window.localStorage.removeItem(REFRESH_TOKEN_KEY);
  },
};
```

#### `src/api/client.js`

La instancia de axios con los dos interceptores: uno pone el access token, el otro lo renueva **una vez** y reintenta.

```javascript
// src/api/client.js
import axios from "axios";
import { tokenStore } from "./tokenStore.js";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3000";

export const api = axios.create({ baseURL: API_URL });

// Las tres rutas de auth se autentican con el refresh token del body, no con el
// access token. Quedan fuera de los interceptores: un 401 en /refresh se
// responde, no se reintenta (si no, el refresh de un refresh sería un bucle).
const AUTH_PATHS = ["/api/auth/login", "/api/auth/refresh", "/api/auth/logout"];
const isAuthPath = (url = "") => AUTH_PATHS.some((path) => url.startsWith(path));

// El cliente HTTP no sabe navegar ni redirigir: solo avisa que la sesión
// terminó. El AuthProvider registra el callback.
let onSessionExpired = () => {};
export const setSessionExpiredHandler = (handler) => {
  onSessionExpired = handler;
};

// 1) Access token en cada petición que lo necesite.
api.interceptors.request.use((config) => {
  const accessToken = tokenStore.getAccessToken();

  if (accessToken && !isAuthPath(config.url)) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }

  return config;
});

// 2) Un solo refresh a la vez (single-flight).
// Con este backend un refresh token sirve UNA sola vez. Si dos peticiones
// presentan el mismo token (las dos fallaron casi al mismo tiempo y cada una
// refresca por su cuenta), la segunda se lee como reuso y el backend revoca
// TODAS las sesiones del usuario. Por eso todas comparten una única promesa.
let refreshing = null;

const withCrossTabLock = (task) =>
  typeof navigator !== "undefined" && navigator.locks
    ? navigator.locks.request("hospital-refresh-token", task)
    : task();

const refreshOnce = () =>
  withCrossTabLock(async () => {
    // Se lee el refresh token DENTRO del lock: si otra pestaña acaba de rotar,
    // acá ya está el token nuevo y nunca se le presenta uno ya consumido.
    const refreshToken = tokenStore.getRefreshToken();

    if (!refreshToken) {
      throw new Error("Missing refresh token");
    }

    const response = await api.post("/api/auth/refresh", { refreshToken });
    const pair = response.data.data;

    tokenStore.set(pair);

    return pair.accessToken;
  });

const refreshInFlight = () => {
  if (!refreshing) {
    refreshing = refreshOnce().finally(() => {
      refreshing = null;
    });
  }

  return refreshing;
};

// Lo usa el refresh proactivo (más abajo).
export const refreshAccessToken = refreshInFlight;

// 3) Reintento único después de renovar.
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const { config, response } = error;

    // Red caída, cancelación o ruta de auth: se propaga sin tocar los tokens.
    if (!response || !config || isAuthPath(config.url)) {
      return Promise.reject(error);
    }

    // El código del backend NO está en error.code (ese lo usa axios para lo
    // suyo: ERR_BAD_REQUEST, ERR_NETWORK…) sino en response.data.error.code.
    const code = response.data?.error?.code;

    // Solo INVALID_TOKEN se arregla refrescando. INVALID_CREDENTIALS y
    // UNAUTHENTICATED (usuario dado de baja) también son 401 y no se arreglan.
    if (response.status !== 401 || code !== "INVALID_TOKEN" || config._retry) {
      return Promise.reject(error);
    }

    config._retry = true; // como máximo un reintento por petición

    try {
      await refreshInFlight();
    } catch (refreshError) {
      // El refresh falló: la sesión ya no existe del lado del servidor.
      tokenStore.clear();
      onSessionExpired();
      return Promise.reject(refreshError);
    }

    // El interceptor de request vuelve a correr con el access token nuevo.
    return api(config);
  },
);
```

**Por qué el single-flight es obligatorio con este backend y no un "nice to have":** el servidor implementa rotación con detección de reuso. Dos refresh con el mismo token no compiten por el mismo par, no se "duplican": el que llega segundo encuentra la fila ya revocada y lo trata como **token robado**. La respuesta es `401 INVALID_REFRESH_TOKEN` para esa petición y la revocación de **todas** las sesiones del usuario, incluidas las que no participaron. Sin single-flight, una pantalla que dispara cinco `GET` en paralelo después de 15 minutos de inactividad puede terminar en ese escenario: en el mejor de los casos encadena cinco rotaciones en serie (cinco filas nuevas y cinco escrituras por una sola sesión) y en el peor dos de esas peticiones presentan el mismo token y cierran todas las sesiones. Con single-flight hay **una** llamada a `/api/auth/refresh` y las cinco peticiones se reintentan con el mismo access token nuevo. Lo mismo aplica al arranque de la app: el bootstrap del `AuthProvider` no debe refrescar en paralelo con la primera petición de un componente.

#### Varias pestañas

El single-flight vive **dentro de una pestaña**: es una variable del módulo. Con el refresh token en `localStorage`, dos pestañas comparten el mismo token, y si las dos recargan a la vez (o las dos reciben un `401` en el mismo segundo) cada una lanza su propio refresh. Si las dos presentan el mismo token, el backend lo lee como reuso y cierra todas las sesiones: el usuario vuelve al login en todas las pestañas.

La mitigación de tres líneas ya está en `client.js` (`withCrossTabLock`):

- **`navigator.locks.request("hospital-refresh-token", …)`** serializa el refresh entre todas las pestañas del mismo origen. Solo una entra; las demás esperan.
- **El refresh token se lee dentro del lock**, nunca antes: la pestaña que esperó encuentra el token que dejó la primera y lo usa en un refresh normal (una rotación más, sin reuso y sin revocación).
- **Fallback:** `navigator.locks` está en Chrome, Edge y Firefox; si el navegador no lo implementa, la tarea corre sin lock y el único escudo es el single-flight por pestaña. `navigator.locks` no existe fuera del navegador (por ejemplo, en un test de Node), de ahí el `typeof`.

Si además querés que las pestañas no encadenen rotaciones, publicá el par nuevo por `BroadcastChannel` y consumilo en las demás:

```javascript
// src/api/auth-channel.js
const channel =
  typeof BroadcastChannel === "undefined"
    ? null
    : new BroadcastChannel("hospital-auth");

// La pestaña que refrescó avisa; las demás guardan el par sin llamar a la API.
export const publishTokens = (pair) => channel?.postMessage({ type: "tokens", pair });

// Y avisa el logout para que ninguna quede con una sesión que ya no existe.
export const publishLogout = () => channel?.postMessage({ type: "logout" });

export const onAuthMessage = (handler) =>
  channel?.addEventListener("message", (event) => handler(event.data));
```

#### Refresh proactivo (opcional)

Refrescar 60 segundos antes de que venza el access token evita el `401` y el reintento en la primera petición después de la pausa. Es opcional: el interceptor ya cubre el caso, así que esto solo ahorra una ida y vuelta.

```javascript
// src/auth/useProactiveRefresh.js
import { useEffect } from "react";
import { refreshAccessToken } from "../api/client.js";
import { tokenStore } from "../api/tokenStore.js";

export const useProactiveRefresh = ({ enabled }) => {
  useEffect(() => {
    if (!enabled) return undefined;

    // 60 s de margen: tolera relojes desfasados y latencia de red.
    const delay = Math.max(0, tokenStore.getAccessTokenExpiresAt() - Date.now() - 60_000);

    const timer = setTimeout(() => {
      // Si falla, NO se desloguea acá: el 401 de la próxima petición decide.
      refreshAccessToken().catch(() => {});
    }, delay);

    return () => clearTimeout(timer);
  }, [enabled]);
};
```

> [!NOTE]
> Cuidado con los supuestos: los navegadores frenan los `setTimeout` de las pestañas en segundo plano, y el `expiresAt` es el reloj del cliente, no el del servidor. Por eso el refresco proactivo es un **extra**: la fuente de verdad sigue siendo el `401 INVALID_TOKEN` con su refresh + reintento.

#### `src/auth/AuthProvider.jsx` y `useAuth`

El estado de sesión de la aplicación, con un solo lugar que llama a `/login`, `/logout`, `/refresh` y `/me`.

```jsx
// src/auth/AuthProvider.jsx
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { api, refreshAccessToken, setSessionExpiredHandler } from "../api/client.js";
import { tokenStore } from "../api/tokenStore.js";

const AuthContext = createContext(null);

// status: "loading" (todavía no sabemos si hay sesión) |
//         "authenticated" | "anonymous"
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState("loading");

  const clearSession = useCallback(() => {
    tokenStore.clear();
    setUser(null);
    setStatus("anonymous");
  }, []);

  const loadMe = useCallback(async () => {
    const response = await api.get("/api/auth/me");
    setUser(response.data.data);
    return response.data.data;
  }, []);

  const login = useCallback(
    async (email, password) => {
      const response = await api.post("/api/auth/login", { email, password });

      // Login y refresh devuelven el mismo shape: el store recibe el par tal cual.
      tokenStore.set(response.data.data);

      const me = await loadMe();
      setStatus("authenticated");
      return me;
    },
    [loadMe],
  );

  const logout = useCallback(async () => {
    const refreshToken = tokenStore.getRefreshToken();

    try {
      // 204 idempotente. Si la red falla igual hay que olvidar los tokens.
      if (refreshToken) {
        await api.post("/api/auth/logout", { refreshToken });
      }
    } finally {
      clearSession();
    }
  }, [clearSession]);

  // El interceptor avisa cuando el refresh falló: la sesión ya no existe.
  useEffect(() => {
    setSessionExpiredHandler(clearSession);
  }, [clearSession]);

  // Bootstrap: después de una recarga solo queda el refresh token (el access
  // token vivía en memoria). Se canjea una vez y se lee el perfil.
  useEffect(() => {
    const bootstrap = async () => {
      if (!tokenStore.getRefreshToken()) {
        setStatus("anonymous");
        return;
      }

      try {
        // refreshAccessToken es el single-flight del cliente: si el efecto corre
        // dos veces (React StrictMode en desarrollo) o un componente dispara
        // peticiones al mismo tiempo, hay UNA sola llamada a /api/auth/refresh.
        await refreshAccessToken();
        await loadMe();
        setStatus("authenticated");
      } catch {
        // Token vencido, revocado o reusado: se arranca de cero.
        clearSession();
      }
    };

    bootstrap();
  }, [loadMe, clearSession]);

  const value = useMemo(
    () => ({ user, status, login, logout }),
    [user, status, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useAuth must be used inside <AuthProvider>");
  }

  return context;
};
```

El bootstrap usa `refreshAccessToken`, el single-flight del cliente: si el efecto se ejecuta dos veces (React **StrictMode** en desarrollo monta, desmonta y vuelve a montar) hay **una sola** llamada a `/api/auth/refresh`, y no dos con el mismo token. Si el refresh token ya no sirve, el `catch` limpia la sesión una sola vez en lugar de entrar en el ciclo refresh → 401 → refresh.

#### `ProtectedRoute` con react-router v6

```jsx
// src/auth/ProtectedRoute.jsx
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "./AuthProvider.jsx";

// Uso en el router:
//   <Route element={<ProtectedRoute />}>…</Route>
//   <Route element={<ProtectedRoute roles={["ADMIN"]} />}>…</Route>
export default function ProtectedRoute({ roles }) {
  const { user, status } = useAuth();
  const location = useLocation();

  // Sin este estado intermedio, el primer render redirigiría a /login antes de
  // que el bootstrap termine de canjear el refresh token.
  if (status === "loading") {
    return <p>Cargando sesión…</p>;
  }

  if (status !== "authenticated") {
    // state.from: el login puede volver a la pantalla que se quería abrir.
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  // El rol acá solo esconde pantallas: la autorización real la hace la API con
  // 403 (el role viaja en el JWT). Nunca reemplaza al middleware authorize.
  if (roles && !roles.includes(user.role)) {
    return <Navigate to="/forbidden" replace />;
  }

  return <Outlet />;
}
```

#### `429` en el login y `403` en la interfaz

- **`429 TOO_MANY_REQUESTS`** (solo login): el límite es por IP, 10 intentos cada 15 minutos. Mostrar el `Retry-After` de la respuesta y **no** reintentar automáticamente: cada reintento consume cupo.
- **`403 FORBIDDEN`**: el access token es válido, el rol no alcanza. No se refresca (el rol no cambia al renovar) y no se desloguea: se avisa y se esconde la acción.

```jsx
const onLoginError = (error) => {
  const status = error.response?.status;
  const code = error.response?.data?.error?.code;

  if (status === 429) {
    const retryAfter = error.response.headers["retry-after"];
    setFormError(`Demasiados intentos. Probá de nuevo en ${retryAfter} s.`);
    return;
  }

  if (code === "INVALID_CREDENTIALS") {
    // Mismo mensaje para email inexistente, contraseña incorrecta y usuario
    // inactivo: la API no distingue y el formulario tampoco debe hacerlo.
    setFormError("Email o contraseña incorrectos.");
    return;
  }

  setFormError("No se pudo iniciar sesión.");
};

// En un componente protegido: 403 no es "sesión vencida".
const onActionError = (error) => {
  if (error.response?.status === 403) {
    setNotice("No tenés permisos para esta acción.");
  }
};
```

#### CORS

El backend arma la lista de orígenes permitidos desde `CORS_ORIGIN` ([`src/app.js`](src/app.js)), por defecto `http://localhost:5173` (el puerto de Vite) y acepta varios separados por coma. Si el frontend corre en otro puerto u origen, hay que agregarlo:

```bash
CORS_ORIGIN=http://localhost:5173,http://localhost:4173
```

- El `Content-Type: application/json` y el header `Authorization` disparan un **preflight** `OPTIONS`; el middleware `cors` lo responde, no hay que declarar rutas `OPTIONS` a mano.
- Como el refresh token viaja en el body y **no** en una cookie, no hace falta `withCredentials` en axios ni `Access-Control-Allow-Credentials` en el backend: el navegador manda solo el body y el header explícito.
- Un origen que no está en la lista falla en el navegador con un error de CORS, no con `401`: si "no llega nada", revisar `CORS_ORIGIN` antes que la autenticación.

### Checklist y errores comunes

- [ ] **Un solo refresh en vuelo.** Sin single-flight, N peticiones paralelas con el access token vencido se convierten en N refresh; si dos llegan con el mismo token, el segundo se lee como reuso y **cierra todas las sesiones**. Es el error más caro de este backend.
- [ ] **Un solo reintento por petición.** La marca `_retry` evita el bucle `401 → refresh → 401 → refresh`. Si el reintento también devuelve `INVALID_TOKEN`, la sesión está rota: limpiar y a login.
- [ ] **Nunca refrescar ante `403`.** El rol del JWT no cambia al renovar: refrescar solo convierte un error de permisos en un bucle de peticiones.
- [ ] **Nunca refrescar los endpoints de auth.** Sin la lista `AUTH_PATHS`, un `/login` fallido (`INVALID_CREDENTIALS`) o un `/refresh` con el token revocado se reintentan solos.
- [ ] **No leer `error.code`.** El código del backend viene en `error.response.data.error.code`; `error.code` es el código interno de axios.
- [ ] **Limpiar siempre al fallar el refresh.** Si el `catch` no hace `tokenStore.clear()` y no avisa a la app, la interfaz queda en un estado "autenticado" con tokens muertos y reintenta en cada navegación.
- [ ] **El refresh token se lee de su fuente, no de una variable.** Una copia local (o el estado de un componente) puede estar ya rotada: leerlo de `tokenStore` justo antes de usarlo; y dentro del lock entre pestañas, siempre después de adquirirlo.
- [ ] **Ojo con las pestañas y con el doble montaje de React.** Dos pestañas con el mismo refresh token, o un efecto que se ejecuta dos veces en desarrollo (StrictMode), pueden llamar a `/refresh` dos veces con el mismo token y disparar la revocación total. Por eso el bootstrap usa el single-flight y `navigator.locks` cubre el caso entre pestañas.
- [ ] **No guardar tokens en Redux, en `console.log` ni en el reporte de errores.** Los devtools, las trazas y Sentry terminan mostrando el refresh token en claro.
- [ ] **No registrarlos en el `Authorization` de los logs del cliente.** El access token en un log es una credencial válida por 15 minutos; el refresh token, por 7 días.

<sub>[⬆ Volver al índice](#contenido)</sub>

---

## 10. Swagger UI

La API sirve el contrato **OpenAPI 3.2.1** de [`docs/openapi.yaml`](docs/openapi.yaml) y una interfaz **Swagger UI** estática (`swagger-ui-dist`) desde la propia app: no hay build ni servidor aparte.

### Cómo verla

1. Arrancar el servidor: `npm run dev`.
2. Abrir [http://localhost:3000/docs](http://localhost:3000/docs). La ruta redirige con `301` a `/docs/` (la barra final es necesaria: el `index.html` de `swagger-ui-dist` carga sus assets con rutas relativas).
3. El contrato crudo queda en [http://localhost:3000/openapi.yaml](http://localhost:3000/openapi.yaml) para descargarlo o pasarlo a otra herramienta.

Se ven las **38 operaciones** agrupadas por tag (`Health`, `Auth`, `Users`, `Patients`, `Doctors`, `Nurses`, `Appointments`, `Specialties`). El contrato declara el esquema `bearerAuth` (`type: http`, `scheme: bearer`, `bearerFormat: JWT`) a nivel global, así que arriba a la derecha aparece el botón **Authorize** y las 34 operaciones protegidas muestran un candado. Son públicas `GET /api/health`, `POST /api/auth/login`, `POST /api/auth/refresh` y `POST /api/auth/logout`.

### Producción

La misma interfaz se sirve desde la API publicada en Railway, sin build ni servidor aparte:

| Recurso          | URL                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| API              | [https://api-production-c170d3d7.up.railway.app](https://api-production-c170d3d7.up.railway.app)                                          |
| **Swagger UI**   | [https://api-production-c170d3d7.up.railway.app/docs](https://api-production-c170d3d7.up.railway.app/docs)                               |
| Contrato OpenAPI | [https://api-production-c170d3d7.up.railway.app/openapi.yaml](https://api-production-c170d3d7.up.railway.app/openapi.yaml)               |
| Health           | [https://api-production-c170d3d7.up.railway.app/api/health](https://api-production-c170d3d7.up.railway.app/api/health) → `{"status":"ok","version":"X.Y.Z"}` |

> [!IMPORTANT]
> **Para operar la API hace falta un usuario.** Salvo `GET /api/health`, `POST /api/auth/login`, `/refresh` y `/logout`, todas las operaciones exigen `Authorization: Bearer <token>`: sin sesión iniciada, Swagger UI solo sirve para leer el contrato y las operaciones protegidas responden `401 UNAUTHENTICATED`. En producción **no existen** las credenciales del seed (`admin@hospital.local` y compañía, ver [Usuarios de prueba](#usuarios-de-prueba)): el primer `ADMIN` se crea una sola vez con `npm run db:bootstrap-admin` ([`docs/despliegue-railway.md`](docs/despliegue-railway.md) §5) y **solo ese `ADMIN`** crea al resto de los usuarios con `POST /api/users` (todo `/api/users` es `ADMIN`). Con esas credenciales, el flujo es el mismo de [Autenticarse en Swagger UI (Authorize)](#autenticarse-en-swagger-ui-authorize).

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

## 11. Tecnologías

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
| **Docker**                  | `node:22-slim` (multi-stage) | [Imagen de producción](Dockerfile) que se construye una sola vez en GitHub Actions, se publica en GHCR (`ghcr.io/aduartekopiustech/hospital-api`) y Railway despliega por digest |
| **`node:test`**             | Incluido en Node.js | Runner de la suite de integración                                         |
| **supertest**               | 7.3.2     | Cliente HTTP de los tests: monta `createApp()` sin abrir el puerto 3000             |
| **yaml**                    | 2.9.1     | Parseo del contrato OpenAPI en `test/openapi.test.js` (dependencia de desarrollo)    |
| **Postman / Newman**        | Colección v2.1 | `docs/postman/`: 72 solicitudes ejecutables en Postman o con `npx newman`      |

> [!NOTE]
> `yaml`, `supertest` y la colección de Postman no forman parte del runtime de la API: solo se usan para probarla. Las dependencias de desarrollo (`supertest`, `yaml`) hacen falta para `npm test`; la colección de Postman se ejecuta con `npx newman`, que no es una dependencia del proyecto.

<sub>[⬆ Volver al índice](#contenido)</sub>

---

## 12. DER y relaciones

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

## 13. Despliegue en Railway (Release Promotion)

La API se publica en **Railway** desde una imagen **Docker** construida una sola vez por GitHub Actions. La estrategia es **Release Promotion**: `main` es la única rama de integración, un **tag SemVer** produce el artefacto y el paso a producción es un **acto explícito** (publicar el release, aprobar el environment), nunca un `git push`.

### El camino completo, en un gráfico

Pensado para leerlo sin saber de infraestructura: cada caja es un paso, en orden de arriba hacia abajo. Las cajas amarillas son **acciones de una persona** (👤), las azules **las hace GitHub solo** (⚙️), la verde es el servicio publicado, la violeta la base de datos y la gris las personas que usan la API.

```mermaid
flowchart TD
    classDef humano fill:#fff4d6,stroke:#a86b00,stroke-width:2px,color:#3a2500
    classDef auto fill:#e7effd,stroke:#2f5cb5,stroke-width:1px,color:#10233f
    classDef prod fill:#e4f5e9,stroke:#1f7a3d,stroke-width:1px,color:#10331c
    classDef dato fill:#f3e8fd,stroke:#6b21a8,stroke-width:1px,color:#2d0a4a
    classDef gente fill:#f1f1f1,stroke:#6b6b6b,stroke-width:1px,color:#222222

    subgraph S1["1. Desarrollo"]
        A["👤 Programás una mejora en tu rama"]:::humano --> B["👤 Abrís un Pull Request: pedís que revisen el cambio"]:::humano
    end

    subgraph S2["2. Armado (GitHub)"]
        C["⚙️ CI: corre los tests y prueba el build. No publica nada"]:::auto
        D["👤 Merge a main, la rama principal"]:::humano
        E["👤 Tag vX.Y.Z: la versión del proyecto"]:::humano
        F["⚙️ Release: arma el paquete una sola vez"]:::auto
        G[("GHCR: la imagen guardada con su huella (digest)")]:::auto
        H["⚙️ Pre-release: candidata, todavía sin desplegar"]:::auto
    end

    subgraph S3["3. Aprobación"]
        I["👤 Publicás el release: habilitás el deploy"]:::humano
        J["👤 Aprobás el deployment en production"]:::humano
        R["👤 🔁 Rollback: promovés la versión anterior"]:::humano
    end

    subgraph S4["4. Producción (Railway)"]
        K["⚙️ Promote: pide ese digest exacto, sin rearmar nada"]:::auto
        L["⚙️ Railway descarga la imagen y la pone a correr"]:::auto
        M["⚙️ Espera SUCCESS y prueba /api/health"]:::auto
        N["🟢 La API responde en producción. Swagger en /docs"]:::prod
        P["👥 Personas y navegador"]:::gente
        O[("PostgreSQL de Railway, solo por red privada")]:::dato
    end

    B --> C --> D --> E --> F --> G --> H --> I --> J --> K --> L --> M --> N
    N -->|"HTTPS"| P
    N -->|"red privada"| O
    R -.->|"mismo paquete, sin rearmar"| K
```

### Cómo leer el gráfico

- **Versión (tag):** un nombre fijo, como `v1.2.0`, que marca un punto exacto del proyecto. Es lo que se promueve, no una rama.
- **Armar el paquete una sola vez:** GitHub convierte el proyecto en una **imagen Docker** (el "paquete" que corre en el servidor) y la guarda. Se arma una única vez, así producción ejecuta exactamente lo que se probó; si se desplegara de nuevo rearmándolo, podría ser otro contenido con el mismo número de versión.
- **Huella digital (digest):** el identificador único de ese paquete. Permite decir "este contenido exacto" sin depender de un nombre que podría repetirse.
- **Pre-release y publicar:** el workflow deja la versión creada pero **sin desplegar**, como candidata. Publicarla es el gesto humano que habilita la salida a producción.
- **Aprobación:** segundo control, en el entorno `production` de GitHub. Si la versión no es la correcta, se rechaza y producción no se toca.
- **Qué hace Railway:** solo **ejecuta** la imagen; no lee el repositorio ni compila código. Después se verifica que responda la versión promovida.
- **Rollback:** volver a promover una versión anterior. Se usa el mismo paquete ya guardado: no se reconstruye nada ni se revierten commits.

El detalle paso a paso, con los comandos exactos, está en [Promover una versión a producción](#promover-una-versión-a-producción).

Cada etapa y el workflow que la implementa:

| Etapa                | Quién la ejecuta                                                                                                                              | Resultado                                                                                       |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Integración          | [`ci.yml`](.github/workflows/ci.yml) en cada PR y push a `main`                                                                                | Suite completa con PostgreSQL 16 + `docker build` sin push                                       |
| Construcción         | [`release.yml`](.github/workflows/release.yml) al empujar un tag `vX.Y.Z` sobre un commit de `main`                                            | Imagen inmutable en GHCR (`:X.Y.Z`, `:sha-<short>`, digest) + GitHub Release en **prerelease**   |
| Promoción            | [`promote.yml`](.github/workflows/promote.yml) al publicar el release (o a mano con el tag)                                                     | Aprobación del environment `production` → Railway despliega **el mismo digest** y verifica `/api/health` |
| Rollback             | `promote.yml` con el tag de la versión anterior                                                                                                | El digest anterior, sin reconstruir nada                                                        |

El `version` de `/api/health` lo inyecta el build (`APP_VERSION`): es la forma de probar que el digest que corre en producción es el del release promovido. Railway no construye desde el repositorio, solo ejecuta la imagen; la base es un servicio **PostgreSQL 18** del mismo proyecto, por red privada.

### Promover una versión a producción

El camino completo, de `main` al servicio en producción. Railway no construye desde el repositorio: cada paso solo mueve un artefacto que ya existe.

1. **Mergear el PR a `main`** con el CI en verde ([`ci.yml`](.github/workflows/ci.yml)). `main` es la única rama de integración: no se taggea una rama de trabajo.
2. **Crear el tag SemVer anotado** sobre ese commit y empujarlo:

   ```bash
   git checkout main
   git pull --ff-only
   git tag -a vX.Y.Z -m "vX.Y.Z"
   git push origin vX.Y.Z
   ```

   Ese push dispara **Release** ([`release.yml`](.github/workflows/release.yml)): valida el tag (SemVer estricto y commit ancestro de `origin/main`), corre la suite, construye la imagen **una sola vez**, la publica en GHCR y crea el GitHub Release `vX.Y.Z` como **prerelease** con el digest en el cuerpo. Todavía no hay deploy.
3. **Publicar el release.** GitHub → **Releases** → `vX.Y.Z` → **Edit** → en **Release label** elegir **`Latest`** → **Update release**. El selector muestra `None` / `Pre-release` / `Latest`; en el **primer** release del repositorio solo aparecen `None` y `Pre-release`, así que ahí se elige `None`. Publicar el release es el acto humano que habilita el deploy; editar un release ya publicado no vuelve a dispararlo.
4. **Aprobar el deployment.** Publicar el release dispara **Promote** ([`promote.yml`](.github/workflows/promote.yml)), que queda esperando en el environment `production`. Si el environment tiene **required reviewers**: Actions → **Promote** → **Review deployments** → `production` → **Approve and deploy**. Si el release es el equivocado, se rechaza la aprobación y producción no se toca.
5. **Esperar el workflow.** Promote resuelve el digest del release **sin reconstruir**, lo aplica como fuente del servicio en Railway, lo relee para confirmar que quedó aplicado (_read-back_), despliega, espera el deployment en `SUCCESS` (tope 15 minutos) y hace el smoke test: `GET /api/health` tiene que responder el `version` promovido (tope 10 minutos).
6. **Verificar a mano** que lo que responde es la versión promovida:

   ```bash
   curl -s https://api-production-c170d3d7.up.railway.app/api/health
   # {"status":"ok","version":"X.Y.Z"}
   ```

Para operar la API ya desplegada hace falta un usuario `ADMIN`: el primero se crea una sola vez con `npm run db:bootstrap-admin` y los demás los crea ese `ADMIN` con `POST /api/users` ([`docs/despliegue-railway.md`](docs/despliegue-railway.md) §5). Con ese token, Swagger UI queda en [https://api-production-c170d3d7.up.railway.app/docs](https://api-production-c170d3d7.up.railway.app/docs) (ver [§10](#10-swagger-ui)).

> [!TIP]
> **Rollback y correcciones.** El rollback es volver a promover un tag anterior: Actions → **Promote** → **Run workflow** con `tag = vX.Y.Z` de la versión previa (si el environment restringe los deployments a tags, elegir ese tag como ref) y aprobar; se despliega el digest ya publicado, sin reconstruir ni revertir commits. Una versión publicada **nunca se reconstruye**: para corregir algo se corta un **patch nuevo** (`vX.Y.Z+1`).

La configuración paso a paso —proyecto y servicio en Railway, reference variables, environment `production` de GitHub, token, rulesets— y el runbook completo (release, promoción, verificación, rollback y tabla de problemas frecuentes) están en **[`docs/despliegue-railway.md`](docs/despliegue-railway.md)** §4.

<sub>[⬆ Volver al índice](#contenido)</sub>

---

## 14. Referencias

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
