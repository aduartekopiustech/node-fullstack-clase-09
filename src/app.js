import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { apiRouter } from "./routes/index.js";
import { authRouter } from "./routes/auth.routes.js";
import { notFoundHandler } from "./middlewares/not-found.middleware.js";
import { errorHandler } from "./middlewares/error.middleware.js";
import { createLoginLimiter } from "./middlewares/rate-limit.middleware.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const swaggerUiDistPath = path.join(
  __dirname,
  "../node_modules/swagger-ui-dist",
);
const openApiPath = path.join(__dirname, "../docs/openapi.yaml");

/**
 * Arma la app de Express sin escuchar en ningún puerto.
 *
 * @param {object} [options]
 * @param {{ limit?: number, windowMs?: number }} [options.loginRateLimit]
 *   Pisa LOGIN_RATE_LIMIT_MAX / LOGIN_RATE_LIMIT_WINDOW_MS (por defecto 10
 *   intentos cada 15 minutos). Los tests lo usan para no dispararlo sin querer.
 */
export function createApp({ loginRateLimit } = {}) {
  // Se crea antes que nada: una configuración inválida falla al arrancar.
  const loginLimiter = createLoginLimiter(loginRateLimit);
  const app = express();

  app.disable("x-powered-by");

  // Cabeceras de seguridad (OWASP API8). La CSP es la de helmet salvo
  // upgrade-insecure-requests: con esa directiva, al abrir /docs por http
  // desde otro host (p. ej. una IP de la LAN) el navegador pide los assets y
  // "Try it out" por https y Swagger UI no carga. Todos nuestros recursos son
  // relativos al mismo origen, así que detrás de TLS la directiva no aporta;
  // en producción HTTPS lo exige Strict-Transport-Security.
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { upgradeInsecureRequests: null },
      },
    }),
  );

  const corsOrigins = (process.env.CORS_ORIGIN ?? "http://localhost:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.use(cors({ origin: corsOrigins }));

  // Solo POST /api/auth/login (OWASP API2/API4). Va antes de express.json()
  // para que un intento bloqueado ni siquiera parsee el body.
  app.post("/api/auth/login", loginLimiter);

  app.use(express.json({ limit: "100kb" }));

  app.get("/api/health", async (req, res) => {
    res.json({ status: "ok" });
  });

  app.use("/api", apiRouter);
  app.use("/api/auth", authRouter);

  // El index.html de swagger-ui-dist usa rutas relativas (./swagger-ui-bundle.js).
  // Sin la barra final, el navegador las resuelve contra "/" y dan 404.
  app.get("/docs", (req, res) => {
    if (!req.originalUrl.split("?")[0].endsWith("/")) {
      return res.redirect(301, "/docs/");
    }
    res.sendFile(path.join(swaggerUiDistPath, "index.html"));
  });

  app.get("/docs/swagger-initializer.js", (req, res) => {
    res.type("application/javascript").send(`
      window.onload = () => {
        window.ui = SwaggerUIBundle({
          url: "/openapi.yaml",
          // Sin el badge del validador online: evita pedir una imagen a
          // validator.swagger.io (la CSP solo permite img-src 'self' data:).
          validatorUrl: "none",
          dom_id: "#swagger-ui",
          deepLinking: true,
          presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
          plugins: [SwaggerUIBundle.plugins.DownloadUrl],
          layout: "StandaloneLayout",
        });
      };
    `);
  });

  app.use("/docs", express.static(swaggerUiDistPath));

  app.get("/openapi.yaml", (req, res) => {
    res.sendFile(openApiPath);
  });

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
