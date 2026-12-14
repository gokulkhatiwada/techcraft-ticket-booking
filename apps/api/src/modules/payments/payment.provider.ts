import { randomUUID } from "crypto";
import { setTimeout as sleep } from "timers/promises";
import type { PaymentOutcome } from "@techcraft/shared";

export type ChargeResult = { status: "SUCCEEDED" | "FAILED"; providerRef: string };

const MEMO_TTL_MS = 10 * 60_000;

const charges = new Map<string, Promise<ChargeResult>>();

function delayMs() {
    const fixed = process.env.PAYMENT_DELAY_MS;
    if (fixed !== undefined && fixed !== "") return Number(fixed);
    return 200 + Math.floor(Math.random() * 201); // 200–400 ms
}


export const paymentProvider = {
    charge(input: { bookingId: string; amountCents: number; outcome: PaymentOutcome }): Promise<ChargeResult> {
        const existing = charges.get(input.bookingId);
        if (existing) return existing;

        const result = (async (): Promise<ChargeResult> => {
            await sleep(delayMs());
            const ok = input.outcome === "success" || (input.outcome === "random" && Math.random() < 0.9);
            return { status: ok ? "SUCCEEDED" : "FAILED", providerRef: `mock_${randomUUID()}` };
        })();

        charges.set(input.bookingId, result);
        setTimeout(() => charges.delete(input.bookingId), MEMO_TTL_MS).unref();
        return result;
    },
};
