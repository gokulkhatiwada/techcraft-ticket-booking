import { and, asc, desc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { HOLD_MINUTES, type BookingStatus, type FailureReason, type TierCode } from "@techcraft/shared";
import { db } from "../../db/client.js";
import type { Executor, Tx } from "../../db/transaction.js";
import { bookingItems, bookings, ticketTiers, tickets } from "../../db/schema.js";

export const findTiersByCodes = (eventId: string, codes: TierCode[], ex: Executor = db) =>
    ex
        .select({ id: ticketTiers.id, code: ticketTiers.code, priceCents: ticketTiers.priceCents })
        .from(ticketTiers)
        .where(and(eq(ticketTiers.eventId, eventId), inArray(ticketTiers.code, codes)));

export const findBookingIdByKey = async (userId: string, key: string, ex: Executor = db) => {
    const [row] = await ex
        .select({ id: bookings.id })
        .from(bookings)
        .where(and(eq(bookings.userId, userId), eq(bookings.idempotencyKey, key)))
        .limit(1);
    return row?.id;
};

/**
 *
 * concurrency: postgres makes this insert wait on the unique index until that transaction
 * ends. if it committed, we hit the conflict and get no row.
 * if it rolled back (e.g. SOLD_OUT), our insert goes through
 */
export const insertBookingIfNew = async (
    values: { userId: string; eventId: string; idempotencyKey: string; totalCents: number },
    tx: Tx,
) => {
    const [row] = await tx
        .insert(bookings)
        .values({
            ...values,
            status: "PENDING",
            holdExpiresAt: sql`now() + make_interval(mins => ${HOLD_MINUTES}::int)`,
        })
        .onConflictDoNothing({ target: [bookings.userId, bookings.idempotencyKey] })
        .returning({ id: bookings.id });
    return row?.id; // undefined means key already taken by a committed booking
};

export const insertBookingItems = (
    rows: { bookingId: string; tierId: string; quantity: number; unitPriceCents: number }[],
    tx: Tx,
) => tx.insert(bookingItems).values(rows);

/**
 *  double-booking guard.
 *
 * update: row-locks each picked ticket until commit/rollback, no other transaction
 * can update it meanwhile.
 * skip locked: rows another transaction has already locked are passed over instead of
 * waiting, so concurrent buyers take different tickets and never queue on the same ones.
 * update only touches rows from this statement's own locked set, so it can never
 * overwrite a ticket another booking owns.
 * held rows whose hold expired are treated as free (lazy reclaim), so stock is never
 * stuck waiting for the sweeper.
 * status <> 'SOLD' matches the tickets_claimable partial index.
 * ticket_state_valid (check) is the backstop: a hold ticket without an owner can't be written.
 */
export const claimTickets = async (bookingId: string, tierId: string, qty: number, tx: Tx) => {
    const result = await tx.execute<{ id: string; label: string }>(sql`
        WITH picked AS (
            SELECT id
            FROM tickets
            WHERE tier_id = ${tierId}
              AND status <> 'SOLD'
              AND (status = 'AVAILABLE' OR (status = 'HELD' AND held_until < now()))
            ORDER BY id
            LIMIT ${qty}
            FOR UPDATE SKIP LOCKED
        )
        UPDATE tickets t
        SET status = 'HELD',
            booking_id = ${bookingId},
            held_until = now() + make_interval(mins => ${HOLD_MINUTES}::int),
            updated_at = now()
        FROM picked
        WHERE t.id = picked.id
        RETURNING t.id, t.label
    `);
    // bigint comes back from pg as a string
    return result.rows.map((r) => ({ id: Number(r.id), label: r.label }));
};


export const findBookingById = async (id: string, ex: Executor = db) => {
    const [row] = await ex
        .select({
            id: bookings.id,
            userId: bookings.userId,
            eventId: bookings.eventId,
            status: bookings.status,
            totalCents: bookings.totalCents,
            holdExpiresAt: bookings.holdExpiresAt,
            failureReason: bookings.failureReason,
            createdAt: bookings.createdAt,
        })
        .from(bookings)
        .where(eq(bookings.id, id))
        .limit(1);
    return row;
};

export const findBookingItems = (bookingId: string, ex: Executor = db) =>
    ex
        .select({ tier: ticketTiers.code, quantity: bookingItems.quantity, unitPriceCents: bookingItems.unitPriceCents })
        .from(bookingItems)
        .innerJoin(ticketTiers, eq(ticketTiers.id, bookingItems.tierId))
        .where(eq(bookingItems.bookingId, bookingId));

export const findBookingTickets = (bookingId: string, ex: Executor = db) =>
    ex
        .select({ id: tickets.id, label: tickets.label })
        .from(tickets)
        .where(eq(tickets.bookingId, bookingId))
        .orderBy(asc(tickets.id));

export const findBookingsByUser = (userId: string, limit = 50, ex: Executor = db) =>
    ex
        .select({
            id: bookings.id,
            eventId: bookings.eventId,
            status: bookings.status,
            totalCents: bookings.totalCents,
            holdExpiresAt: bookings.holdExpiresAt,
            failureReason: bookings.failureReason,
            createdAt: bookings.createdAt,
        })
        .from(bookings)
        .where(eq(bookings.userId, userId))
        .orderBy(desc(bookings.createdAt), desc(bookings.id))
        .limit(limit);

export const findItemsForBookings = (ids: string[], ex: Executor = db) =>
    ex
        .select({
            bookingId: bookingItems.bookingId,
            tier: ticketTiers.code,
            quantity: bookingItems.quantity,
            unitPriceCents: bookingItems.unitPriceCents,
        })
        .from(bookingItems)
        .innerJoin(ticketTiers, eq(ticketTiers.id, bookingItems.tierId))
        .where(inArray(bookingItems.bookingId, ids));

export const findTicketsForBookings = (ids: string[], ex: Executor = db) =>
    ex
        .select({ bookingId: tickets.bookingId, id: tickets.id, label: tickets.label })
        .from(tickets)
        .where(inArray(tickets.bookingId, ids))
        .orderBy(asc(tickets.id));

/**
 * hold: "live"    only while hold_expires_at > now() (confirm)
 *       "expired" only once the hold has run out (expiry), db clock
 *       "any"     regardless of the hold (fail, cancel)
 */
export const transition = async (
    id: string,
    to: Exclude<BookingStatus, "PENDING">,
    tx: Tx,
    opts: { hold: "live" | "expired" | "any"; reason?: FailureReason },
) => {
    const holdCond =
        opts.hold === "live"
            ? gt(bookings.holdExpiresAt, sql`now()`)
            : opts.hold === "expired"
              ? lte(bookings.holdExpiresAt, sql`now()`)
              : undefined;
    const rows = await tx
        .update(bookings)
        .set({ status: to, failureReason: opts.reason ?? null, updatedAt: sql`now()` })
        .where(and(eq(bookings.id, id), eq(bookings.status, "PENDING"), holdCond))
        .returning({ id: bookings.id });
    return rows.length === 1;
};


export const releaseTickets = async (bookingId: string, tx: Tx) => {
    const rows = await tx
        .update(tickets)
        .set({ status: "AVAILABLE", bookingId: null, heldUntil: null, updatedAt: sql`now()` })
        .where(and(eq(tickets.bookingId, bookingId), eq(tickets.status, "HELD")))
        .returning({ id: tickets.id });
    return rows.length;
};

// returns how many tickets were sold, the caller compares it with the booked quantity
export const sellTickets = async (bookingId: string, tx: Tx) => {
    const rows = await tx
        .update(tickets)
        .set({ status: "SOLD", heldUntil: null, updatedAt: sql`now()` })
        .where(and(eq(tickets.bookingId, bookingId), eq(tickets.status, "HELD")))
        .returning({ id: tickets.id });
    return rows.length;
};

// row lock on the booking, serialises writers that can't use a status guard
export const lockBooking = (id: string, tx: Tx) =>
    tx.select({ id: bookings.id }).from(bookings).where(eq(bookings.id, id)).for("update");
