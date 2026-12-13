import { z } from "zod";
import { Cents, IanaTimeZone, UtcTimestamp } from "./common.js";
import { TierCode } from "./tiers.js";

export const TierAvailability = z.object({
  id: z.uuid(),
  code: TierCode,
  name: z.string(),
  priceCents: Cents,
  totalQty: z.int().nonnegative(),
  availableQty: z.int().nonnegative(),
});
export type TierAvailability = z.infer<typeof TierAvailability>;

// GET /api/events/:id
export const EventResponse = z.object({
  id: z.uuid(),
  name: z.string(),
  venue: z.string(),
  startsAt: UtcTimestamp,
  timezone: IanaTimeZone,
  tiers: z.array(TierAvailability),
});
export type EventResponse = z.infer<typeof EventResponse>;
