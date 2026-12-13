import path from "path";
import express from "express";
import cors from "cors";
import { Pool } from "pg";
import "./env.js"

const app = express();
const port = Number(process.env.API_PORT) || 3000;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

app.use(cors({ origin: process.env.WEB_ORIGIN, credentials: true }));
app.use(express.json());


app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", db: "connected" });
  } catch (err) {
    console.error("Database connection error:", err);
    res.status(500).json({ status: "error", db: "disconnected" });
  }
});


app.listen(port, () => {
  console.log(`API listening on http://localhost:${port}`);
});
