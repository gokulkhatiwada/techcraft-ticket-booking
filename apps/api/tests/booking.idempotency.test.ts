import { randomUUID } from "crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { book, countBookings, countBy, resetAndSeed, startServer, ticketStats, USER_IDS } from "./helpers.js";

const { server, api } = startServer();
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => resetAndSeed({ VIP: 10, FRONT_ROW: 10, GA: 10 }));

const items = [{ tier: "VIP" as const, quantity: 2 }];

describe("idempotent booking", () => {
    it("replays the same booking for a repeated key (201 then 200)", async () => {
        const key = randomUUID();
        const first = await book(api, USER_IDS[0], items, key);
        const second = await book(api, USER_IDS[0], items, key);

        expect(first.status).toBe(201);
        expect(second.status).toBe(200);
        expect(second.body.id).toBe(first.body.id);
        expect(await countBookings()).toBe(1);
    });

    it("20 parallel requests with one key create exactly one booking", async () => {
        const key = randomUUID();
        const results = await Promise.all(Array.from({ length: 20 }, () => book(api, USER_IDS[0], items, key)));

        expect(countBy(results.map((r) => r.status))).toEqual({ 201: 1, 200: 19 });
        expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
        expect(await countBookings()).toBe(1);
        expect((await ticketStats()).VIP.held).toBe(2); // not 40
    });

    it("rejects a reused key with a different body (422)", async () => {
        const key = randomUUID();
        await book(api, USER_IDS[0], items, key);
        const res = await book(api, USER_IDS[0], [{ tier: "VIP", quantity: 3 }], key);

        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
    });

    it("scopes keys per user", async () => {
        const key = randomUUID();
        const a = await book(api, USER_IDS[0], items, key);
        const b = await book(api, USER_IDS[1], items, key);

        expect([a.status, b.status]).toEqual([201, 201]);
        expect(a.body.id).not.toBe(b.body.id);
    });
});

describe("validation", () => {
    it.each([
        ["quantity 0", [{ tier: "VIP", quantity: 0 }]],
        ["quantity 11", [{ tier: "VIP", quantity: 11 }]],
        ["unknown tier", [{ tier: "BALCONY", quantity: 1 }]],
        ["duplicate tier", [{ tier: "VIP", quantity: 1 }, { tier: "VIP", quantity: 1 }]],
        ["empty items", []],
    ])("rejects %s with 422", async (_name, badItems) => {
        const res = await book(api, USER_IDS[0], badItems as never);
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe("VALIDATION");
    });

    it("requires X-User-Id and Idempotency-Key", async () => {
        const noUser = await api.post("/api/bookings").set("Idempotency-Key", randomUUID()).send({});
        const noKey = await api.post("/api/bookings").set("X-User-Id", USER_IDS[0])
            .send({ eventId: "00000000-0000-4000-8000-000000000001", items });
        expect(noUser.status).toBe(422);
        expect(noKey.status).toBe(422);
    });
});