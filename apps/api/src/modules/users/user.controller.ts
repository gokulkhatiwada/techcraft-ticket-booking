import type { RequestHandler } from "express";
import * as service from "./user.service.js";

export const listUsersController: RequestHandler = async (_req, res) => {
    const users = await service.listUsers();
    res.set("Cache-Control", "private, max-age=60");
    res.json(users);
};