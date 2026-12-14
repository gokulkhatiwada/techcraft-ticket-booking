import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import type { BookingItemInput } from "@techcraft/shared";
import { db } from "../src/db/client.js";
import { sweepExpiredHolds } from "../src/modules/bookings/hold.sweeper.js";
import { availableCount, book, expireHold, pay, resetAndSeed, startServer, ticketsOf, USER_IDS } from "./helpers.js";

const { server, api } = startServer();
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => resetAndSeed({ VIP: 4, FRONT_ROW: 10, GA: 10 }));

const [alice, bob, yuki] = USER_IDS;
const twoVip: BookingItemInput[] = [{ tier: "VIP", quantity: 2 }];

async function hold(userId: string, items: BookingItemInput[] = twoVip) {
    const res = await book(api, userId, items);
    expect(res.status).toBe(201);
    return res.body.id as string;
}

async function statusOf(id: string) {
    const { rows } = await db.execute<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${id}`);
    return rows[0].status;
}

describe("hold sweeper", () => {
    it("expires a lapsed hold and frees its tickets", async () => {
        const id = await hold(alice, [{ tier: "VIP", quantity: 2 }, { tier: "GA", quantity: 3 }]);
        await expireHold(id);

        expect(await sweepExpiredHolds()).toEqual({ skipped: false, bookings: 1, tickets: 5 });
        expect(await statusOf(id)).toBe("EXPIRED");
        expect(await ticketsOf(id)).toEqual([]);
        expect(await availableCount("VIP")).toBe(4);
        expect(await availableCount("GA")).toBe(10);
    });

    it("leaves live holds and settled bookings alone", async () => {
        const live = await hold(alice);
        const paid = await hold(bob);
        expect((await pay(api, bob, paid, "success")).status).toBe(200);

        expect(await sweepExpiredHolds()).toEqual({ skipped: false, bookings: 0, tickets: 0 });
        expect(await statusOf(live)).toBe("PENDING");
        expect(await statusOf(paid)).toBe("CONFIRMED");
        expect((await ticketsOf(paid)).map((t) => t.status)).toEqual(["SOLD", "SOLD"]);
    });

    it("never frees tickets another buyer already reclaimed", async () => {
        await resetAndSeed({ VIP: 2, FRONT_ROW: 10, GA: 10 });
        const first = await hold(alice);
        await expireHold(first);
        const second = await hold(bob); // lazily reclaims alice's two tickets

        expect(await sweepExpiredHolds()).toEqual({ skipped: false, bookings: 1, tickets: 0 });
        expect(await statusOf(first)).toBe("EXPIRED");
        expect(await statusOf(second)).toBe("PENDING");
        expect((await ticketsOf(second)).map((t) => t.status)).toEqual(["HELD", "HELD"]);
        expect(await availableCount("VIP")).toBe(0);
    });

    it("parallel sweeps expire each booking exactly once", async () => {
        const ids = [await hold(alice), await hold(bob)];
        for (const id of ids) await expireHold(id);

        const results = await Promise.all(Array.from({ length: 5 }, () => sweepExpiredHolds()));
        const done = results.filter((r) => !r.skipped);
        expect(done.reduce((n, r) => n + r.bookings, 0)).toBe(2);
        expect(done.reduce((n, r) => n + r.tickets, 0)).toBe(4);
        for (const id of ids) expect(await statusOf(id)).toBe("EXPIRED");
        expect(await availableCount("VIP")).toBe(4);
    });

    it("skips while another instance holds the sweeper lock", async () => {
        const id = await hold(alice);
        await expireHold(id);

        const other = await db.$client.connect(); // stands in for a second api instance
        try {
            await other.query("BEGIN");
            await other.query("SELECT pg_advisory_xact_lock(74210001)");
            expect(await sweepExpiredHolds()).toEqual({ skipped: true });
            expect(await statusOf(id)).toBe("PENDING");
            await other.query("COMMIT");
        } finally {
            other.release();
        }

        expect(await sweepExpiredHolds()).toMatchObject({ skipped: false, bookings: 1 });
    });

    it("paying after the sweep returns 410 and the booking stays EXPIRED", async () => {
        const id = await hold(yuki);
        await expireHold(id);
        await sweepExpiredHolds();

        const res = await pay(api, yuki, id, "success");
        expect(res.status).toBe(410);
        expect(res.body.error.code).toBe("HOLD_EXPIRED");
        expect(await statusOf(id)).toBe("EXPIRED");
    });

    it("works through a backlog in batches", async () => {
        const ids = [await hold(alice), await hold(bob)];
        for (const id of ids) await expireHold(id);

        expect(await sweepExpiredHolds(1)).toMatchObject({ bookings: 1 });
        expect(await sweepExpiredHolds(1)).toMatchObject({ bookings: 1 });
        expect(await sweepExpiredHolds(1)).toMatchObject({ bookings: 0 });
    });
});
