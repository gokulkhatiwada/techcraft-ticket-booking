import path from "path";
import { defineConfig } from "drizzle-kit";

const envPath = path.resolve(process.cwd(), "../../.env");

try { process.loadEnvFile(envPath); } catch(err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
    throw new Error(`DATABASE_URL is not set (looked in ${envPath})`);
}

export default defineConfig({
    dialect: "postgresql",
    schema: "./src/db/schema.ts",
    out: "./drizzle",
    dbCredentials: {
        url: databaseUrl
    },
    strict: true,
    verbose: true
});