import type { RequestHandler } from "express";
import { z } from "zod";
import { USER_ID_HEADER } from "@techcraft/shared";
import { AppError } from "../lib/errors.js";


export const requireUser: RequestHandler = (req, res, next) => {
    const parsed = z.uuid().safeParse(req.header(USER_ID_HEADER));
    if (!parsed.success) throw new AppError("VALIDATION", `${USER_ID_HEADER} header must be a user id`);
    res.locals.userId = parsed.data;
    next();
};