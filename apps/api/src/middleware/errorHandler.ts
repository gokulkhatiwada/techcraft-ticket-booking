import type { ErrorRequestHandler, RequestHandler } from "express";
import type { ApiError } from "@techcraft/shared";
import { AppError } from "../lib/errors.js";

export const notFoundHandler: RequestHandler = (req) => {
    throw new AppError("NOT_FOUND", `Route ${req.method} ${req.path} not found`);
};

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
    if (res.headersSent) return next(err);

    if (err instanceof AppError) {
        const body: ApiError = { error: { code: err.code, message: err.message, details: err.details } };
        return res.status(err.status).json(body);
    }
    // json structure error
    if (err?.type === "entity.parse.failed") {
        const body: ApiError = { error: { code: "VALIDATION", message: "Malformed JSON body" } };
        return res.status(422).json(body);
    }


    //error handling for payload size and other scenarios left out

    const pgCode = err?.code ?? err?.cause?.code;
    if (pgCode === "23503") {
        const body: ApiError = { error: { code: "NOT_FOUND", message: "Referenced record not found" } };
        return res.status(404).json(body);
    }

    req.log.error({ err }, "unhandled error");
    const body: ApiError = { error: { code: "INTERNAL", message: "Something went wrong" } };
    res.status(500).json(body);
};