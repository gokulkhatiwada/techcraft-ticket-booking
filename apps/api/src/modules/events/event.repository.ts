import {and, asc, eq, sql} from "drizzle-orm";
import {db} from "../../db/client.js";
import type {Executor} from "../../db/transaction.js";
import {events, ticketTiers, tickets} from "../../db/schema.js";

const eventColumns = {
    id: events.id,
    name: events.name,
    venue: events.venue,
    startsAt: events.startsAt,
    timezone: events.timezone,
};

export const listEvents = (ex: Executor = db) =>
    ex.select(eventColumns).from(events).orderBy(asc(events.startsAt));

export const findEventById = async (id: string, ex: Executor = db) => {
    const [row] = await ex.select(eventColumns).from(events).where(eq(events.id, id)).limit(1);
    return row;
};

// availability per tier, `status <> 'SOLD'` join condition matches the tickets_claimable partial index,
// so postgres only scans unsold rows. left join keeps a sold-out tier in the result with availableQty = 0.
export const findTierAvailability = (eventId: string, ex: Executor = db) =>
    ex
        .select({
            id: ticketTiers.id,
            code: ticketTiers.code,
            name: ticketTiers.name,
            priceCents: ticketTiers.priceCents,
            totalQty: ticketTiers.totalQty,
            availableQty: sql<number>`(count(${tickets.id}) FILTER (
                WHERE ${tickets.status} = 'AVAILABLE'
                   OR (${tickets.status} = 'HELD' AND ${tickets.heldUntil} < now())
            ))::int`,
        })
        .from(ticketTiers)
        .leftJoin(tickets, and(eq(tickets.tierId, ticketTiers.id), sql`${tickets.status} <> 'SOLD'`))
        .where(eq(ticketTiers.eventId, eventId))
        .groupBy(ticketTiers.id);