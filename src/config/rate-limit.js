// Límite de intentos de login (issue #7, OWASP API2/API4): por defecto 10
// intentos cada 15 minutos por IP, como propone el README §6.
export const LOGIN_RATE_LIMIT_DEFAULTS = Object.freeze({
  limit: 10,
  windowMs: 15 * 60 * 1000,
});

const POSITIVE_INTEGER = /^[1-9]\d*$/;

const isPositiveInteger = (value) => Number.isSafeInteger(value) && value > 0;

// Variable opcional: si no está (o está vacía) se usa el valor por defecto;
// si tiene un valor inválido el proceso falla rápido, igual que con las
// variables obligatorias de env.js, en vez de arrancar con un límite que
// nadie pidió.
const fromEnv = (name, fallback) => {
  const raw = process.env[name];

  if (raw === undefined || raw === "") {
    return fallback;
  }

  const value = Number(raw);

  if (!POSITIVE_INTEGER.test(raw) || !isPositiveInteger(value)) {
    throw new Error(`${name} must be a positive integer`);
  }

  return value;
};

const fromOption = (name, value, fallback) => {
  if (value === undefined) {
    return fallback;
  }

  if (!isPositiveInteger(value)) {
    throw new Error(`loginRateLimit.${name} must be a positive integer`);
  }

  return value;
};

/**
 * Configuración efectiva del limitador de login. Prioridad: opciones de
 * createApp({ loginRateLimit }) > LOGIN_RATE_LIMIT_MAX /
 * LOGIN_RATE_LIMIT_WINDOW_MS > valores por defecto.
 */
export const loginRateLimitConfig = ({ limit, windowMs } = {}) => ({
  limit: fromOption(
    "limit",
    limit,
    fromEnv("LOGIN_RATE_LIMIT_MAX", LOGIN_RATE_LIMIT_DEFAULTS.limit),
  ),
  windowMs: fromOption(
    "windowMs",
    windowMs,
    fromEnv("LOGIN_RATE_LIMIT_WINDOW_MS", LOGIN_RATE_LIMIT_DEFAULTS.windowMs),
  ),
});
