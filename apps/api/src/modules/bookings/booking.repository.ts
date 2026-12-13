import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { HOLD_MINUTES, type TierCode } from "@techcraft/shared";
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
 * concurrency: if another transaction is inserting the same (user_id, idempotency_key)
 * right now, postgres makes this insert wait on the unique index until that transaction
 * ends. if it committed, we hit the conflict and get no row (the caller replays it).
 * if it rolled back (e.g. SOLD_OUT), our insert goes through. So multiple parallel requests
 * with one key produce exactly one booking.
 *
 * now() is fixed for the whole transaction, so hold_expires_at here and held_until on
 * the claimed tickets are exactly equal.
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