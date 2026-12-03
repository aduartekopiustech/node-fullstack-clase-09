import { Router } from "express";
import * as controller from "../controllers/appointment.controller.js";
import { validateBody } from "../middlewares/validate-body.middleware.js";
import { validateId } from "../middlewares/validate-id.middleware.js";
import { validateQuery } from "../middlewares/validate-query.middleware.js";
import { authenticate, authorize } from "../middlewares/auth.middleware.js";
import { ADMIN_ONLY, ADMIN_RECEPTION, STAFF } from "../config/roles.js";
import {
  createAppointmentDto,
  searchAppointmentsQueryDto,
  updateAppointmentDto,
} from "../dtos/appointment.dto.js";

export const appointmentRouter = Router();

// Todo el router exige token. authenticate/authorize van ANTES de validar
// id/body/query: un pedido sin permiso recibe 401/403, nunca 400/404.
appointmentRouter.use(authenticate);

// /search va ANTES de /:id, o Express lo interpreta como un id.
appointmentRouter.get(
  "/search",
  authorize(...STAFF),
  validateQuery(searchAppointmentsQueryDto),
  controller.search,
);
appointmentRouter.get("/", authorize(...STAFF), controller.list);
appointmentRouter.get(
  "/:id",
  authorize(...STAFF),
  validateId("Appointment"),
  controller.getById,
);
appointmentRouter.post(
  "/",
  authorize(...ADMIN_RECEPTION),
  validateBody(createAppointmentDto),
  controller.create,
);
// Cancelar un turno es este mismo PATCH ({ status: "CANCELLED" }).
appointmentRouter.patch(
  "/:id",
  authorize(...ADMIN_RECEPTION),
  validateId("Appointment"),
  validateBody(updateAppointmentDto),
  controller.update,
);
appointmentRouter.delete(
  "/:id",
  authorize(...ADMIN_ONLY),
  validateId("Appointment"),
  controller.remove,
);
