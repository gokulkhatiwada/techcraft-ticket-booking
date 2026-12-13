import express from "express";
import cors from "cors";
import { requestLogger } from "./middleware/requestLogger.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { healthRouter } from "./modules/health/health.routes.js";

export function createApp() {
    const app = express();

    app.disable("x-powered-by");

    // tag every request  with a request id
    app.use(requestLogger);

    app.use(
        cors({
            origin: process.env.WEB_ORIGIN,
            exposedHeaders: ["X-Request-Id"],
        }),
    );

    app.use(express.json({ limit: "10kb" }));

    app.use("/api/health", healthRouter);

    app.use(notFoundHandler);
    app.use(errorHandler);

    return app;
}
