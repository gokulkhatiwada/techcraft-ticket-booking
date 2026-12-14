import { useState } from 'react';
import type { BookingResponse } from '@techcraft/shared';
import { setCurrentUser } from './api/client';
import { useEvents, useUsers } from './queries/booking';
import { EventPage } from './components/EventPage';
import { Checkout } from './components/Checkout';
import { MyBookings } from './components/MyBookings';

const USER_STORAGE_KEY = 'techcraft.userId';

function readStoredUser() {
    const id = localStorage.getItem(USER_STORAGE_KEY);
    setCurrentUser(id);
    return id;
}

function App() {
    const users = useUsers();
    const events = useEvents();
    const [userId, setUserId] = useState<string | null>(readStoredUser);
    const [view, setView] = useState<'tickets' | 'mine'>('tickets');
    const [booking, setBooking] = useState<BookingResponse | null>(null);

    const user = users.data?.find((u) => u.id === userId);
    const eventId = events.data?.[0]?.id;

    const pickUser = (id: string) => {
        setCurrentUser(id || null);
        localStorage.setItem(USER_STORAGE_KEY, id);
        setUserId(id || null);
        setBooking(null);
    };

    return (
        <main style={{ maxWidth: 760, margin: '0 auto', padding: 16, fontFamily: 'system-ui, sans-serif' }}>
            <header>
                <h1>Ticket booking</h1>
                <label>
                    User:{' '}
                    <select value={user?.id ?? ''} onChange={(e) => pickUser(e.target.value)}>
                        <option value="">Select a user</option>
                        {users.data?.map((u) => (
                            <option key={u.id} value={u.id}>
                                {u.name} ({u.country})
                            </option>
                        ))}
                    </select>
                </label>{' '}
                {user && (
                    <>
                        <button onClick={() => setView('tickets')} disabled={view === 'tickets'}>
                            Tickets
                        </button>{' '}
                        <button onClick={() => setView('mine')} disabled={view === 'mine'}>
                            My bookings
                        </button>
                    </>
                )}
                <hr />
            </header>

            {users.isError || events.isError ? (
                <p>Cannot reach the server.</p>
            ) : !users.data || !events.data ? (
                <p>Loading…</p>
            ) : !user ? (
                <p>Select a user to start booking.</p>
            ) : !eventId ? (
                <p>No events available.</p>
            ) : view === 'mine' ? (
                <MyBookings userId={user.id} />
            ) : booking ? (
                <Checkout key={booking.id} booking={booking} onChange={setBooking} onDone={() => setBooking(null)} />
            ) : (
                <EventPage eventId={eventId} onHeld={setBooking} />
            )}
        </main>
    );
}

export default App;
