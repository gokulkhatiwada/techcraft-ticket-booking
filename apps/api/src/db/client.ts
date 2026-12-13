import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema.js";
import { logger } from "../lib/logger.js";

export const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: Number(process.env.DB_POOL_MAX) || 10,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
});


pool.on("error", (err) => {
    logger.error({ err }, "idle database client error");
});

export const db = drizzle({ client: pool, schema });
export type DB = typeof db;
