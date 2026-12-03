import { Router } from "express";
import * as controller from "../controllers/specialty.controller.js";
import { validateId } from "../middlewares/validate-id.middleware.js";
import { authenticate, authorize } from "../middlewares/auth.middleware.js";
import { STAFF } from "../config/roles.js";

export const specialtyRouter = Router();

// Todo el router exige token. authenticate/authorize van ANTES de validar
// id/body/query: un pedido sin permiso recibe 401/403, nunca 400/404.
specialtyRouter.use(authenticate);

specialtyRouter.get("/", authorize(...STAFF), controller.list);
specialtyRouter.get(
  "/:id",
  authorize(...STAFF),
  validateId("Specialty"),
  controller.getById,
);
