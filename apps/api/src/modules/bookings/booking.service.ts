import {
    TIER_LABELS, TIER_ORDER,
    type BookingResponse, type CreateBookingRequest, type TierCode,
} from "@techcraft/shared";
import {AppError, notFound} from "../../lib/errors.js";
import {withTransaction} from "../../db/transaction.js";
import * as repo from "./booking.repository.js";
import * as eventRepo from "../events/event.repository.js";

// everything inside the transaction to force a rollback when a tier runs short
class InsufficientTickets extends Error {
    constructor(readonly tier: TierCode) {
        super(`Not enough ${tier} tickets`);
    }
}


async function claimAll(bookingId: string, tierId: string, qty: number, tx: Parameters<typeof repo.claimTickets>[3]) {
    let claimed = 0;
    for (let attempt = 0; attempt < 3 && claimed < qty; attempt++) {
        const rows = await repo.claimTickets(bookingId, tierId, qty - claimed, tx);
        if (rows.length === 0) break;
        claimed += rows.length;
    }
    return claimed;
}

export async function getBookingDetails(id: string): Promise<BookingResponse & { userId: string }> {
    const booking = await repo.findBookingById(id);
    if (!booking) throw notFound("Booking");
    const [items, tickets] = await Promise.all([repo.findBookingItems(id), repo.findBookingTickets(id)]);
    items.sort((a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier));
    return {
        ...booking,
        holdExpiresAt: booking.holdExpiresAt.toISOString(),
        createdAt: booking.createdAt.toISOString(),
        items,
        tickets,
    };
}

export const toResponse = ({userId: _u, ...rest}: BookingResponse & { userId: string }): BookingResponse => rest;

// same key must mean the same request, refuse different body
function assertSameRequest(existing: BookingResponse, input: CreateBookingRequest) {
    const canon = (items: { tier: string; quantity: number }[]) =>
        items.map((i) => `${i.tier}:${i.quantity}`).sort().join(",");
    if (existing.eventId !== input.eventId || canon(existing.items) !== canon(input.items)) {
        throw new AppError("IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was already used for a different booking");
    }
}

async function replay(bookingId: string, input: CreateBookingRequest) {
    const existing = toResponse(await getBookingDetails(bookingId));
    assertSameRequest(existing, input);
    return {booking: existing, replayed: true};
}

export async function getBooking(userId: string, id: string): Promise<BookingResponse> {
    const booking = await getBookingDetails(id);
    if (booking.userId !== userId) throw notFound("Booking");
    return toResponse(booking);
}

export async function createBooking(
    userId: string,
    idempotencyKey: string,
    input: CreateBookingRequest,
): Promise<{ booking: BookingResponse; replayed: boolean }> {
    // a retry of a request that already succeeded
    const existingId = await repo.findBookingIdByKey(userId, idempotencyKey);
    if (existingId) return replay(existingId, input);

    // prices and tier ids, read outside the transaction
    const codes = input.items.map((i) => i.tier);
    const tiers = await repo.findTiersByCodes(input.eventId, codes);
    if (tiers.length !== codes.length) {
        if (!(await eventRepo.findEventById(input.eventId))) throw notFound("Event");
        throw new AppError("VALIDATION", "One or more tiers are not sold for this event");
    }
    const tierByCode = new Map(tiers.map((t) => [t.code, t]));

    // order VIP => FRONT_ROW => GA, every transaction claims tiers in the same order
    const lines = TIER_ORDER.flatMap((code) => {
        const req = input.items.find((i) => i.tier === code);
        const tier = tierByCode.get(code);
        return req && tier ? [{code, tierId: tier.id, quantity: req.quantity, unitPriceCents: tier.priceCents}] : [];
    });
    const totalCents = lines.reduce((sum, l) => sum + l.quantity * l.unitPriceCents, 0);

    try {
        // transaction: booking + items + every tier's claim, all or nothing
        const bookingId = await withTransaction(async (tx) => {
            const id = await repo.insertBookingIfNew({userId, eventId: input.eventId, idempotencyKey, totalCents}, tx);
            if (!id) return null; // a concurrent request with the same key committed first

            await repo.insertBookingItems(
                lines.map((l) => ({
                    bookingId: id,
                    tierId: l.tierId,
                    quantity: l.quantity,
                    unitPriceCents: l.unitPriceCents
                })),
                tx,
            );

            for (const line of lines) {
                const claimed = await claimAll(id, line.tierId, line.quantity, tx);
                // no partial hold, no booking row left behind
                if (claimed < line.quantity) throw new InsufficientTickets(line.code);
            }
            return id;
        });

        if (bookingId === null) {
            const winnerId = await repo.findBookingIdByKey(userId, idempotencyKey);
            if (!winnerId) throw new AppError("INTERNAL", "Idempotent booking disappeared");
            return replay(winnerId, input);
        }

        return {booking: toResponse(await getBookingDetails(bookingId)), replayed: false};
    } catch (err) {
        if (!(err instanceof InsufficientTickets)) throw err;

        // fresh counts so the ui can clamp quantities and keep the rest of the selection
        const availability = await eventRepo.findTierAvailability(input.eventId);
        const available = Object.fromEntries(availability.map((t) => [t.code, t.availableQty])) as Record<TierCode, number>;
        const left = available[err.tier] ?? 0;
        throw new AppError(
            "SOLD_OUT",
            left === 0 ? `${TIER_LABELS[err.tier]} is sold out` : `Only ${left} ${TIER_LABELS[err.tier]} tickets left`,
            {tier: err.tier, available},
        );
    }
}

/**
 * expire a PENDING booking whose hold has run out and free its tickets
 */
export async function expireIfDue(id: string): Promise<boolean> {
    return withTransaction(async (tx) => {
        if (!(await repo.transition(id, "EXPIRED", tx, {hold: "expired"}))) return false;
        await repo.releaseTickets(id, tx);
        return true;
    });
}

// DELETE /api/bookings/:id, release a hold early
export async function cancelBooking(userId: string, id: string): Promise<BookingResponse> {
    const booking = await getBookingDetails(id);
    if (booking.userId !== userId) throw notFound("Booking");

    const cancelled = await withTransaction(async (tx) => {
        if (!(await repo.transition(id, "CANCELLED", tx, {hold: "any"}))) return false;
        await repo.releaseTickets(id, tx);
        return true;
    });

    const current = toResponse(await getBookingDetails(id));
    if (cancelled || current.status === "CANCELLED") return current;
    throw new AppError("INVALID_STATE", `Booking is already ${current.status.toLowerCase()}`, {
        status: current.status,
    });
}

export async function listMyBookings(userId: string): Promise<BookingResponse[]> {
    const rows = await repo.findBookingsByUser(userId);
    if (rows.length === 0) return [];
    const ids = rows.map((b) => b.id);
    const [items, tickets] = await Promise.all([repo.findItemsForBookings(ids), repo.findTicketsForBookings(ids)]);

    return rows.map((b) => ({
        ...b,
        holdExpiresAt: b.holdExpiresAt.toISOString(),
        createdAt: b.createdAt.toISOString(),
        items: items
            .filter((i) => i.bookingId === b.id)
            .sort((x, y) => TIER_ORDER.indexOf(x.tier) - TIER_ORDER.indexOf(y.tier))
            .map(({bookingId: _b, ...i}) => i),
        tickets: tickets.filter((t) => t.bookingId === b.id).map(({bookingId: _b, ...t}) => t),
    }));
}
