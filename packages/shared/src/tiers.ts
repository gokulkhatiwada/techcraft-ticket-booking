import { z } from "zod";

export const TierCode = z.enum(["VIP", "FRONT_ROW", "GA"]);
export type TierCode = z.infer<typeof TierCode>;

//  order for display and for locking in the claim query VIP => FRONT_ROW => GA
export const TIER_ORDER: readonly TierCode[] = TierCode.options;

export const TIER_LABELS: Record<TierCode, string> = {
  VIP: "VIP",
  FRONT_ROW: "Front Row",
  GA: "General Admission",
};

export const MAX_PER_TIER = 10;

export const HOLD_MINUTES = 5;
