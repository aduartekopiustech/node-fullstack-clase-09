import bcrypt from "bcrypt";
import { RefreshToken, User, sequelize } from "../models/index.js";
import { AppError } from "../errors/app-error.js";
import { toUserResponse } from "../dtos/user.dto.js";
import { ACCESS_TOKEN_EXPIRES_IN, issueAccessToken } from "../utils/jwt.js";
import { refreshTokenTtlSeconds } from "../config/refresh-token.js";
import {
  generateRefreshToken,
  hashRefreshToken,
  refreshTokenExpiresAt,
} from "../utils/refresh-token.js";

// Un solo error para "no existe", "password incorrecta" y "usuario inactivo":
// si cambia el mensaje, el atacante descubre qué emails están registrados.
const invalidCredentials = () =>
  new AppError("Invalid credentials", {
    status: 401,
    code: "INVALID_CREDENTIALS",
  });

// Hash ficticio con el mismo costo (12) que los reales. Si el email no
// existe, igual se ejecuta un bcrypt.compare contra él para que la respuesta
// tarde lo mismo y el tiempo no delate qué emails están registrados.
// Es una constante (hash de un valor aleatorio descartado): calcularlo en el
// primer request agregaría un hash extra justo en ese intento.
const DUMMY_HASH =
  "$2b$12$ljRCjMb6yYO1XJhHHYmcau57HMh31w0lyS.c20.ds.pyO6iEh9vAS";

// Un solo error para "no existe", "vencido", "revocado" y "usuario inactivo":
// el cliente no puede distinguir por qué falló, así que un token robado no le
// dice al atacante si la sesión existía o a quién pertenecía.
const invalidRefreshToken = () =>
  new AppError("Invalid or expired refresh token", {
    status: 401,
    code: "INVALID_REFRESH_TOKEN",
  });

/**
 * Crea una sesión nueva y devuelve el token en claro. Solo el hash se persiste.
 * Recibe la transacción del refresh para que la rotación (revocar el usado +
 * insertar el nuevo) sea atómica.
 */
const issueRefreshToken = async (user, { transaction } = {}) => {
  const token = generateRefreshToken();

  await RefreshToken.create(
    {
      userId: user.id,
      tokenHash: hashRefreshToken(token),
      expiresAt: refreshTokenExpiresAt(),
    },
    { transaction },
  );

  return token;
};

// Mismo cuerpo en el login y en el refresh: el cliente reemplaza los dos tokens
// con la misma lógica. `refreshExpiresIn` va en segundos, como `expiresIn`.
const tokenPair = (user, refreshToken) => ({
  accessToken: issueAccessToken(user),
  tokenType: "Bearer",
  expiresIn: ACCESS_TOKEN_EXPIRES_IN,
  refreshToken,
  refreshExpiresIn: refreshTokenTtlSeconds(),
});

export const login = async (req, res) => {
  const { email, password } = req.dto;

  const user = await User.findOne({ where: { email } });

  const passwordMatches = await bcrypt.compare(
    password,
    user ? user.password : DUMMY_HASH,
  );

  // isActive se revisa después del compare: un usuario inactivo tarda lo
  // mismo y recibe el mismo 401 que una contraseña incorrecta.
  if (!user || !passwordMatches || !user.isActive) {
    throw invalidCredentials();
  }

  res.json({ data: tokenPair(user, await issueRefreshToken(user)) });
};

/**
 * POST /api/auth/refresh: rota el refresh token.
 *
 * La búsqueda y la rotación van en una transacción con `FOR UPDATE` sobre la
 * fila del token: si dos peticiones con el mismo token llegan a la vez, la
 * segunda espera el lock, ve el `revokedAt` que escribió la primera y entra
 * por la rama de reuso. Sin el lock las dos podrían leer "activo" y emitir dos
 * pares válidos a partir de una sola sesión.
 */
export const refresh = async (req, res) => {
  const tokenHash = hashRefreshToken(req.dto.refreshToken);

  const outcome = await sequelize.transaction(async (transaction) => {
    const stored = await RefreshToken.findOne({
      where: { tokenHash },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!stored) {
      return { status: "invalid" };
    }

    if (stored.revokedAt) {
      // Reuso de un token ya rotado o deslogueado: alguien tiene una copia.
      // Se revocan TODAS las sesiones activas del usuario y la transacción se
      // comitea igual, aunque la respuesta sea 401: si hiciéramos rollback la
      // revocación se perdería.
      await RefreshToken.update(
        { revokedAt: new Date() },
        { where: { userId: stored.userId, revokedAt: null }, transaction },
      );

      return { status: "invalid" };
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      return { status: "invalid" };
    }

    const user = await User.findByPk(stored.userId, { transaction });

    if (!user || !user.isActive) {
      return { status: "invalid" };
    }

    // Rotación: el token usado deja de servir en el mismo commit que crea el
    // nuevo, así que un refresh nunca deja dos tokens activos.
    await stored.update({ revokedAt: new Date() }, { transaction });

    return {
      status: "rotated",
      user,
      refreshToken: await issueRefreshToken(user, { transaction }),
    };
  });

  if (outcome.status !== "rotated") {
    throw invalidRefreshToken();
  }

  res.json({
    data: tokenPair(outcome.user, outcome.refreshToken),
  });
};

/**
 * POST /api/auth/logout: revoca la sesión del refresh token recibido.
 *
 * Idempotente y sin oráculo: un token inexistente, ya revocado o de otro
 * usuario recibe el mismo 204 sin cuerpo. No se distingue "no existía" de
 * "ya estaba cerrado", así que el endpoint no sirve para adivinar tokens.
 * Solo revoca el token enviado: las demás sesiones del usuario siguen vivas.
 */
export const logout = async (req, res) => {
  const tokenHash = hashRefreshToken(req.dto.refreshToken);

  await RefreshToken.update(
    { revokedAt: new Date() },
    { where: { tokenHash, revokedAt: null } },
  );

  res.status(204).end();
};

// Límite de la columna users.id (INTEGER de PostgreSQL). Un `sub` fuera de
// rango haría fallar la consulta con un 500 en lugar de un 401.
const MAX_USER_ID = 2147483647;

// Mismo cuerpo para "no existe", "inactivo" y "sub inválido": el token es
// auténtico pero ya no representa a un usuario habilitado (README §5).
const userNoLongerActive = () =>
  new AppError("Authenticated user no longer active", {
    status: 401,
    code: "UNAUTHENTICATED",
  });

/**
 * GET /api/auth/me: perfil vigente del usuario del token.
 * El JWT solo trae `sub` y `role`; nombre, email y rol se leen frescos de
 * la base, así un cambio de rol o una baja se reflejan sin reemitir el token.
 */
export const me = async (req, res) => {
  const userId = Number(req.auth.sub);

  if (!Number.isInteger(userId) || userId <= 0 || userId > MAX_USER_ID) {
    throw userNoLongerActive();
  }

  const user = await User.findByPk(userId);

  if (!user || !user.isActive) {
    throw userNoLongerActive();
  }

  res.json({ data: toUserResponse(user) });
};
