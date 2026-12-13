import { asc, eq } from "drizzle-orm";
import { db } from "../../db/client.js";
import type { Executor } from "../../db/transaction.js";
import { users } from "../../db/schema.js";

const columns = { id: users.id, name: users.name, country: users.country };

export const listUsers = (ex: Executor = db) =>
    ex.select(columns).from(users).orderBy(asc(users.name));

export const findUserById = async (id: string, ex: Executor = db) => {
    const [row] = await ex.select(columns).from(users).where(eq(users.id, id)).limit(1);
    return row;
};