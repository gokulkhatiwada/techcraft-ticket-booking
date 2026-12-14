import type { AddressInfo } from "net";
import type { Server } from "http";
import { randomUUID } from "crypto";
import request from "supertest";
import { sql } from "drizzle-orm";
import type { BookingItemInput } from "@techcraft/shared";
import { createApp } from "../src/app.js";
import { db } from "../src/db/client.js";
import { EVENT_ID, USERS, seedDatabase, type SeedQuantities } from "../src/db/seedData.js";

export { EVENT_ID, USERS };
export const USER_IDS = USERS.map((u) => u.id);

export function startServer() {
    const server: Server = createApp().listen(0);
    const { port } = server.address() as AddressInfo;
    return { server, api: request(`http://127.0.0.1:${port}`) };
}

export async function resetAndSeed(qty: SeedQuantities) {
    await db.execute(sql`
        TRUNCATE payments, booking_items, tickets, bookings, ticket_tiers, events, users
        RESTART IDENTITY CASCADE`);
    await seedDatabase(db, qty);
}

export function book(
    api: ReturnType<typeof request>,
    userId: string,
    items: BookingItemInput[],
    key: string = randomUUID(),
) {
    return api
        .post("/api/bookings")
        .set("X-User-Id", userId)
        .set("Idempotency-Key", key)
        .send({ eventId: EVENT_ID, items });
}

export async function ticketStats() {
    const { rows } = await db.execute<{ tier: string; held: number; owners: number }>(sql`
        SELECT tt.code AS tier,
               count(*) FILTER (WHERE t.status = 'HELD')::int AS held,
               count(DISTINCT t.booking_id)::int AS owners
        FROM tickets t JOIN ticket_tiers tt ON tt.id = t.tier_id
        GROUP BY tt.code`);
    return Object.fromEntries(rows.map((r) => [r.tier, r]));
}

export async function countBookings() {
    const { rows } = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM bookings`);
    return rows[0].n;
}

export const countBy = (xs: (string | number)[]) =>
    xs.reduce<Record<string, number>>((acc, x) => {
        acc[x] = (acc[x] ?? 0) + 1;
        return acc;
    }, {});

type Api = ReturnType<typeof request>;

export const pay = (api: Api, userId: string, bookingId: string, outcome: "success" | "fail" | "random") =>
    api.post(`/api/bookings/${bookingId}/payment`).set("X-User-Id", userId).send({ outcome });

export const cancel = (api: Api, userId: string, bookingId: string) =>
    api.delete(`/api/bookings/${bookingId}`).set("X-User-Id", userId);

// move the clock past the hold without waiting 5 minutes
export async function expireHold(bookingId: string) {
    await db.execute(sql`
        UPDATE bookings SET hold_expires_at = now() - interval '1 second' WHERE id = ${bookingId}`);
    await db.execute(sql`
        UPDATE tickets SET held_until = now() - interval '1 second'
        WHERE booking_id = ${bookingId} AND status = 'HELD'`);
}

export async function paymentsFor(bookingId: string) {
    const { rows } = await db.execute<{ status: string; amount_cents: number }>(sql`
        SELECT status, amount_cents FROM payments WHERE booking_id = ${bookingId} ORDER BY created_at`);
    return rows;
}

export async function ticketsOf(bookingId: string) {
    const { rows } = await db.execute<{ status: string; held_until: Date | null }>(sql`
        SELECT status, held_until FROM tickets WHERE booking_id = ${bookingId} ORDER BY id`);
    return rows;
}

export async function availableCount(tier: string) {
    const { rows } = await db.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM tickets t JOIN ticket_tiers tt ON tt.id = t.tier_id
        WHERE tt.code = ${tier} AND t.status = 'AVAILABLE'`);
    return rows[0].n;
}
