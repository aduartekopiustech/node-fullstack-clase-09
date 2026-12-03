import jwt from "jsonwebtoken";
import { requiredJwtSecret } from "../config/env.js";

// Contrato del Access Token. Se exportan para que la verificación
// (jwt.verify en el middleware de autenticación) use exactamente los mismos
// valores con los que se firmó.
export const JWT_ALGORITHM = "HS256";
export const JWT_ISSUER = "hospital-api";
export const JWT_AUDIENCE = "hospital-clients";
// 15 minutos, en segundos: es el mismo valor que recibe el cliente en
// `expiresIn`, así que exp - iat siempre coincide con la respuesta.
export const ACCESS_TOKEN_EXPIRES_IN = 900;

/**
 * Firma un Access Token liviano: solo `sub` (id como string) y `role`.
 * El payload es Base64URL legible por cualquiera, por eso nunca lleva
 * contraseña, hash, email ni otros datos personales.
 */
export const issueAccessToken = (user) =>
  jwt.sign({ sub: String(user.id), role: user.role }, requiredJwtSecret(), {
    algorithm: JWT_ALGORITHM,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: ACCESS_TOKEN_EXPIRES_IN,
  });

/**
 * Verifica firma, vencimiento, emisor y audiencia y devuelve los claims.
 * `algorithms` queda fijado a HS256: así se rechazan `alg: none` y
 * cualquier otro algoritmo que un atacante escriba en el header.
 * Lanza un error de jsonwebtoken si el token no es válido.
 */
export const verifyAccessToken = (token) =>
  jwt.verify(token, requiredJwtSecret(), {
    algorithms: [JWT_ALGORITHM],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });
