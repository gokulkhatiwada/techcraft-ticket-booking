import { z } from "zod";

export const ErrorCode = z.enum([
  "VALIDATION", // 422
  "NOT_FOUND", // 404
  "SOLD_OUT", // 409 a tier has fewer tickets left than requested
  "INVALID_STATE", // 409 booking is not PENDING
  "IDEMPOTENCY_KEY_REUSED", // 422  same key, different body
  "PAYMENT_FAILED", // 402
  "HOLD_EXPIRED", // 410
  "INTERNAL", // 500
  "SERVICE_UNAVAILABLE", // 503
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ERROR_STATUS: Record<ErrorCode, number> = {
  VALIDATION: 422,
  NOT_FOUND: 404,
  SOLD_OUT: 409,
  INVALID_STATE: 409,
  IDEMPOTENCY_KEY_REUSED: 422,
  PAYMENT_FAILED: 402,
  HOLD_EXPIRED: 410,
  INTERNAL: 500,
  SERVICE_UNAVAILABLE: 503,
};

export const ApiError = z.object({
  error: z.object({
    code: ErrorCode,
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type ApiError = z.infer<typeof ApiError>;
