import path from "path";
import { Client, Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

export default async function setup() {
    const testUrl = new URL(process.env.DATABASE_URL!);
    const dbName = testUrl.pathname.slice(1);

    // check for test db ending in _test
    if (!dbName.endsWith("_test")) throw new Error(`Refusing to reset non-test database "${dbName}"`);

    const adminUrl = new URL(testUrl);
    adminUrl.pathname = "/postgres";
    const admin = new Client({ connectionString: adminUrl.toString() });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${dbName}"`);
    await admin.end();

    // tests run against the real schema and constraints
    const pool = new Pool({ connectionString: testUrl.toString() });
    await migrate(drizzle({ client: pool }), {
        migrationsFolder: path.resolve(import.meta.dirname, "../drizzle"),
    });
    await pool.end();
}