// Duración de las sesiones con Refresh Token (issue #8). El Access Token dura
// 15 minutos; el refresh token vive días para no obligar a loguearse de nuevo.
export const REFRESH_TOKEN_TTL_DAYS_DEFAULT = 7;

const POSITIVE_INTEGER = /^[1-9]\d*$/;

const isPositiveInteger = (value) => Number.isSafeInteger(value) && value > 0;

/**
 * Días de vida de un refresh token recién emitido.
 *
 * REFRESH_TOKEN_TTL_DAYS es opcional: si no está (o está vacía) se usan 7
 * días. Si tiene un valor inválido el proceso falla rápido con un mensaje
 * claro, igual que LOGIN_RATE_LIMIT_* en vez de emitir sesiones con una
 * duración que nadie pidió.
 */
export const refreshTokenTtlDays = () => {
  const raw = process.env.REFRESH_TOKEN_TTL_DAYS;

  if (raw === undefined || raw === "") {
    return REFRESH_TOKEN_TTL_DAYS_DEFAULT;
  }

  const value = Number(raw);

  if (!POSITIVE_INTEGER.test(raw) || !isPositiveInteger(value)) {
    throw new Error("REFRESH_TOKEN_TTL_DAYS must be a positive integer");
  }

  return value;
};

// Los segundos son la unidad que devuelve la API (`refreshExpiresIn`), igual
// que `expiresIn` del Access Token.
export const refreshTokenTtlSeconds = () => refreshTokenTtlDays() * 24 * 60 * 60;
