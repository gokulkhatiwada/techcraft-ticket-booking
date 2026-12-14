import { isAxiosError } from 'axios';
import { ApiError, type ErrorCode } from '@techcraft/shared';

export type AppError = {
    code: ErrorCode | 'NETWORK';
    message: string;
    details?: Record<string, unknown>;
};

export function toAppError(err: unknown): AppError {
    if (isAxiosError(err)) {
        const parsed = ApiError.safeParse(err.response?.data);
        if (parsed.success) return parsed.data.error as AppError;
        if (!err.response) return { code: 'NETWORK', message: 'Cannot reach the server. Please try again.' };
    }
    return { code: 'INTERNAL', message: 'Something went wrong. Please try again.' };
}
