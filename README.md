# TechCraft Ticket Booking

A concert ticket booking app (VIP $100, Front Row $50, GA $10) built as a pnpm + Turborepo monorepo.

Every ticket is its own Postgres row. A booking claims rows with `SELECT … FOR UPDATE SKIP LOCKED`
inside one short transaction, and a ticket has a single `booking_id` column, so one ticket can only
ever belong to one booking. Booking is two steps: a 5-minute **hold**, then a **simulated payment**
that confirms or releases it.

**Contents:** [Setup](#setup) · [Using the app](#using-the-app) · [API](#api) ·
[How double-booking is prevented](#how-double-booking-is-prevented) ·
[Booking lifecycle and idempotency](#booking-lifecycle-idempotency-and-failures) · [Tests](#tests) ·
[Performance](#performance-local) · [Scale and availability](#scale-performance-and-availability) ·
[Trade-offs and decisions](#trade-offs-and-decisions)

## Project structure

```
.
├── apps/
│   ├── api/          # Express 5 + TypeScript REST API (PostgreSQL via `pg`)
│   └── web/          # React 19 + Vite frontend (TanStack Query, axios)
├── packages/
│   └── shared/       # Shared TypeScript types (@techcraft/shared)
├── infra/
│   └── docker/       # docker-compose for the PostgreSQL database
├── turbo.json
└── pnpm-workspace.yaml
```

## Prerequisites

- **Node.js 24** (see `.nvmrc`; run `nvm use` if you use nvm). The API relies on `process.loadEnvFile`, which needs a recent Node version.
- **pnpm** (the version is pinned in `package.json` under `packageManager`; enable it with `corepack enable`)
- **Docker** with Docker Compose (for PostgreSQL)

## Setup

### 1. Install dependencies

```bash
nvm use
corepack enable
pnpm install
```

### 2. Configure environment variables

There are two env files:

**Root `.env`**: used by the API and the Postgres container.

```bash
cp .env.example .env
```

| Variable            | Description                                   | Example                                                     |
| ------------------- | --------------------------------------------- | ----------------------------------------------------------- |
| `API_PORT`          | Port the API listens on                       | `3000`                                                      |
| `WEB_ORIGIN`        | Frontend origin allowed by CORS               | `http://localhost:5173`                                     |
| `POSTGRES_USER`     | Database user created by the container        | `db_user`                                                   |
| `POSTGRES_PASSWORD` | Database password                             | `db_password`                                               |
| `POSTGRES_DB`       | Database name                                 | `ticket_booking`                                            |
| `DATABASE_URL`      | Connection string the API uses                | `postgres://db_user:db_password@localhost:5432/ticket_booking` |

`DATABASE_URL` must match the `POSTGRES_*` values. `WEB_ORIGIN` must match the URL the Vite dev server prints (by default `http://localhost:5173`).

**`apps/web/.env`**: used by the frontend (Vite only exposes variables prefixed with `VITE_`).

```bash
cp apps/web/.env.example apps/web/.env
```

| Variable       | Description          | Example                     |
| -------------- | -------------------- | --------------------------- |
| `VITE_API_URL` | Base URL of the API  | `http://localhost:3000/api` |

### 3. Start the database

```bash
pnpm db:up
```

This starts a `postgres:17-alpine` container (`techcraft-postgres`) on port `5432`. Data is persisted in `infra/docker/volume/postgresdata`.

Then create the tables and seed data (one concert, three tiers, 5,300 tickets, five mock users). This is safe to re-run:

```bash
pnpm db:setup
```

### 4. Run the apps

```bash
pnpm dev
```

Turborepo starts the API and the web app in parallel:

- API: http://localhost:3000
- Web: http://localhost:5173

Check the API and database connection:

```bash
curl http://localhost:3000/api/health
# {"status":"ok","db":"connected"}
```

## Scripts

Run these from the repository root.

| Command         | Description                                             |
| --------------- | ------------------------------------------------------- |
| `pnpm dev`      | Start all apps in watch mode                            |
| `pnpm build`    | Build all apps                                          |
| `pnpm db:up`    | Start the PostgreSQL container                          |
| `pnpm db:down`  | Stop the PostgreSQL container                           |
| `pnpm db:reset` | Stop the container, **delete all data**, and restart it |
| `pnpm db:setup` | Run migrations and seed (idempotent)                    |
| `pnpm test`     | Run the API test suite against Postgres (uses a separate `<db>_test` database) |
| `pnpm typecheck`| Type-check all packages                                 |
| `pnpm loadtest` | Fire booking requests at a running API, print p50/p95/p99 |

To run a single app, use a filter, for example `pnpm --filter api dev` or `pnpm --filter web dev`.

## Using the app

Open http://localhost:5173.

1. Pick a user in the header (users are mocked; the id is sent as `X-User-Id`).
2. Choose quantities per tier. Counts of remaining tickets refresh every 5 seconds.
3. **Reserve tickets** holds them for 5 minutes and opens checkout with a countdown.
4. **Pay (simulate success)** confirms the booking and shows the ticket labels. **Pay (simulate failure)** declines it and releases the tickets. **Cancel** releases them early.
5. **My bookings** lists your bookings and their status.

To see the race handling, open two browsers with different users and try to book the last tickets of a tier.

## API

All routes are under `/api`. Request and response shapes are zod schemas in `packages/shared`, used by both the API and the web app.

| Method and path              | Purpose                                      | Success             | Main errors |
| ---------------------------- | -------------------------------------------- | ------------------- | ----------- |
| `GET /health`                | Liveness and DB check                        | 200                 | 503 |
| `GET /users`                 | Mock users                                   | 200                 | — |
| `GET /events`, `/events/:id` | Event, tiers, prices, live remaining per tier | 200 (cached 1 s)   | 404 |
| `POST /bookings`             | Hold tickets across one or more tiers        | 201 new, 200 replay | 409 `SOLD_OUT`, 422 `VALIDATION`, 422 `IDEMPOTENCY_KEY_REUSED` |
| `POST /bookings/:id/payment` | Simulate payment, then confirm or release    | 200 `CONFIRMED`     | 402 `PAYMENT_FAILED`, 410 `HOLD_EXPIRED`, 409 `INVALID_STATE` |
| `DELETE /bookings/:id`       | Release a hold early                         | 200 `CANCELLED`     | 409 `INVALID_STATE` |
| `GET /bookings/:id`          | Booking with items and tickets               | 200                 | 404 |
| `GET /me/bookings`           | The caller's bookings                        | 200                 | — |

`POST /bookings` needs an `Idempotency-Key` header (a UUID made once per checkout attempt) and a body like `{ "eventId": "…", "items": [{ "tier": "VIP", "quantity": 2 }, { "tier": "GA", "quantity": 4 }] }`, with 1–10 tickets per tier. Payment takes `{ "outcome": "success" | "fail" | "random" }`.

Every error has one shape, and the UI switches on `code`, never on the message:

```json
{ "error": { "code": "SOLD_OUT", "message": "Only 3 VIP tickets left", "details": { "tier": "VIP", "available": 3 } } }
```

## How double-booking is prevented

### Data model

`tickets` is the source of truth: one row per sellable ticket (`VIP-0042`) with `status`, `booking_id` and `held_until`. The other tables are `bookings` (one checkout attempt), `booking_items` (price snapshot at booking time), `payments`, `ticket_tiers`, `events` and `users`. Money is integer cents; times are `timestamptz` in UTC.

Database constraints make impossible states unwritable, even if application code has a bug:

```sql
-- a ticket is either free, or owned by exactly one booking
CHECK ( (status = 'AVAILABLE' AND booking_id IS NULL     AND held_until IS NULL)
     OR (status = 'HELD'      AND booking_id IS NOT NULL AND held_until IS NOT NULL)
     OR (status = 'SOLD'      AND booking_id IS NOT NULL AND held_until IS NULL) )

UNIQUE (user_id, idempotency_key) ON bookings                -- idempotent booking
UNIQUE (booking_id) ON payments WHERE status = 'SUCCEEDED'   -- at most one successful payment
INDEX  (tier_id, id) ON tickets WHERE status <> 'SOLD'       -- fast claim
```

### The claim (`apps/api/src/modules/bookings/booking.repository.ts`)

One transaction per booking: insert the booking, then for each tier in a fixed order (VIP, FRONT_ROW, GA):

```sql
WITH picked AS (
  SELECT id FROM tickets
  WHERE tier_id = $tier
    AND (status = 'AVAILABLE' OR (status = 'HELD' AND held_until < now()))  -- reclaim expired holds
  ORDER BY id
  LIMIT $qty
  FOR UPDATE SKIP LOCKED
)
UPDATE tickets t
SET status = 'HELD', booking_id = $booking, held_until = now() + interval '5 minutes'
FROM picked WHERE t.id = picked.id
RETURNING t.id, t.label;
```

If any tier returns fewer rows than requested, the whole transaction rolls back and the API answers `409 SOLD_OUT`. A partial booking is never left behind.

Why it is safe:

1. `FOR UPDATE` row-locks each picked ticket; no other transaction can change it until this one commits or rolls back.
2. `SKIP LOCKED` makes a competing buyer pass over locked rows and take the next free ones, so two buyers never pick the same ticket and nobody waits on anyone else's rows.
3. The `UPDATE` only touches rows from its own locked set, so it cannot overwrite another booking.
4. The `CHECK` constraint is the backstop.
5. The fixed tier order means two multi-tier bookings cannot deadlock.

**Known edge:** near sell-out, `SKIP LOCKED` can answer "sold out" when the last free tickets are locked by a transaction that is about to roll back. That is a rare false negative, never an oversell, and a retry succeeds.

### Alternatives considered

| Approach | Why not chosen |
| -------- | -------------- |
| Counter row per tier (`available = available - n WHERE available >= n`) | Correct and simple, but every booking for a tier queues on one hot row, and tickets have no identity |
| `FOR UPDATE` without `SKIP LOCKED` | Buyers queue on the same rows; latency spikes at on-sale |
| Optimistic locking (version column) | Retry storms exactly when contention is highest |
| Redis `DECR` / Lua gate | Fast, but two stores to keep consistent. Kept as a scale-out option in front of Postgres |

## Booking lifecycle, idempotency and failures

```
            ┌── pay: success, hold still live ──► CONFIRMED  (tickets SOLD)
 PENDING ───┼── pay: declined ──────────────────► FAILED     (tickets released)
 (5-min     ├── hold runs out ──────────────────► EXPIRED    (tickets released)
  hold)     └── cancel ─────────────────────────► CANCELLED  (tickets released)
```

Every arrow is one conditional `UPDATE bookings … WHERE status = 'PENDING'`, so two events racing on the same booking (a payment and an expiry, say) cannot both win.

**Payment** (`apps/api/src/modules/payments/payment.service.ts`) calls the mock provider **outside** any transaction, so a slow payment never holds a row lock. Then:

- **Declined:** one transaction marks the booking FAILED, releases its tickets and records the payment → `402`.
- **Succeeded:** one transaction confirms the booking (only if the hold is still live) and marks its tickets SOLD → `200`.
- **Succeeded, but the hold ran out during the charge:** the booking is FAILED (`HOLD_EXPIRED_AFTER_PAYMENT`), the tickets are released and a refund is recorded → `410 { refunded: true }`.
- **Hold already expired before paying:** `410`, and the card is never charged.

**Hold expiry.** Expired holds are freed two ways: the claim query treats `HELD` rows past `held_until` as free (so stock is never stuck), and a sweeper (`hold.sweeper.ts`) marks lapsed bookings EXPIRED every 30 seconds. The sweeper takes `pg_try_advisory_xact_lock`, so with many API instances only one sweeps at a time.

**Idempotency.** Every write the client can retry is safe to retry:

| Endpoint | Key | On a repeat |
| -------- | --- | ----------- |
| `POST /bookings` | `Idempotency-Key` header | Unique index on `(user_id, key)`: returns the existing booking with `200`. Same key with a different body → `422 IDEMPOTENCY_KEY_REUSED` |
| `POST /bookings/:id/payment` | The booking id | A settled booking returns its result again; the provider is keyed by booking id, so it never charges twice |

| Situation | What happens |
| --------- | ------------ |
| Not enough tickets in a tier | Rollback, nothing held, `409` with the current count |
| Network drops after the hold commits | Client retries with the same key and gets the same booking |
| API crashes mid-transaction | Postgres rolls back and releases the locks; a retry is safe |
| User closes the tab while holding | Tickets are freed after 5 minutes |

## Tests

```bash
pnpm db:up && pnpm test
```

32 Vitest tests run against the real Postgres in Docker (a separate `<db>_test` database is created and migrated per run):

| Area | What is proven |
| ---- | -------------- |
| Race for the last tickets | 100 parallel buyers for 10 VIP: exactly 10 win, 90 get `409`, no ticket has two owners |
| All-or-nothing | 3 VIP + 10 GA when GA has 2 → `409`, VIP count unchanged |
| Mixed load | Many parallel multi-tier bookings never oversell and never deadlock |
| Idempotency | Same key twice → one booking; 20 parallel requests with one key → one booking; reused key with a new body → `422` |
| Payment | Success, failure, expired hold (never charged), payment after expiry (refunded), 5 parallel payments → one charge |
| Hold sweeper | Expires lapsed holds, leaves live ones, never frees tickets another buyer reclaimed, parallel sweeps expire each booking once |
| Validation | Quantity 0 or 11, unknown tier, missing headers → `422` |

## Performance (local)

`pnpm loadtest` sends `POST /bookings` (1 GA ticket each, a fresh idempotency key per request) to a running API. These are laptop numbers, not production figures. The load generator, the API and Postgres all ran on the same machine and competed for the same CPU.

**Test machine**

| Item | Value |
| ---- | ----- |
| Device | MacBook Air, Apple M4: 10 cores (4 performance + 6 efficiency) |
| Memory | 16 GB |
| OS | macOS 27.2.1 |
| Node.js | 24.24.0 |
| API | One process (`node --import tsx src/index.ts`), `LOG_LEVEL=warn`, `DB_POOL_MAX=20`, hold sweeper running |

**Postgres (Docker)**

| Item | Value |
| ---- | ----- |
| Image | `postgres:17-alpine` (PostgreSQL 17.12, aarch64), from `infra/docker/docker-compose.yml` |
| Docker | Docker Desktop 29.10.1; Linux VM with 10 CPUs and ~7.7 GiB memory |
| Container limits | None (no CPU or memory limit set; `/dev/shm` 64 MB) |
| Storage | Bind mount to `infra/docker/volume/postgresdata` on the Mac's SSD |
| Settings | Image defaults: `max_connections` 100, `shared_buffers` 128MB, `work_mem` 4MB, `effective_cache_size` 4GB, `fsync` on, `synchronous_commit` on (no tuning) |
| Data | Seeded inventory: VIP 100, Front Row 200, GA 5,000 tickets |

**Results**


| Requests | In flight | Result | Throughput | p50 | p95 | p99 |
| -------- | --------- | ------ | ---------- | --- | --- | --- |
| 2,000 | 100 | all 201 | ~1,400 req/s | 66 ms | 93 ms | 151 ms |
| 3,000 | 200 | all 201 | ~1,470 req/s | 132 ms | 151 ms | 175 ms |

## Scale, performance and availability

> The full plan is in [SCALING.md](SCALING.md): real authentication (JWT in secure cookies instead of the demo's `X-User-Id` header), the request path step by step, live counts pushed over SSE/WebSocket instead of polling, read and write scaling, on-sale spikes, failover, observability and a staged growth path. This section is the summary.

Not deployed; this is how the same code would run at the target scale. Reads are served from caches close to the user, and only booking writes travel to one strongly consistent Postgres primary.

### 1M DAU, 50k concurrent users

| Item | Estimate |
| ---- | -------- |
| Availability reads at peak | ~10,000 req/s (50k users polling every 5 s), absorbed by a CDN caching `GET /events/:id` for 1 s |
| Booking writes, steady | ~1–2 per second (10% of DAU book once a day) |
| Booking writes, on-sale burst | Design for ~1,000 per second |
| Booking transaction | ~5–20 ms (a few indexed statements) |

- **Frontend:** static build on a CDN.
- **API:** stateless containers behind a load balancer across 3 availability zones, autoscaled. The sweeper is safe on every instance because of the advisory lock.
- **Database:** one Postgres primary (Aurora / RDS Multi-AZ) for writes, read replicas for availability and history, PgBouncer / RDS Proxy so thousands of workers share a few hundred connections.
- **Contention:** `SKIP LOCKED` spreads buyers over thousands of ticket rows instead of one counter row.
- **On-sale spikes:** a virtual waiting room caps how many users reach checkout at once; per-user and per-IP rate limits stop bots.
- **Beyond one primary:** shard by `event_id` (a booking never spans events), or put a Redis counter in front to reject obvious sold-out requests before they reach Postgres.

### Booking p95 under 500 ms

| Step | Budget |
| ---- | ------ |
| User to nearest edge and regional API | 20–60 ms |
| Regional API to the DB primary | 0–200 ms (same region for most users, one cross-region hop for the rest) |
| Booking transaction | 5–20 ms (indexed claim, never waits on locks) |
| Validation, serialisation, logging | < 10 ms |
| **Worst case** | **~290 ms** |

What keeps it there: no external call inside the transaction (payment is a separate request), `SKIP LOCKED` instead of lock waits, a partial index on claimable tickets, pooled connections, and each event's primary placed near its venue.

### 99.99% availability (~52 minutes a year)

| Failure | Protection and recovery |
| ------- | ----------------------- |
| API instance dies | Several instances over 3 AZs; health checks remove it in seconds |
| Availability zone down | Multi-AZ database fails over in ~30–60 s |
| Region down | API in 2+ regions; Aurora Global Database replica promoted in ~1 min; global DNS moves traffic |
| Database briefly unreachable | Event page served from CDN cache; bookings return a clear retry, and idempotency makes retries safe |
| Bad deploy | Blue/green or rolling deploys with automatic rollback on error rate |
| Overload | Waiting room, rate limits, autoscaling: degrade by queueing, not by falling over |

### Global users

Prices are stored and shown as integer USD cents. Timestamps are stored in UTC; the UI shows the event in the viewer's local time and in the venue's time zone.

## Trade-offs and decisions

| Decision | Why |
| -------- | --- |
| One row per ticket + `SKIP LOCKED` | Correctness lives in the database; contention is spread over many rows instead of one counter |
| Hold, then pay | A slow payment never holds a database lock, and an abandoned checkout frees its tickets after 5 minutes |
| Tickets identified (`VIP-0042`) but not seat-picked | Makes "the same ticket" literal without building a seat map |
| Max 10 tickets per tier per booking | Stops one request draining a tier |
| Inventory: VIP 100, Front Row 200, GA 5,000 | The brief gives no numbers; configurable in `seedData.ts` |
| One shared zod contract (`packages/shared`) | API and UI cannot drift apart |
| Plain UI, no component library | The brief asks for clean and functional, not fancy |

Out of scope: auth, real payments, multi-region deployment (described above, not built), seat maps, refunds after confirmation and admin screens.

## Troubleshooting

- **`/api/health` returns `db: "disconnected"`**: check that the container is running (`docker ps`) and that `DATABASE_URL` matches the `POSTGRES_*` values in `.env`.
- **CORS errors in the browser**: make sure `WEB_ORIGIN` in `.env` matches the exact origin of the web app, including the port.
- **Changed `POSTGRES_*` values have no effect**: Postgres only reads them when the data directory is first created. Run `pnpm db:reset` (this deletes existing data).
- **`relation "…" does not exist`** or an empty event page: run `pnpm db:setup`.
