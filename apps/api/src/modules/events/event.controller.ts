import type { RequestHandler } from "express";
import * as service from "./event.service.js";

export const listEventsController: RequestHandler = async (_req, res) => {
    res.set("Cache-Control", "public, max-age=60");
    res.json(await service.listEvents());
};

export const getEventController: RequestHandler = async (_req, res) => {
    const { id } = res.locals.params as { id: string };
    const event = await service.getEvent(id);
    res.set("Cache-Control", "public, max-age=1, stale-while-revalidate=5");
    res.json(event);
};