import { Router } from "express";
import * as controller from "../controllers/auth.controller.js";
import { validateBody } from "../middlewares/validate-body.middleware.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { loginDto } from "../dtos/user.dto.js";

export const authRouter = Router();

authRouter.post("/login", validateBody(loginDto), controller.login);

// Cualquier rol autenticado puede ver su propio perfil: no lleva authorize.
authRouter.get("/me", authenticate, controller.me);
