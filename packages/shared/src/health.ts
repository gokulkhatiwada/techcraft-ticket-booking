import { z } from "zod";

// GET /api/health
export const Health = z.object({
  status: z.enum(["ok", "error"]),
  db: z.enum(["connected", "disconnected"]),
});
export type Health = z.infer<typeof Health>;
