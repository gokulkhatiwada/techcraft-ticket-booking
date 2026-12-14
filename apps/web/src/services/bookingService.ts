import {
    IDEMPOTENCY_KEY_HEADER,
    type BookingResponse,
    type CreateBookingRequest,
    type EventResponse,
    type EventsResponse,
    type MyBookingsResponse,
    type PaymentOutcome,
    type UsersResponse,
} from '@techcraft/shared';
import { http } from '../api/http';

export const userService = {
    list: (signal?: AbortSignal) => http.get<UsersResponse>('/users', { signal }),
};

export const eventService = {
    list: (signal?: AbortSignal) => http.get<EventsResponse>('/events', { signal }),
    get: (id: string, signal?: AbortSignal) => http.get<EventResponse>(`/events/${id}`, { signal }),
};

export const bookingService = {
    create: (body: CreateBookingRequest, idempotencyKey: string) =>
        http.post<BookingResponse>('/bookings', body, { headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey } }),
    pay: (id: string, outcome: PaymentOutcome) =>
        http.post<BookingResponse>(`/bookings/${id}/payment`, { outcome }),
    cancel: (id: string) => http.delete<BookingResponse>(`/bookings/${id}`),
    mine: (signal?: AbortSignal) => http.get<MyBookingsResponse>('/me/bookings', { signal }),
};
