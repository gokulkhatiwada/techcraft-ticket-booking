import { db, type DB } from "./client.js";

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export type Executor = DB | Tx;

// multi-statement write should go through one transaction, roll back on any throw
export const withTransaction = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> =>
    db.transaction(fn, { isolationLevel: "read committed" });