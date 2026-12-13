import { Router } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { getEventController, listEventsController } from "./event.controller.js";

const EventParams = z.object({ id: z.uuid() });

export const eventsRouter = Router();

eventsRouter.get("/", listEventsController);
eventsRouter.get("/:id", validate("params", EventParams), getEventController);