import {z} from "zod";
import {Cents, UtcTimestamp} from "./common.js";
import {MAX_PER_TIER, TierCode} from "./tiers.js";

// header for idempotent booking creation: one uuid per checkout attempt
export const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key";
export const IdempotencyKey = z.uuid();

//POST /api/bookings

export const BookingItemInput = z.object({
    tier: TierCode,
    quantity: z.int().min(1).max(MAX_PER_TIER),
});
export type BookingItemInput = z.infer<typeof BookingItemInput>;

export const CreateBookingRequest = z.object({
    eventId: z.uuid(),
    items: z
        .array(BookingItemInput)
        .min(1, "Select at least one ticket")
        .max(TierCode.options.length)
        .refine((items) => new Set(items.map((i) => i.tier)).size === items.length, {
            message: "Each tier may appear only once",
        }),
});
export type CreateBookingRequest = z.infer<typeof CreateBookingRequest>;

// POST /api/bookings/:id/payment

export const PaymentOutcome = z.enum(["success", "fail", "random"]);
export type PaymentOutcome = z.infer<typeof PaymentOutcome>;

export const PaymentRequest = z.object({outcome: PaymentOutcome});
export type PaymentRequest = z.infer<typeof PaymentRequest>;


// why a booking ended FAILED, the ui picks its message from this
export const FailureReason = z.enum(["PAYMENT_DECLINED", "HOLD_EXPIRED_AFTER_PAYMENT"]);
export type FailureReason = z.infer<typeof FailureReason>;

// sync with the booking_status db enum schema
export const BookingStatus = z.enum(["PENDING", "CONFIRMED", "FAILED", "EXPIRED", "CANCELLED"]);
export type BookingStatus = z.infer<typeof BookingStatus>;

export const BookingItem = z.object({
    tier: TierCode,
    quantity: z.int().positive(),
    unitPriceCents: Cents,
});
export type BookingItem = z.infer<typeof BookingItem>;

export const BookedTicket = z.object({
    id: z.int(),
    label: z.string(),
});
export type BookedTicket = z.infer<typeof BookedTicket>;

// booking data response
export const BookingResponse = z.object({
    id: z.uuid(),
    eventId: z.uuid(),
    status: BookingStatus,
    totalCents: Cents,
    holdExpiresAt: UtcTimestamp,
    failureReason: z.string().nullable(),
    createdAt: UtcTimestamp,
    items: z.array(BookingItem),
    tickets: z.array(BookedTicket),
});
export type BookingResponse = z.infer<typeof BookingResponse>;

// GET /api/me/bookings
export const MyBookingsResponse = z.array(BookingResponse);
export type MyBookingsResponse = z.infer<typeof MyBookingsResponse>;
