import { Router } from "express";
import { z } from "zod";
import { CreateBookingRequest } from "@techcraft/shared";
import { requireUser } from "../../middleware/userContext.js";
import { validate } from "../../middleware/validate.js";
import { createBookingController, getBookingController } from "./booking.controller.js";

const BookingParams = z.object({ id: z.uuid() });

export const bookingsRouter = Router();

bookingsRouter.use(requireUser); // every booking route needs X-User-Id

bookingsRouter.post("/", validate("body", CreateBookingRequest), createBookingController);
bookingsRouter.get("/:id", validate("params", BookingParams), getBookingController);