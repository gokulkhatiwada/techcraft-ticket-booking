import "../env.js";
import { sql } from "drizzle-orm";

const { db, pool } = await import("./client.js");
const { seedDatabase, DEFAULT_QUANTITIES } = await import("./seedData.js");

const n = (name: string, fallback: number) => Number(process.env[name]) || fallback;

try {
    await db.transaction((tx) =>
        seedDatabase(tx, {
            VIP: n("SEED_VIP_QTY", DEFAULT_QUANTITIES.VIP),
            FRONT_ROW: n("SEED_FRONT_ROW_QTY", DEFAULT_QUANTITIES.FRONT_ROW),
            GA: n("SEED_GA_QTY", DEFAULT_QUANTITIES.GA),
        }),
    );

    const counts = await db.execute(sql`
        SELECT tt.code, count(*)::int AS tickets
        FROM tickets t JOIN ticket_tiers tt ON tt.id = t.tier_id
        GROUP BY tt.code ORDER BY tt.code`);
    console.table(counts.rows);
    console.log("Seed complete");
} catch (e) {
    console.error(e);
    process.exitCode = 1;
} finally {
    await pool.end();
}
