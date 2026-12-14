export const healthKeys = {
    detail: ['health'] as const,
};

export const userKeys = {
    all: ['users'] as const,
};

export const eventKeys = {
    all: ['events'] as const,
    detail: (id: string) => ['events', id] as const,
};

export const bookingKeys = {
    mine: (userId: string) => ['bookings', 'mine', userId] as const,
};
