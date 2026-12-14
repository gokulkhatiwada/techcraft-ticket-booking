import { and, eq } from "drizzle-orm";
import { payments } from "../../db/schema.js";
import type { Tx } from "../../db/transaction.js";

export const insertPayment = (
    values: {
        bookingId: string;
        status: "SUCCEEDED" | "FAILED" | "REFUNDED";
        amountCents: number;
        providerRef: string;
    },
    tx: Tx,
) => tx.insert(payments).values(values);

export const hasPayment = async (bookingId: string, status: "SUCCEEDED" | "FAILED" | "REFUNDED", tx: Tx) => {
    const rows = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(and(eq(payments.bookingId, bookingId), eq(payments.status, status)))
        .limit(1);
    return rows.length > 0;
};
