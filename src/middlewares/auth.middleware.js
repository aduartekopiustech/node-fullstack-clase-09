import { AppError } from "../errors/app-error.js";
import { verifyAccessToken } from "../utils/jwt.js";

const BEARER_SCHEME = "Bearer";

const unauthenticated = () =>
  new AppError("Authentication token is required", {
    status: 401,
    code: "UNAUTHENTICATED",
  });

const invalidToken = () =>
  new AppError("Invalid or expired token", {
    status: 401,
    code: "INVALID_TOKEN",
  });

/**
 * Exige `Authorization: Bearer <token>` y deja los claims verificados en
 * `req.auth` (`sub`, `role`, `iss`, `aud`, `iat`, `exp`).
 *
 * - Sin header, con otro esquema (`Basic`, `bearer`...) o sin token: 401
 *   UNAUTHENTICATED (el cliente no presentó identidad).
 * - Token presente pero inválido (firma, secreto, vencido, iss/aud,
 *   `alg: none`, mal formado): 401 INVALID_TOKEN.
 *
 * Es síncrono: en Express 5 un `throw` dentro del middleware llega igual al
 * error.middleware.js, que arma la respuesta { error: { code, message } }.
 */
export const authenticate = (req, res, next) => {
  const [scheme, token, ...extra] = (req.get("authorization") ?? "").split(" ");

  if (scheme !== BEARER_SCHEME || !token) {
    throw unauthenticated();
  }

  // "Bearer <token> algo-más" no es un token válido.
  if (extra.length > 0) {
    throw invalidToken();
  }

  try {
    req.auth = verifyAccessToken(token);
  } catch {
    // No se distingue el motivo (vencido, firma, etc.) para no darle pistas
    // a quien está probando tokens.
    throw invalidToken();
  }

  next();
};

/**
 * Deja pasar solo si el rol del token (`req.auth.role`) está en la lista.
 * Va siempre después de authenticate; si no hay identidad, responde 403
 * igual (nunca concede acceso por defecto).
 */
export const authorize =
  (...allowedRoles) =>
  (req, res, next) => {
    if (!allowedRoles.includes(req.auth?.role)) {
      throw new AppError("Insufficient permissions", {
        status: 403,
        code: "FORBIDDEN",
      });
    }

    next();
  };
