import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { book, countBookings, countBy, resetAndSeed, startServer, ticketStats, USER_IDS } from "./helpers.js";

const { server, api } = startServer();
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("POST /api/bookings under concurrency", () => {
    it("100 parallel buyers for the last 10 VIP tickets: exactly 10 win, no ticket has two owners", async () => {
        await resetAndSeed({ VIP: 10, FRONT_ROW: 10, GA: 10 });

        const results = await Promise.all(
            Array.from({ length: 100 }, (_, i) => book(api, USER_IDS[i % USER_IDS.length], [{ tier: "VIP", quantity: 1 }])),
        );

        expect(countBy(results.map((r) => r.status))).toEqual({ 201: 10, 409: 90 });

        // 10 distinct tickets handed out
        const ticketIds = results.filter((r) => r.status === 201).flatMap((r) => r.body.tickets.map((t: { id: number }) => t.id));
        expect(new Set(ticketIds).size).toBe(10);

        // 10 held tickets, 10 different owners, and losers left no booking row behind
        expect((await ticketStats()).VIP).toMatchObject({ held: 10, owners: 10 });
        expect(await countBookings()).toBe(10);

        for (const r of results.filter((r) => r.status === 409)) {
            expect(r.body.error.code).toBe("SOLD_OUT");
        }
    });

    it("multi-tier booking is all-or-nothing: a short tier rolls back the others", async () => {
        await resetAndSeed({ VIP: 5, FRONT_ROW: 5, GA: 2 });

        const res = await book(api, USER_IDS[0], [
            { tier: "VIP", quantity: 3 },
            { tier: "GA", quantity: 10 },
        ]);

        expect(res.status).toBe(409);
        expect(res.body.error).toMatchObject({
            code: "SOLD_OUT",
            details: { tier: "GA", available: { VIP: 5, FRONT_ROW: 5, GA: 2 } },
        });
        // 3 vip claimed before ga failed were released by the rollback
        expect((await ticketStats()).VIP.held).toBe(0);
        expect(await countBookings()).toBe(0);
    });

    it("mixed multi-tier load never oversells and never deadlocks", async () => {
        await resetAndSeed({ VIP: 10, FRONT_ROW: 10, GA: 10 });

        // half the requests list GA before VIP to provoke opposite lock order
        const requests = Array.from({ length: 60 }, (_, i) => {
            const items = [
                { tier: "VIP" as const, quantity: (i % 3) + 1 },
                { tier: "GA" as const, quantity: ((i + 1) % 3) + 1 },
            ];
            return book(api, USER_IDS[i % USER_IDS.length], i % 2 ? items.reverse() : items);
        });
        const results = await Promise.all(requests);

        // a deadlock or constraint violation would surface
        expect(results.every((r) => r.status === 201 || r.status === 409)).toBe(true);

        // held tickets in the DB == quantities in successful responses, per tier, and never above stock
        const won = results.filter((r) => r.status === 201);
        const sold = (tier: string) =>
            won.flatMap((r) => r.body.items).filter((i: { tier: string }) => i.tier === tier)
                .reduce((s: number, i: { quantity: number }) => s + i.quantity, 0);
        const stats = await ticketStats();
        for (const tier of ["VIP", "GA"]) {
            expect(stats[tier].held).toBe(sold(tier));
            expect(stats[tier].held).toBeLessThanOrEqual(10);
        }
        // each request got exactly the tickets it asked for
        for (const r of won) {
            const asked = r.body.items.reduce((s: number, i: { quantity: number }) => s + i.quantity, 0);
            expect(r.body.tickets).toHaveLength(asked);
        }
    });
});