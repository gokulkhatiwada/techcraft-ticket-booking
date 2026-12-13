import { sql } from "drizzle-orm";
import {
    pgTable, pgEnum, uuid, text, integer, bigint, timestamp,
    check, unique, uniqueIndex, index, primaryKey,
} from "drizzle-orm/pg-core";

//enums
export const tierCode = pgEnum("tier_code", ["VIP", "FRONT_ROW", "GA"]);
export const ticketStatus = pgEnum("ticket_status", ["AVAILABLE", "HELD", "SOLD"]);
export const bookingStatus = pgEnum("booking_status", ["PENDING", "CONFIRMED", "FAILED", "EXPIRED", "CANCELLED"]);
export const paymentStatus = pgEnum("payment_status", ["SUCCEEDED", "FAILED", "REFUNDED"]);

const ts = (name: string) => timestamp(name, { withTimezone: true });

//users
export const users = pgTable("users", {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    country: text("country").notNull(),
    createdAt: ts("created_at").defaultNow().notNull(),
});

//events
export const events = pgTable("events", {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    venue: text("venue").notNull(),
    startsAt: ts("starts_at").notNull(),
    timezone: text("timezone").notNull(),
    createdAt: ts("created_at").defaultNow().notNull(),
});

//ticket_tiers
export const ticketTiers = pgTable("ticket_tiers", {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    code: tierCode("code").notNull(),
    name: text("name").notNull(),
    priceCents: integer("price_cents").notNull(),
    totalQty: integer("total_qty").notNull(),
}, (t) => [
    unique("ticket_tiers_event_code_uq").on(t.eventId, t.code),
    check("ticket_tiers_price_positive", sql`${t.priceCents} > 0`),
    check("ticket_tiers_qty_positive", sql`${t.totalQty} > 0`),
]);

//bookings
export const bookings = pgTable("bookings", {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id),
    eventId: uuid("event_id").notNull().references(() => events.id),
    status: bookingStatus("status").notNull().default("PENDING"),
    totalCents: integer("total_cents").notNull(),
    holdExpiresAt: ts("hold_expires_at").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    failureReason: text("failure_reason"),
    createdAt: ts("created_at").defaultNow().notNull(),
    updatedAt: ts("updated_at").defaultNow().notNull(),
}, (t) => [
    uniqueIndex("bookings_idem").on(t.userId, t.idempotencyKey),
    index("bookings_pending_expiry").on(t.holdExpiresAt).where(sql`${t.status} = 'PENDING'`),
    index("bookings_user_idx").on(t.userId, t.createdAt),
    check("bookings_total_non_negative", sql`${t.totalCents} >= 0`),
]);

//tickets
export const tickets = pgTable("tickets", {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    tierId: uuid("tier_id").notNull().references(() => ticketTiers.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    status: ticketStatus("status").notNull().default("AVAILABLE"),
    bookingId: uuid("booking_id").references(() => bookings.id),
    heldUntil: ts("held_until"),
    updatedAt: ts("updated_at").defaultNow().notNull(),
}, (t) => [
    unique("tickets_tier_label_uq").on(t.tierId, t.label),
    check("ticket_state_valid", sql`
    (${t.status} = 'AVAILABLE' AND ${t.bookingId} IS NULL     AND ${t.heldUntil} IS NULL)
 OR (${t.status} = 'HELD'      AND ${t.bookingId} IS NOT NULL AND ${t.heldUntil} IS NOT NULL)
 OR (${t.status} = 'SOLD'      AND ${t.bookingId} IS NOT NULL AND ${t.heldUntil} IS NULL)`),
    index("tickets_claimable").on(t.tierId, t.id).where(sql`${t.status} <> 'SOLD'`),
    index("tickets_booking_idx").on(t.bookingId),
]);

//booking_items
export const bookingItems = pgTable("booking_items", {
    bookingId: uuid("booking_id").notNull().references(() => bookings.id, { onDelete: "cascade" }),
    tierId: uuid("tier_id").notNull().references(() => ticketTiers.id),
    quantity: integer("quantity").notNull(),
    unitPriceCents: integer("unit_price_cents").notNull(),
}, (t) => [
    primaryKey({ columns: [t.bookingId, t.tierId] }),
    check("booking_items_qty_range", sql`${t.quantity} BETWEEN 1 AND 10`),
]);

//payments
export const payments = pgTable("payments", {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id").notNull().references(() => bookings.id),
    status: paymentStatus("status").notNull(),
    amountCents: integer("amount_cents").notNull(),
    providerRef: text("provider_ref"),
    createdAt: ts("created_at").defaultNow().notNull(),
}, (t) => [
    uniqueIndex("payments_one_success").on(t.bookingId).where(sql`${t.status} = 'SUCCEEDED'`),
    check("payments_amount_non_negative", sql`${t.amountCents} >= 0`),
]);