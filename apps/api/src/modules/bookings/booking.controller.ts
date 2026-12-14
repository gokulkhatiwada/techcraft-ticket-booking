import type { RequestHandler } from "express";
import { IDEMPOTENCY_KEY_HEADER, IdempotencyKey, type CreateBookingRequest } from "@techcraft/shared";
import { AppError } from "../../lib/errors.js";
import * as service from "./booking.service.js";

export const createBookingController: RequestHandler = async (req, res) => {
    const userId = res.locals.userId as string;
    const key = IdempotencyKey.safeParse(req.header(IDEMPOTENCY_KEY_HEADER));
    if (!key.success) throw new AppError("VALIDATION", `${IDEMPOTENCY_KEY_HEADER} header must be a UUID`);

    const { booking, replayed } = await service.createBooking(userId, key.data, res.locals.body as CreateBookingRequest);
    res.status(replayed ? 200 : 201).set("Cache-Control", "no-store").json(booking);
};

export const getBookingController: RequestHandler = async (_req, res) => {
    const { id } = res.locals.params as { id: string };
    const booking = await service.getBooking(res.locals.userId as string, id);
    res.set("Cache-Control", "no-store").json(booking);
};

export const cancelBookingController: RequestHandler = async (_req, res) => {
    const { id } = res.locals.params as { id: string };
    const booking = await service.cancelBooking(res.locals.userId as string, id);
    res.set("Cache-Control", "no-store").json(booking);
};

export const myBookingsController: RequestHandler = async (_req, res) => {
    const bookings = await service.listMyBookings(res.locals.userId as string);
    res.set("Cache-Control", "no-store").json(bookings);
};
