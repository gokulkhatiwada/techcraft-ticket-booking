import "../env.js";
import { sql } from "drizzle-orm";

const { db, pool } = await import("./client.js");
const { users, events, ticketTiers } = await import("./schema.js");

const EVENT_ID = "00000000-0000-4000-8000-000000000001";

const qty = (name: string, fallback: number) => Number(process.env[name]) || fallback;

const TIERS = [
    { id: "00000000-0000-4000-8000-0000000000a1", code: "VIP",       name: "VIP",       priceCents: 10_000, totalQty: qty("SEED_VIP_QTY", 100),   prefix: "VIP" },
    { id: "00000000-0000-4000-8000-0000000000a2", code: "FRONT_ROW", name: "Front Row", priceCents: 5_000,  totalQty: qty("SEED_FRONT_ROW_QTY", 200), prefix: "FR" },
    { id: "00000000-0000-4000-8000-0000000000a3", code: "GA",        name: "General Admission", priceCents: 1_000, totalQty: qty("SEED_GA_QTY", 5_000), prefix: "GA" },
] as const;

const USERS = [
    { id: "00000000-0000-4000-8000-000000000101", name: "Aarav Sharma",  country: "NP" },
    { id: "00000000-0000-4000-8000-000000000102", name: "Emma Johnson",  country: "US" },
    { id: "00000000-0000-4000-8000-000000000103", name: "Yuki Tanaka",   country: "JP" },
    { id: "00000000-0000-4000-8000-000000000104", name: "Lukas Müller",  country: "DE" },
    { id: "00000000-0000-4000-8000-000000000105", name: "Sofia Almeida", country: "BR" },
];

async function main() {
    await db.transaction(async (tx) => {
        await tx.insert(users).values(USERS).onConflictDoNothing();

        await tx.insert(events).values({
            id: EVENT_ID,
            name: "TechCraft Live 2027",
            venue: "Thapathali, Kathmandu",
            startsAt: new Date("2027-01-01T06:00:00+05:45"),
            timezone: "Asia/Kathmandu",
        }).onConflictDoNothing();

        await tx.insert(ticketTiers)
            .values(TIERS.map(({ prefix, ...t }) => ({ ...t, eventId: EVENT_ID })))
            .onConflictDoNothing();

        // One row per sellable ticket, generated in Postgres (5,300 rows, one statement per tier)
        for (const t of TIERS) {
            await tx.execute(sql`
        INSERT INTO tickets (tier_id, label, status)
        SELECT ${t.id}::uuid, ${t.prefix} || '-' || lpad(g::text, 4, '0'), 'AVAILABLE'
        FROM generate_series(1, ${t.totalQty}::int) AS g
        ON CONFLICT (tier_id, label) DO NOTHING
      `);
        }
    });

    const counts = await db.execute(sql`
    SELECT tt.code, count(*)::int AS tickets
    FROM tickets t JOIN ticket_tiers tt ON tt.id = t.tier_id
    GROUP BY tt.code ORDER BY tt.code`);
    console.table(counts.rows);
}

main()
    .catch((e) => { console.error(e); process.exitCode = 1; })
    .finally(() => pool.end());