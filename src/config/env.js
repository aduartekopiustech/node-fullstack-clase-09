// Lectura de variables de entorno obligatorias: si falta alguna, el proceso
// falla rápido con un mensaje claro en vez de arrancar a medias.
export const required = (name) => {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
};

// HS256 firma con HMAC-SHA256: un secreto de menos de 32 bytes (256 bits)
// se puede adivinar por fuerza bruta a partir de un token capturado.
export const JWT_SECRET_MIN_LENGTH = 32;

export const requiredJwtSecret = () => {
  const secret = required("JWT_SECRET");

  if (secret.length < JWT_SECRET_MIN_LENGTH) {
    throw new Error(
      `JWT_SECRET must be at least ${JWT_SECRET_MIN_LENGTH} characters long`,
    );
  }

  return secret;
};
