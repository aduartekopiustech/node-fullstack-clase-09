import { Router } from "express";
import * as controller from "../controllers/user.controller.js";
import { validateBody } from "../middlewares/validate-body.middleware.js";
import { validateId } from "../middlewares/validate-id.middleware.js";
import { authenticate, authorize } from "../middlewares/auth.middleware.js";
import {
  assignRoleDto,
  createUserDto,
  updateUserDto,
} from "../dtos/user.dto.js";

export const userRouter = Router();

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
// Cambiar un rol no es un PATCH de datos comunes: tiene su ruta y su guard.
// El rol sale del JWT verificado, nunca de un header que manda el cliente.
userRouter.patch(
  "/:id/role",
  authenticate,
  authorize("ADMIN"),
  validateId("User"),
  validateBody(assignRoleDto),
  controller.assignRole,
);
userRouter.delete("/:id", validateId("User"), controller.remove);
