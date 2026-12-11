import { http } from '../api/http';
import type {Health} from "@techcraft/shared";

export const healthService = {
    getHealth: (signal?: AbortSignal) =>
        http.get<Health>('/health', { signal }),

};
