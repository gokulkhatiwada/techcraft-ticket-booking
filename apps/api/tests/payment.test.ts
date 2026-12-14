import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BookingResponse, MyBookingsResponse, type BookingItemInput } from "@techcraft/shared";
import { paymentProvider } from "../src/modules/payments/payment.provider.js";
import {
    availableCount, book, cancel, countBy, expireHold, pay, paymentsFor, resetAndSeed, startServer, ticketsOf,
    USER_IDS,
} from "./helpers.js";

const { server, api } = startServer();
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => resetAndSeed({ VIP: 2, FRONT_ROW: 10, GA: 10 }));
afterEach(() => vi.restoreAllMocks());

const [alice, bob] = USER_IDS;
const twoVip: BookingItemInput[] = [{ tier: "VIP", quantity: 2 }];

async function hold(userId = alice, items: BookingItemInput[] = twoVip) {
    const res = await book(api, userId, items);
    expect(res.status).toBe(201);
    return res.body.id as string;
}

describe("payment", () => {
    it("success confirms the booking and sells the tickets", async () => {
        const id = await hold();
        const res = await pay(api, alice, id, "success");

        expect(res.status).toBe(200);
        expect(BookingResponse.parse(res.body).status).toBe("CONFIRMED");
        expect(await ticketsOf(id)).toEqual([
            { status: "SOLD", held_until: null },
            { status: "SOLD", held_until: null },
        ]);
        expect(await paymentsFor(id)).toEqual([{ status: "SUCCEEDED", amount_cents: 20000 }]);
    });

    it("failure marks the booking FAILED and releases the tickets", async () => {
        const id = await hold();
        const res = await pay(api, alice, id, "fail");

        expect(res.status).toBe(402);
        expect(res.body.error.code).toBe("PAYMENT_FAILED");
        const booking = (await api.get(`/api/bookings/${id}`).set("X-User-Id", alice)).body;
        expect(booking).toMatchObject({ status: "FAILED", failureReason: "PAYMENT_DECLINED", tickets: [] });
        expect(await availableCount("VIP")).toBe(2);
        expect(await paymentsFor(id)).toEqual([{ status: "FAILED", amount_cents: 20000 }]);
    });

    it("an expired hold answers 410 and is never charged", async () => {
        const id = await hold();
        await expireHold(id);
        const charge = vi.spyOn(paymentProvider, "charge");

        const res = await pay(api, alice, id, "success");

        expect(res.status).toBe(410);
        expect(res.body.error).toMatchObject({ code: "HOLD_EXPIRED", details: { refunded: false } });
        expect(charge).not.toHaveBeenCalled();
        expect((await api.get(`/api/bookings/${id}`).set("X-User-Id", alice)).body.status).toBe("EXPIRED");
        expect(await availableCount("VIP")).toBe(2);
        expect(await paymentsFor(id)).toEqual([]);
    });

    it("an expired hold is reclaimed by another buyer, the first buyer's payment gets 410", async () => {
        const first = await hold(alice);
        await expireHold(first);

        const second = await book(api, bob, twoVip);
        expect(second.status).toBe(201);

        const res = await pay(api, alice, first, "success");
        expect(res.status).toBe(410);

        expect((await pay(api, bob, second.body.id, "success")).status).toBe(200);
        expect(await ticketsOf(first)).toEqual([]);
        expect((await ticketsOf(second.body.id)).map((t) => t.status)).toEqual(["SOLD", "SOLD"]);
    });

    it("payment succeeds after the hold expired: booking FAILED, charge refunded", async () => {
        const id = await hold();
        vi.spyOn(paymentProvider, "charge").mockImplementationOnce(async () => {
            await expireHold(id); // the hold runs out while the provider is busy
            return { status: "SUCCEEDED", providerRef: "mock_test" };
        });

        const res = await pay(api, alice, id, "success");

        expect(res.status).toBe(410);
        expect(res.body.error.details).toMatchObject({ refunded: true });
        const booking = (await api.get(`/api/bookings/${id}`).set("X-User-Id", alice)).body;
        expect(booking).toMatchObject({ status: "FAILED", failureReason: "HOLD_EXPIRED_AFTER_PAYMENT" });
        expect(await availableCount("VIP")).toBe(2);
        expect(await paymentsFor(id)).toEqual([{ status: "REFUNDED", amount_cents: 20000 }]);

        // a retry gives the same answer and doesn't refund twice
        expect((await pay(api, alice, id, "success")).status).toBe(410);
        expect(await paymentsFor(id)).toHaveLength(1);
    });

    it("5 parallel payments for one booking charge once and record one SUCCEEDED payment", async () => {
        const id = await hold();
        const results = await Promise.all(Array.from({ length: 5 }, () => pay(api, alice, id, "random")));

        // the provider is idempotent by booking id, so every request sees the same outcome
        const statuses = countBy(results.map((r) => r.status));
        expect(Object.keys(statuses)).toHaveLength(1);
        const payments = await paymentsFor(id);
        expect(payments).toHaveLength(1);
        if (statuses[200]) expect(payments[0].status).toBe("SUCCEEDED");
        else expect(payments[0].status).toBe("FAILED");
    });

    it("replays the settled result instead of paying again", async () => {
        const ok = await hold(alice, [{ tier: "GA", quantity: 1 }]);
        expect((await pay(api, alice, ok, "success")).status).toBe(200);
        const again = await pay(api, alice, ok, "fail"); // different outcome, still the first result
        expect(again.status).toBe(200);
        expect(again.body.status).toBe("CONFIRMED");

        const bad = await hold(alice, [{ tier: "GA", quantity: 1 }]);
        expect((await pay(api, alice, bad, "fail")).status).toBe(402);
        expect((await pay(api, alice, bad, "success")).status).toBe(402);
        expect(await paymentsFor(ok)).toHaveLength(1);
        expect(await paymentsFor(bad)).toHaveLength(1);
    });

    it("another user's booking is 404 for pay and cancel", async () => {
        const id = await hold(alice);
        expect((await pay(api, bob, id, "success")).status).toBe(404);
        expect((await cancel(api, bob, id)).status).toBe(404);
        expect((await ticketsOf(id)).map((t) => t.status)).toEqual(["HELD", "HELD"]);
    });

    it("rejects an unknown outcome with 422", async () => {
        const id = await hold();
        const res = await api.post(`/api/bookings/${id}/payment`).set("X-User-Id", alice).send({ outcome: "maybe" });
        expect(res.status).toBe(422);
    });
});

