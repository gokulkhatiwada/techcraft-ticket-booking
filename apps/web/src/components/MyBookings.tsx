import { TIER_LABELS } from '@techcraft/shared';
import { useMyBookings } from '../queries/booking';
import { formatCents, formatDateTime } from '../lib/format';

export function MyBookings({ userId }: { userId: string }) {
    const { data, isPending, isError, refetch } = useMyBookings(userId);

    if (isPending) return <p>Loading bookings…</p>;
    if (isError) return <p>Could not load your bookings. <button onClick={() => refetch()}>Retry</button></p>;
    if (data.length === 0) return <p>No bookings yet.</p>;

    return (
        <section>
            <h2>My bookings</h2>
            <table>
                <thead>
                    <tr>
                        <th align="left">Booked</th>
                        <th align="left">Status</th>
                        <th align="left">Items</th>
                        <th align="right">Total</th>
                        <th align="left">Tickets</th>
                    </tr>
                </thead>
                <tbody>
                    {data.map((b) => (
                        <tr key={b.id}>
                            <td>{formatDateTime(b.createdAt)}</td>
                            <td>{b.status}</td>
                            <td>{b.items.map((i) => `${i.quantity} ${TIER_LABELS[i.tier]}`).join(', ')}</td>
                            <td align="right">{formatCents(b.totalCents)}</td>
                            <td>{b.tickets.map((t) => t.label).join(', ') || '—'}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </section>
    );
}
