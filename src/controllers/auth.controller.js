import bcrypt from "bcrypt";
import { User } from "../models/index.js";
import { AppError } from "../errors/app-error.js";
import { ACCESS_TOKEN_EXPIRES_IN, issueAccessToken } from "../utils/jwt.js";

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

  res.json({
    data: {
      accessToken: issueAccessToken(user),
      tokenType: "Bearer",
      expiresIn: ACCESS_TOKEN_EXPIRES_IN,
    },
  });
};
