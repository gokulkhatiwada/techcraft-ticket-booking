import type { RequestHandler } from "express";
import type { PaymentRequest } from "@techcraft/shared";
import * as service from "./payment.service.js";

export const payController: RequestHandler = async (_req, res) => {
    const { id } = res.locals.params as { id: string };
    const { outcome } = res.locals.body as PaymentRequest;
    const booking = await service.payForBooking(res.locals.userId as string, id, outcome);
    res.set("Cache-Control", "no-store").json(booking);
};
