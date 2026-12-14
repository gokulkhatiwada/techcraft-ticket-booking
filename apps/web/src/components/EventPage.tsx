import { useState } from 'react';
import { MAX_PER_TIER, TIER_LABELS, type BookingResponse, type TierCode } from '@techcraft/shared';
import { useCreateBooking, useEvent } from '../queries/booking';
import { toAppError, type AppError } from '../api/errors';
import { formatCents, formatDateTime } from '../lib/format';

type Props = { eventId: string; onHeld: (booking: BookingResponse) => void };

export function EventPage({ eventId, onHeld }: Props) {
    const event = useEvent(eventId);
    const create = useCreateBooking();
    const [qty, setQty] = useState<Partial<Record<TierCode, number>>>({});
    const [error, setError] = useState<AppError | null>(null);
    const [idempotencyKey] = useState(() => crypto.randomUUID());

    if (event.isPending) return <p>Loading event…</p>;
    if (!event.data) return <p>Could not load the event. <button onClick={() => event.refetch()}>Retry</button></p>;

    const { data } = event;
    const chosen = data.tiers.map((t) => ({ tier: t, quantity: Math.min(qty[t.code] ?? 0, t.availableQty) }));
    const items = chosen.filter((c) => c.quantity > 0);
    const totalCents = items.reduce((sum, c) => sum + c.quantity * c.tier.priceCents, 0);

    const reserve = () => {
        setError(null);
        create.mutate(
            { eventId, items: items.map((c) => ({ tier: c.tier.code, quantity: c.quantity })), key: idempotencyKey },
            { onSuccess: onHeld, onError: (err) => setError(toAppError(err)) },
        );
    };

    const soldOutTier = error?.code === 'SOLD_OUT' ? (error.details?.tier as TierCode | undefined) : undefined;

    return (
        <section>
            <h2>{data.name}</h2>
            <p>
                {data.venue}
                <br />
                Your time: {formatDateTime(data.startsAt)}
                <br />
                Venue time: {formatDateTime(data.startsAt, data.timezone)}
            </p>

            {event.isError && <p>Could not refresh availability, counts may be out of date.</p>}

            <table>
                <thead>
                    <tr>
                        <th align="left">Tier</th>
                        <th align="right">Price</th>
                        <th align="right">Left</th>
                        <th align="left">Quantity</th>
                    </tr>
                </thead>
                <tbody>
                    {chosen.map(({ tier, quantity }) => {
                        console.log(tier, quantity);
                        const max = Math.min(MAX_PER_TIER, tier.availableQty);
                        return (
                            <tr key={tier.code}>
                                <td>{TIER_LABELS[tier.code]}</td>
                                <td align="right">{formatCents(tier.priceCents)}</td>
                                <td align="right">{tier.availableQty === 0 ? 'Sold out' : tier.availableQty}</td>
                                <td>
                                    <select
                                        aria-label={`${TIER_LABELS[tier.code]} quantity`}
                                        value={quantity}
                                        disabled={max === 0 || create.isPending}
                                        onChange={(e) => setQty({ ...qty, [tier.code]: Number(e.target.value) })}
                                    >
                                        {Array.from({ length: max + 1 }, (_, n) => (
                                            <option key={n} value={n}>
                                                {n}
                                            </option>
                                        ))}
                                    </select>
                                    {soldOutTier === tier.code && <> {error!.message}</>}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>

            <p>
                Total: <strong>{formatCents(totalCents)}</strong>
            </p>
            <button onClick={reserve} disabled={items.length === 0 || create.isPending}>
                {create.isPending ? 'Reserving…' : 'Reserve tickets'}
            </button>
            {error && !soldOutTier && <p>{error.message}</p>}
            {soldOutTier && <p>Not enough tickets left. Adjust the quantity and try again.</p>}
        </section>
    );
}
