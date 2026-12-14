import type {BookingResponse, FailureReason, PaymentOutcome} from "@techcraft/shared";
import {AppError, notFound} from "../../lib/errors.js";
import {withTransaction} from "../../db/transaction.js";
import * as bookingRepo from "../bookings/booking.repository.js";
import {expireIfDue, getBookingDetails, toResponse} from "../bookings/booking.service.js";
import * as payRepo from "./payment.repository.js";
import {paymentProvider, type ChargeResult} from "./payment.provider.js";

const REFUNDED_REASON: FailureReason = "HOLD_EXPIRED_AFTER_PAYMENT";


class HoldLost extends Error {
}

const holdExpired = (bookingId: string, refunded = false) =>
    new AppError(
        "HOLD_EXPIRED",
        refunded
            ? "Your hold expired while the payment was processing. The charge was refunded and the tickets released"
            : "Your hold expired, please start again",
        {bookingId, refunded},
    );

const paymentFailed = (bookingId: string) =>
    new AppError("PAYMENT_FAILED", "Payment declined, the tickets were released", {bookingId});

// a booking that already left PENDING answers the same way every time, so retries are safe
function settled(booking: BookingResponse): BookingResponse {
    switch (booking.status) {
        case "CONFIRMED":
            return booking;
        case "FAILED":
            if (booking.failureReason === REFUNDED_REASON) throw holdExpired(booking.id, true);
            throw paymentFailed(booking.id);
        case "EXPIRED":
            throw holdExpired(booking.id);
        default:
            throw new AppError("INVALID_STATE", `Booking is ${booking.status.toLowerCase()}`, {
                status: booking.status,
            });
    }
}

async function recordFailure(bookingId: string, amountCents: number, charge: ChargeResult) {
    await withTransaction(async (tx) => {
        // only the request that moves it out of PENDING writes the payment row
        if (!(await bookingRepo.transition(bookingId, "FAILED", tx, {hold: "any", reason: "PAYMENT_DECLINED"})))
            return;
        await bookingRepo.releaseTickets(bookingId, tx);
        await payRepo.insertPayment({bookingId, status: "FAILED", amountCents, providerRef: charge.providerRef}, tx);
    });
}

// money was taken but the hold is gone, expired, reclaimed or cancelled mid-payment
async function refundAfterExpiry(bookingId: string, amountCents: number, charge: ChargeResult) {
    await withTransaction(async (tx) => {
        // parallel losers queue, the first records the refund, the rest see it and stop
        await bookingRepo.lockBooking(bookingId, tx);
        if (await payRepo.hasPayment(bookingId, "REFUNDED", tx)) return;
        // may already be EXPIRED or CANCELLED, keep that status, the refund is still recorded
        await bookingRepo.transition(bookingId, "FAILED", tx, {hold: "any", reason: REFUNDED_REASON});
        await bookingRepo.releaseTickets(bookingId, tx);
        await payRepo.insertPayment({bookingId, status: "REFUNDED", amountCents, providerRef: charge.providerRef}, tx);
    });
}

/**
 * POST /api/bookings/:id/payment
 * runs outside any transaction, so a slow payment never holds a row lock.
 * confirmation is one short transaction guarded by status = 'PENDING' AND hold_expires_at > now().
 */
export async function payForBooking(userId: string, id: string, outcome: PaymentOutcome): Promise<BookingResponse> {
    const details = await getBookingDetails(id);
    if (details.userId !== userId) throw notFound("Booking");
    const booking = toResponse(details);

    if (booking.status !== "PENDING") return settled(booking);
    if (await expireIfDue(id)) throw holdExpired(id);

    const charge = await paymentProvider.charge({bookingId: id, amountCents: booking.totalCents, outcome});

    if (charge.status === "FAILED") {
        await recordFailure(id, booking.totalCents, charge);
        return settled(toResponse(await getBookingDetails(id)));
    }

    const expected = booking.items.reduce((sum, i) => sum + i.quantity, 0);
    const confirmed = await withTransaction(async (tx) => {
        if (!(await bookingRepo.transition(id, "CONFIRMED", tx, {hold: "live"}))) return false;
        // a ticket whose hold ran out may have been reclaimed by another buyer just before this
        if ((await bookingRepo.sellTickets(id, tx)) !== expected) throw new HoldLost();
        await payRepo.insertPayment(
            {bookingId: id, status: "SUCCEEDED", amountCents: booking.totalCents, providerRef: charge.providerRef},
            tx,
        );
        return true;
    }).catch((err) => {
        if (err instanceof HoldLost) return false;
        throw err;
    });

    const current = toResponse(await getBookingDetails(id));
    if (confirmed || current.status === "CONFIRMED") return current; // a parallel request may have won

    await refundAfterExpiry(id, booking.totalCents, charge);
    throw holdExpired(id, true);
}
