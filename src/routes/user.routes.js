import { Router } from "express";
import * as controller from "../controllers/user.controller.js";
import { validateBody } from "../middlewares/validate-body.middleware.js";
import { validateId } from "../middlewares/validate-id.middleware.js";
import { authenticate, authorize } from "../middlewares/auth.middleware.js";
import { ADMIN_ONLY } from "../config/roles.js";
import {
  assignRoleDto,
  createUserDto,
  updateUserDto,
} from "../dtos/user.dto.js";

export const userRouter = Router();

// Gestionar usuarios es solo de ADMIN: TODAS las rutas comparten el mismo
// permiso, por eso authorize va una sola vez a nivel de router. Así POST /
// ya no está abierto a cualquiera (cerraba la vía para crearse un ADMIN).
// El rol sale del JWT verificado, nunca de un header que manda el cliente.
// authenticate/authorize van ANTES de validar id/body: 401/403, nunca 400/404.
userRouter.use(authenticate, authorize(...ADMIN_ONLY));

// /search va ANTES de /:id, o Express lo interpreta como un id
userRouter.get("/search", controller.search);
userRouter.get("/", controller.list);
userRouter.get("/:id", validateId("User"), controller.getById);
userRouter.post("/", validateBody(createUserDto), controller.create);
userRouter.patch(
  "/:id",
  validateId("User"),
  validateBody(updateUserDto),
  controller.update,
);
// Cambiar un rol no es un PATCH de datos comunes: tiene su propia ruta.
userRouter.patch(
  "/:id/role",
  validateId("User"),
  validateBody(assignRoleDto),
  controller.assignRole,
);
userRouter.delete("/:id", validateId("User"), controller.remove);
