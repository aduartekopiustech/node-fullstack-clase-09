import { Router } from "express";
import * as controller from "../controllers/doctor.controller.js";
import { validateBody } from "../middlewares/validate-body.middleware.js";
import { validateId } from "../middlewares/validate-id.middleware.js";
import { authenticate, authorize } from "../middlewares/auth.middleware.js";
import { ADMIN_ONLY, STAFF } from "../config/roles.js";
import { createDoctorDto, updateDoctorDto } from "../dtos/doctor.dto.js";

export const doctorRouter = Router();

// Todo el router exige token. authenticate/authorize van ANTES de validar
// id/body/query: un pedido sin permiso recibe 401/403, nunca 400/404.
doctorRouter.use(authenticate);

// /search va ANTES de /:id, o Express lo interpreta como un id.
doctorRouter.get("/search", authorize(...STAFF), controller.search);
doctorRouter.get("/", authorize(...STAFF), controller.list);
doctorRouter.get(
  "/:id",
  authorize(...STAFF),
  validateId("Doctor"),
  controller.getById,
);
doctorRouter.post(
  "/",
  authorize(...ADMIN_ONLY),
  validateBody(createDoctorDto),
  controller.create,
);
doctorRouter.patch(
  "/:id",
  authorize(...ADMIN_ONLY),
  validateId("Doctor"),
  validateBody(updateDoctorDto),
  controller.update,
);
doctorRouter.delete(
  "/:id",
  authorize(...ADMIN_ONLY),
  validateId("Doctor"),
  controller.remove,
);
