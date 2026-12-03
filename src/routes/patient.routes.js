import { Router } from "express";
import * as controller from "../controllers/patient.controller.js";
import { validateBody } from "../middlewares/validate-body.middleware.js";
import { validateId } from "../middlewares/validate-id.middleware.js";
import { authenticate, authorize } from "../middlewares/auth.middleware.js";
import { ADMIN_ONLY, ADMIN_RECEPTION, STAFF } from "../config/roles.js";
import { createPatientDto, updatePatientDto } from "../dtos/patient.dto.js";

export const patientRouter = Router();

// Todo el router exige token. authenticate/authorize van ANTES de validar
// id/body/query: un pedido sin permiso recibe 401/403, nunca 400/404.
patientRouter.use(authenticate);

// /search va ANTES de /:id, o Express lo interpreta como un id.
patientRouter.get("/search", authorize(...STAFF), controller.search);
patientRouter.get("/", authorize(...STAFF), controller.list);
patientRouter.get(
  "/:id",
  authorize(...STAFF),
  validateId("Patient"),
  controller.getById,
);
patientRouter.post(
  "/",
  authorize(...ADMIN_RECEPTION),
  validateBody(createPatientDto),
  controller.create,
);
patientRouter.patch(
  "/:id",
  authorize(...ADMIN_RECEPTION),
  validateId("Patient"),
  validateBody(updatePatientDto),
  controller.update,
);
patientRouter.delete(
  "/:id",
  authorize(...ADMIN_ONLY),
  validateId("Patient"),
  controller.remove,
);
