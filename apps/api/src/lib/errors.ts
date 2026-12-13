import { ERROR_STATUS, type ErrorCode } from "@techcraft/shared";

export class AppError extends Error {
    readonly status: number;
    constructor(
        readonly code: ErrorCode,
        message: string,
        readonly details?: Record<string, unknown>,
    ) {
        super(message);
        this.status = ERROR_STATUS[code];
    }
}

export const notFound = (what: string) => new AppError("NOT_FOUND", `${what} not found`);
