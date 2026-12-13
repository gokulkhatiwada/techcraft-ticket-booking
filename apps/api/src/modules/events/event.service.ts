import { TIER_ORDER, type EventResponse, type EventsResponse } from "@techcraft/shared";
import { notFound } from "../../lib/errors.js";
import * as repo from "./event.repository.js";

export async function listEvents(): Promise<EventsResponse> {
    const rows = await repo.listEvents();
    return rows.map((e) => ({ ...e, startsAt: e.startsAt.toISOString() }));
}

export async function getEvent(id: string): Promise<EventResponse> {
    const event = await repo.findEventById(id);
    if (!event) throw notFound("Event");

    const tiers = await repo.findTierAvailability(id);
    // Same order everywhere: display, and lock order in the claim query
    tiers.sort((a, b) => TIER_ORDER.indexOf(a.code) - TIER_ORDER.indexOf(b.code));

    return {
        ...event,
        startsAt: event.startsAt.toISOString(),
        tiers,
    };
}