import crypto from "node:crypto";
import { refreshTokenTtlSeconds } from "../config/refresh-token.js";

// 48 bytes aleatorios (384 bits) en Base64URL: 64 caracteres sin puntos, así
// que nadie lo confunde con un JWT ni intenta leerle claims.
export const REFRESH_TOKEN_BYTES = 48;

/**
 * Token opaco: no lleva información, solo entropía. Quien lo tenga puede
 * renovar la sesión, por eso nunca se guarda ni se loguea en claro.
 */
export const generateRefreshToken = () =>
  crypto.randomBytes(REFRESH_TOKEN_BYTES).toString("base64url");

/**
 * SHA-256 en hexadecimal de lo que se persiste en refresh_tokens.token_hash.
 * Es un hash rápido a propósito (no bcrypt): el token ya tiene 384 bits de
 * entropía, no se puede adivinar ni con un diccionario, y la búsqueda ocurre
 * en cada refresh, así que tiene que ser barato.
 */
export const hashRefreshToken = (token) =>
  crypto.createHash("sha256").update(token).digest("hex");

/**
 * Instante de vencimiento de un token emitido ahora (TIMESTAMPTZ).
 */
export const refreshTokenExpiresAt = () =>
  new Date(Date.now() + refreshTokenTtlSeconds() * 1000);
