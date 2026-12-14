import "./env.js";
import { createApp } from "./app.js";
import { pool } from "./db/client.js";
import { logger } from "./lib/logger.js";
import { startHoldSweeper } from "./modules/bookings/hold.sweeper.js";

const port = Number(process.env.API_PORT) || 3000;

const server = createApp().listen(port, () => {
    logger.info(`API listening on http://localhost:${port}`);
});

const stopSweeper = startHoldSweeper();

let shuttingDown = false;
function shutdown(signal: NodeJS.Signals) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "shutting down");

    server.close(async () => {
        await stopSweeper();
        await pool.end();
        logger.info("shutdown complete");
        process.exit(0);
    });

    setTimeout(() => {
        logger.error("forced shutdown after 10s");
        process.exit(1);
    }, 10_000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
