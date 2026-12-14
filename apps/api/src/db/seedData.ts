import { sql } from "drizzle-orm";
import type { TierCode } from "@techcraft/shared";
import type { Executor } from "./transaction.js";
import { events, ticketTiers, users } from "./schema.js";

export const EVENT_ID = "00000000-0000-4000-8000-000000000001";

export const TIER_IDS: Record<TierCode, string> = {
    VIP: "00000000-0000-4000-8000-0000000000a1",
    FRONT_ROW: "00000000-0000-4000-8000-0000000000a2",
    GA: "00000000-0000-4000-8000-0000000000a3",
};

export const USERS = [
    { id: "00000000-0000-4000-8000-000000000101", name: "Aarav Sharma", country: "NP" },
    { id: "00000000-0000-4000-8000-000000000102", name: "Emma Johnson", country: "US" },
    { id: "00000000-0000-4000-8000-000000000103", name: "Yuki Tanaka", country: "JP" },
    { id: "00000000-0000-4000-8000-000000000104", name: "Lukas Müller", country: "DE" },
    { id: "00000000-0000-4000-8000-000000000105", name: "Sofia Almeida", country: "BR" },
];

export type SeedQuantities = Record<TierCode, number>;
export const DEFAULT_QUANTITIES: SeedQuantities = { VIP: 100, FRONT_ROW: 200, GA: 5_000 };

const TIERS = [
    { code: "VIP", name: "VIP", priceCents: 10_000, prefix: "VIP" },
    { code: "FRONT_ROW", name: "Front Row", priceCents: 5_000, prefix: "FR" },
    { code: "GA", name: "General Admission", priceCents: 1_000, prefix: "GA" },
] as const;

/**
 * Seeds one event, three tiers, one ticket row per sellable ticket, and the mock users.
 * Idempotent: fixed ids + ON CONFLICT DO NOTHING, so re-running changes nothing.
 * Runs on whatever executor it is given (pass a transaction to make it atomic).
 */
export async function seedDatabase(ex: Executor, qty: SeedQuantities = DEFAULT_QUANTITIES) {
    await ex.insert(users).values(USERS).onConflictDoNothing();

    await ex
        .insert(events)
        .values({
            id: EVENT_ID,
            name: "TechCraft Live 2027",
            venue: "Thapathali, Kathmandu",
            startsAt: new Date("2026-12-31T14:15:00Z"),
            timezone: "Asia/Kathmandu",
        })
        .onConflictDoNothing();

    await ex
        .insert(ticketTiers)
        .values(
            TIERS.map((t) => ({
                id: TIER_IDS[t.code],
                eventId: EVENT_ID,
                code: t.code,
                name: t.name,
                priceCents: t.priceCents,
                totalQty: qty[t.code],
            })),
        )
        .onConflictDoNothing();

    // One row per sellable ticket, generated in Postgres (one statement per tier)
    for (const t of TIERS) {
        await ex.execute(sql`
            INSERT INTO tickets (tier_id, label, status)
            SELECT ${TIER_IDS[t.code]}::uuid, ${t.prefix} || '-' || lpad(g::text, 4, '0'), 'AVAILABLE'
            FROM generate_series(1, ${qty[t.code]}::int) AS g
            ON CONFLICT (tier_id, label) DO NOTHING`);
    }
}
