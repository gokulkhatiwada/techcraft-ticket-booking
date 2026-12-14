import { randomUUID } from "crypto";
import { EVENT_ID, USERS } from "../src/db/seedData.js";

const API = process.env.API_URL ?? "http://localhost:3000/api";
const TOTAL = Number(process.env.TOTAL) || 2000;
const CONCURRENCY = Number(process.env.CONCURRENCY) || 100;
const TIER = process.env.TIER ?? "GA";

const latencies: number[] = [];
const statuses: Record<number, number> = {};
let next = 0;

async function one(i: number) {
    const started = performance.now();
    const res = await fetch(`${API}/bookings`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-User-Id": USERS[i % USERS.length].id,
            "Idempotency-Key": randomUUID(),
        },
        body: JSON.stringify({ eventId: EVENT_ID, items: [{ tier: TIER, quantity: 1 }] }),
    });
    await res.arrayBuffer();
    latencies.push(performance.now() - started);
    statuses[res.status] = (statuses[res.status] ?? 0) + 1;
}

async function worker() {
    while (next < TOTAL) await one(next++);
}

const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];

const t0 = performance.now();
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
const seconds = (performance.now() - t0) / 1000;

const sorted = latencies.sort((a, b) => a - b);
console.log(`POST /bookings  total=${TOTAL} concurrency=${CONCURRENCY} tier=${TIER}`);
console.log(`statuses        ${JSON.stringify(statuses)}`);
console.log(`throughput      ${(TOTAL / seconds).toFixed(0)} req/s over ${seconds.toFixed(1)} s`);
console.log(
    `latency ms      p50=${pct(sorted, 50).toFixed(1)} p95=${pct(sorted, 95).toFixed(1)} ` +
        `p99=${pct(sorted, 99).toFixed(1)} max=${sorted.at(-1)!.toFixed(1)}`,
);
