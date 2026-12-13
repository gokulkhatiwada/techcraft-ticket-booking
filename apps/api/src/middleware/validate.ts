import type { RequestHandler } from "express";
import { z } from "zod";
import { AppError } from "../lib/errors.js";

type Part = "body" | "params" | "query";

export const validate =
    (part: Part, schema: z.ZodType): RequestHandler =>
        (req, res, next) => {
            const result = schema.safeParse(req[part]);
            if (!result.success) {
                throw new AppError("VALIDATION", "Invalid request", {
                    fields: z.flattenError(result.error).fieldErrors,
                });
            }
            // req.query is getter, parsed values stored separately
            res.locals[part] = result.data;
            next();
        };