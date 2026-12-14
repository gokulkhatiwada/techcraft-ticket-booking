import { sql } from "drizzle-orm";
import { withTransaction } from "../../db/transaction.js";
import { logger } from "../../lib/logger.js";

// it has to be the same on every api instance
const SWEEPER_LOCK_KEY = 74_210_001;
const BATCH_SIZE = 500;
const DEFAULT_INTERVAL_MS = 30_000;

export type SweepResult = { skipped: true } | { skipped: false; bookings: number; tickets: number };


// abandoned bookings end up EXPIRED instead of sitting in PENDING forever, and so the availability counts are exact.
// only one api instance sweeps at a time, the others skip instead of waiting. transaction scoped lock, so it is released on commit or
// rollback and can never leak on a pooled connection.

export async function sweepExpiredHolds(batchSize = BATCH_SIZE): Promise<SweepResult> {
    return withTransaction(async (tx) => {
        const lock = await tx.execute<{ locked: boolean }>(
            sql`SELECT pg_try_advisory_xact_lock(${SWEEPER_LOCK_KEY}::bigint) AS locked`,
        );
        if (!lock.rows[0]?.locked) return { skipped: true } as const;

        // booking payment request settling right now is left for the
        // next sweep instead of blocking on it. status + hold check in one conditional
        // update, so a booking confirmed a moment ago can't be expired.
        const expired = await tx.execute<{ id: string }>(sql`
            WITH due AS (
                SELECT id FROM bookings
                WHERE status = 'PENDING' AND hold_expires_at <= now()
                ORDER BY hold_expires_at
                LIMIT ${batchSize}
                FOR UPDATE SKIP LOCKED
            )
            UPDATE bookings b
            SET status = 'EXPIRED', updated_at = now()
            FROM due
            WHERE b.id = due.id
            RETURNING b.id`);
        const ids = expired.rows.map((r) => r.id);
        if (ids.length === 0) return { skipped: false, bookings: 0, tickets: 0 } as const;

        // only tickets still HELD by these bookings, a ticket another buyer already
        // reclaimed points at that buyer's booking and is not touched
        const released = await tx.execute(sql`
            UPDATE tickets
            SET status = 'AVAILABLE', booking_id = NULL, held_until = NULL, updated_at = now()
            WHERE status = 'HELD'
              AND booking_id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`);

        return { skipped: false, bookings: ids.length, tickets: released.rowCount ?? 0 } as const;
    });
}


 // sweep that is still running when the next tick fires is not overlapped.

export function startHoldSweeper(intervalMs = Number(process.env.HOLD_SWEEP_INTERVAL_MS) || DEFAULT_INTERVAL_MS) {
    let running: Promise<void> | undefined;

    const tick = () => {
        if (running) return;
        running = sweepExpiredHolds()
            .then((r) => {
                if (!r.skipped && r.bookings > 0) logger.info(r, "expired holds swept");
            })
            .catch((err) => logger.error({ err }, "hold sweep failed"))
            .finally(() => {
                running = undefined;
            });
    };

    const timer = setInterval(tick, intervalMs);
    timer.unref();
    logger.info({ intervalMs }, "hold sweeper started");

    return async () => {
        clearInterval(timer);
        await running;
    };
}
