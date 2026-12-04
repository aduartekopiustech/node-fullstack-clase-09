import { rateLimit } from "express-rate-limit";
import { loginRateLimitConfig } from "../config/rate-limit.js";
import { AppError } from "../errors/app-error.js";

/**
 * Limitador contra fuerza bruta en POST /api/auth/login. Cuenta todos los
 * intentos por IP (válidos, inválidos y con body incorrecto) y, superado el
 * límite, responde 429 con el formato de error estándar vía errorHandler.
 *
 * Cada llamada crea su propio contador en memoria: una app nueva (o un
 * reinicio del servidor) empieza de cero.
 */
export const createLoginLimiter = (options) => {
  const { limit, windowMs } = loginRateLimitConfig(options);

  return rateLimit({
    windowMs,
    limit,
    // Cabeceras estándar RateLimit-Policy / RateLimit (draft-7), sin las X-RateLimit-*.
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (req, res, next) => {
      next(
        new AppError("Too many login attempts, please try again later", {
          status: 429,
          code: "TOO_MANY_REQUESTS",
        }),
      );
    },
  });
};
