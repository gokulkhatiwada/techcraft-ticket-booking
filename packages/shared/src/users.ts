import { z } from "zod";

// user identifier from mocked data
export const USER_ID_HEADER = "X-User-Id";

export const User = z.object({
  id: z.uuid(),
  name: z.string(),
  country: z.string().length(2), // ISO 3166-1 alpha-2
});
export type User = z.infer<typeof User>;

// GET /api/users
export const UsersResponse = z.array(User);
export type UsersResponse = z.infer<typeof UsersResponse>;
