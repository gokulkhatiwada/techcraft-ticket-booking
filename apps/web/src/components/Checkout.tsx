import { useEffect, useState } from 'react';
import { TIER_LABELS, type BookingResponse, type PaymentOutcome } from '@techcraft/shared';
import { useCancelBooking, usePay } from '../queries/booking';
import { toAppError, type AppError } from '../api/errors';
import { formatCents, formatCountdown } from '../lib/format';

type Props = { booking: BookingResponse; onChange: (b: BookingResponse) => void; onDone: () => void };

function useNow(intervalMs = 1000) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), intervalMs);
        return () => clearInterval(t);
    }, [intervalMs]);
    return now;
}

function failureMessage(err: AppError) {
    switch (err.code) {
        case 'PAYMENT_FAILED':
            return 'Payment declined. Your tickets were released.';
        case 'HOLD_EXPIRED':
            return err.details?.refunded
                ? 'Your hold expired while paying. The payment was refunded and the tickets were released.'
                : 'Your hold expired. The tickets were released.';
        default:
            return err.message;
    }
}

export function Checkout({ booking, onChange, onDone }: Props) {
    const pay = usePay();
    const cancel = useCancelBooking();
    const now = useNow();
    const [error, setError] = useState<AppError | null>(null);

    const final = error && !['NETWORK', 'INTERNAL'].includes(error.code);
    const msLeft = new Date(booking.holdExpiresAt).getTime() - now;
    const expired = msLeft <= 0;
    const busy = pay.isPending || cancel.isPending;

    const doPay = (outcome: PaymentOutcome) => {
        setError(null);
        pay.mutate({ id: booking.id, outcome }, { onSuccess: onChange, onError: (e) => setError(toAppError(e)) });
    };
    const doCancel = () => {
        setError(null);
        cancel.mutate(booking.id, { onSuccess: onChange, onError: (e) => setError(toAppError(e)) });
    };

    const summary = (
        <table>
            <tbody>
                {booking.items.map((i) => (
                    <tr key={i.tier}>
                        <td>{TIER_LABELS[i.tier]}</td>
                        <td align="right">
                            {i.quantity} × {formatCents(i.unitPriceCents)}
                        </td>
                        <td align="right">{formatCents(i.quantity * i.unitPriceCents)}</td>
                    </tr>
                ))}
                <tr>
                    <td colSpan={2}>
                        <strong>Total</strong>
                    </td>
                    <td align="right">
                        <strong>{formatCents(booking.totalCents)}</strong>
                    </td>
                </tr>
            </tbody>
        </table>
    );

    if (booking.status === 'CONFIRMED') {
        return (
            <section>
                <h2>Booking confirmed</h2>
                <p>Booking id: {booking.id}</p>
                {summary}
                <p>Tickets: {booking.tickets.map((t) => t.label).join(', ')}</p>
                <p>Total paid: {formatCents(booking.totalCents)}</p>
                <button onClick={onDone}>Book more tickets</button>
            </section>
        );
    }

    if (booking.status === 'CANCELLED' || final || (expired && !busy)) {
        return (
            <section>
                <h2>Checkout ended</h2>
                <p>
                    {booking.status === 'CANCELLED'
                        ? 'Booking cancelled. The tickets were released.'
                        : error
                          ? failureMessage(error)
                          : 'Your hold expired. The tickets were released.'}
                </p>
                <button onClick={onDone}>Back to tickets</button>
            </section>
        );
    }

    return (
        <section>
            <h2>Checkout</h2>
            {summary}
            <p>
                Tickets held for <strong>{formatCountdown(msLeft)}</strong>
            </p>
            <button onClick={() => doPay('success')} disabled={busy}>
                Pay (simulate success)
            </button>{' '}
            <button onClick={() => doPay('fail')} disabled={busy}>
                Pay (simulate failure)
            </button>{' '}
            <button onClick={doCancel} disabled={busy}>
                Cancel
            </button>
            {pay.isPending && <p>Processing payment…</p>}
            {error && <p>{error.message}</p>}
        </section>
    );
}
