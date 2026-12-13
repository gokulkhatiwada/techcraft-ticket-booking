import { Router } from "express";
import { listUsersController } from "./user.controller.js";

export const usersRouter = Router();

usersRouter.get("/", listUsersController);

