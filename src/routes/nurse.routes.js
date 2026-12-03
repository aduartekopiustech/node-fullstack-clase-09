import { Router } from "express";
import * as controller from "../controllers/nurse.controller.js";
import { validateBody } from "../middlewares/validate-body.middleware.js";
import { validateId } from "../middlewares/validate-id.middleware.js";
import { authenticate, authorize } from "../middlewares/auth.middleware.js";
import { ADMIN_ONLY, STAFF } from "../config/roles.js";
import { createNurseDto, updateNurseDto } from "../dtos/nurse.dto.js";

export const nurseRouter = Router();

// Todo el router exige token. authenticate/authorize van ANTES de validar
// id/body/query: un pedido sin permiso recibe 401/403, nunca 400/404.
nurseRouter.use(authenticate);

// /search va ANTES de /:id, o Express lo interpreta como un id.
nurseRouter.get("/search", authorize(...STAFF), controller.search);
nurseRouter.get("/", authorize(...STAFF), controller.list);
nurseRouter.get(
  "/:id",
  authorize(...STAFF),
  validateId("Nurse"),
  controller.getById,
);
nurseRouter.post(
  "/",
  authorize(...ADMIN_ONLY),
  validateBody(createNurseDto),
  controller.create,
);
nurseRouter.patch(
  "/:id",
  authorize(...ADMIN_ONLY),
  validateId("Nurse"),
  validateBody(updateNurseDto),
  controller.update,
);
nurseRouter.delete(
  "/:id",
  authorize(...ADMIN_ONLY),
  validateId("Nurse"),
  controller.remove,
);
