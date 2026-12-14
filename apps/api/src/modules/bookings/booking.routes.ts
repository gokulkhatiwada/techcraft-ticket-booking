import { Router } from "express";
import { z } from "zod";
import { CreateBookingRequest, PaymentRequest } from "@techcraft/shared";
import { requireUser } from "../../middleware/userContext.js";
import { validate } from "../../middleware/validate.js";
import {
    cancelBookingController,
    createBookingController,
    getBookingController,
    myBookingsController,
} from "./booking.controller.js";
import { payController } from "../payments/payment.controller.js";

const BookingParams = z.object({ id: z.uuid() });

export const bookingsRouter = Router();

bookingsRouter.use(requireUser); // every booking route needs X-User-Id

bookingsRouter.post("/", validate("body", CreateBookingRequest), createBookingController);
bookingsRouter.get("/:id", validate("params", BookingParams), getBookingController);
bookingsRouter.delete("/:id", validate("params", BookingParams), cancelBookingController);
bookingsRouter.post(
    "/:id/payment",
    validate("params", BookingParams),
    validate("body", PaymentRequest),
    payController,
);

// mounted at /api/me
export const meRouter = Router();

meRouter.use(requireUser);
meRouter.get("/bookings", myBookingsController);
