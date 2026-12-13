import { Router } from "express";
import type { Health } from "@techcraft/shared";
import { pool } from "../../db/client.js";

export const healthRouter = Router();

healthRouter.get("/", async (req, res) => {
    try {
        await pool.query("SELECT 1");
        const body: Health = { status: "ok", db: "connected" };
        res.json(body);
    } catch (err) {
        req.log.error({ err }, "health check: database unreachable");
        const body: Health = { status: "error", db: "disconnected" };
        res.status(503).json(body);
    }
});
