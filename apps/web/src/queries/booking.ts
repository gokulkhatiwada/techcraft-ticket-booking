import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookingItemInput, PaymentOutcome } from '@techcraft/shared';
import { bookingService, eventService, userService } from '../services/bookingService';
import { bookingKeys, eventKeys, userKeys } from './keys';

export function useUsers() {
    return useQuery({
        queryKey: userKeys.all,
        queryFn: ({ signal }) => userService.list(signal),
        staleTime: Infinity,
    });
}

export function useEvents() {
    return useQuery({
        queryKey: eventKeys.all,
        queryFn: ({ signal }) => eventService.list(signal),
        staleTime: 60_000,
    });
}

export function useEvent(id: string | undefined) {
    return useQuery({
        queryKey: eventKeys.detail(id ?? ''),
        queryFn: ({ signal }) => eventService.get(id!, signal),
        enabled: !!id,
        refetchInterval: 5_000,
        refetchOnWindowFocus: true,
        placeholderData: keepPreviousData,
    });
}

export function useMyBookings(userId: string) {
    return useQuery({
        queryKey: bookingKeys.mine(userId),
        queryFn: ({ signal }) => bookingService.mine(signal),
    });
}

function useInvalidate() {
    const qc = useQueryClient();
    return () => {
        qc.invalidateQueries({ queryKey: eventKeys.all });
        qc.invalidateQueries({ queryKey: ['bookings'] });
    };
}

export function useCreateBooking() {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (v: { eventId: string; items: BookingItemInput[]; key: string }) =>
            bookingService.create({ eventId: v.eventId, items: v.items }, v.key),
        onSettled: invalidate,
    });
}

export function usePay() {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (v: { id: string; outcome: PaymentOutcome }) => bookingService.pay(v.id, v.outcome),
        onSettled: invalidate,
    });
}

export function useCancelBooking() {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (id: string) => bookingService.cancel(id),
        onSettled: invalidate,
    });
}
