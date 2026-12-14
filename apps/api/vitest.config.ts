import { fileURLToPath } from "url";
import { defineConfig } from "vitest/config";


try { process.loadEnvFile(fileURLToPath(new URL("../../.env", import.meta.url))); } catch {}

const url = new URL(process.env.DATABASE_URL!);
url.pathname = `${url.pathname}_test`;
process.env.DATABASE_URL = url.toString();
process.env.LOG_LEVEL = "silent";
process.env.NODE_ENV = "test";
process.env.DB_POOL_MAX = "40";
process.env.PAYMENT_DELAY_MS = "0";

export default defineConfig({
    test: {
        environment: "node",
        include: ["tests/**/*.test.ts"],
        globalSetup: ["./tests/globalSetup.ts"],
        setupFiles: ["./tests/setup.ts"],
        fileParallelism: false,
        testTimeout: 30_000,
        hookTimeout: 30_000,
    },
});