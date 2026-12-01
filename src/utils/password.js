import bcrypt from "bcrypt";

// Costo de bcrypt: cada +1 duplica el tiempo de cálculo del hash.
const SALT_ROUNDS = 12;

// La contraseña se guarda siempre como hash, nunca en texto plano.
export const hashPassword = (plainPassword) =>
  bcrypt.hash(plainPassword, SALT_ROUNDS);