describe("cancel", () => {
    it("releases the hold, is idempotent, and can't cancel a confirmed booking", async () => {
        const id = await hold();
        const first = await cancel(api, alice, id);
        expect(first.status).toBe(200);
        expect(first.body.status).toBe("CANCELLED");
        expect(await availableCount("VIP")).toBe(2);
        expect((await cancel(api, alice, id)).status).toBe(200);
        expect((await pay(api, alice, id, "success")).status).toBe(409);

        const paid = await hold();
        await pay(api, alice, paid, "success");
        const res = await cancel(api, alice, paid);
        expect(res.status).toBe(409);
        expect(res.body.error).toMatchObject({ code: "INVALID_STATE", details: { status: "CONFIRMED" } });
    });
});

describe("GET /api/me/bookings", () => {
    it("returns only the caller's bookings, newest first, with items and tickets", async () => {
        const a1 = await hold(alice, [{ tier: "GA", quantity: 1 }]);
        const a2 = await hold(alice, [{ tier: "VIP", quantity: 1 }, { tier: "GA", quantity: 2 }]);
        await hold(bob, [{ tier: "FRONT_ROW", quantity: 1 }]);

        const res = await api.get("/api/me/bookings").set("X-User-Id", alice);

        expect(res.status).toBe(200);
        const list = MyBookingsResponse.parse(res.body);
        expect(list.map((b) => b.id)).toEqual([a2, a1]);
        expect(list[0].items.map((i) => i.tier)).toEqual(["VIP", "GA"]);
        expect(list[0].tickets).toHaveLength(3);
    });

    it("needs X-User-Id", async () => {
        expect((await api.get("/api/me/bookings")).status).toBe(422);
    });
});
