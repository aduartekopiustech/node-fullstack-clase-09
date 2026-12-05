import { Router } from "express";
import * as controller from "../controllers/auth.controller.js";
import { validateBody } from "../middlewares/validate-body.middleware.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { loginDto } from "../dtos/user.dto.js";
import { refreshTokenDto } from "../dtos/refresh-token.dto.js";

export const authRouter = Router();

authRouter.post("/login", validateBody(loginDto), controller.login);

// Públicas: el cliente presenta el refresh token, no el Access Token. Se
// validan antes del controlador, así un body inválido es 400 y nunca 401.
authRouter.post("/refresh", validateBody(refreshTokenDto), controller.refresh);
authRouter.post("/logout", validateBody(refreshTokenDto), controller.logout);

// Cualquier rol autenticado puede ver su propio perfil: no lleva authorize.
authRouter.get("/me", authenticate, controller.me);
