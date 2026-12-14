import axios from 'axios';
import { USER_ID_HEADER } from '@techcraft/shared';

export const apiClient = axios.create({
    baseURL: import.meta.env.VITE_API_URL || 'http://localhost:3000/api',
    timeout: 10000,
    headers: { 'Content-Type': 'application/json' },
});

// the mock user picked in the header travels on every request
let currentUserId: string | null = null;
export const setCurrentUser = (id: string | null) => {
    currentUserId = id;
};

apiClient.interceptors.request.use((config) => {
    if (currentUserId) config.headers.set(USER_ID_HEADER, currentUserId);
    return config;
});
