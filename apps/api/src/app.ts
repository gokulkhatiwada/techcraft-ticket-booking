import express from "express";
import cors from "cors";
import {requestLogger} from "./middleware/requestLogger.js";
import {errorHandler, notFoundHandler} from "./middleware/errorHandler.js";
import {healthRouter} from "./modules/health/health.routes.js";
import {usersRouter} from "./modules/users/user.routes.js";
import {eventsRouter} from "./modules/events/event.routes.js";
import {bookingsRouter, meRouter} from "./modules/bookings/booking.routes.js";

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

    app.use(express.json({limit: "10kb"}));

    app.use("/api/health", healthRouter);
    app.use("/api/users", usersRouter);
    app.use("/api/events", eventsRouter);
    app.use("/api/bookings", bookingsRouter);
    app.use("/api/me", meRouter);

    app.use(notFoundHandler);
    app.use(errorHandler);

    return app;
}
