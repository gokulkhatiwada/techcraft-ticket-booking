# Scaling plan

How this system would run as a real product at the brief's targets: **~1M daily active users,
~50k concurrent users at peak, booking p95 under 500 ms, and 99.99% availability**. None of this
is deployed. The core booking logic (the claim query, the constraints, idempotency and the booking
state machine) stays exactly as it is in this repo; what changes is identity, how live counts reach
the browser, and where and how many copies of each piece run.

- [1. Starting point](#1-starting-point)
- [2. Identity and authentication](#2-identity-and-authentication)
- [3. Where the load is](#3-where-the-load-is)
- [4. Target architecture, step by step](#4-target-architecture-step-by-step)
- [5. Live availability: push instead of polling](#5-live-availability-push-instead-of-polling)
- [6. Scaling reads](#6-scaling-reads)
- [7. Scaling booking writes](#7-scaling-booking-writes)
- [8. On-sale spikes](#8-on-sale-spikes)
- [9. Global users and latency](#9-global-users-and-latency)
- [10. Availability (99.99%)](#10-availability-9999)
- [11. Observability](#11-observability)
- [12. Growth path](#12-growth-path)
- [13. What would change in the code](#13-what-would-change-in-the-code)
- [Scope of this plan](#scope-of-this-plan)

## 1. Starting point

What already exists and makes scaling straightforward:

| Property | Where it is in the code | Why it matters at scale |
| -------- | ----------------------- | ----------------------- |
| Stateless API | No server-side sessions; every request carries who the user is | Any instance can serve any request, so instances can be added or removed freely |
| Correctness in Postgres, not in app memory | `claimTickets` (`FOR UPDATE SKIP LOCKED`), `CHECK` constraints, unique indexes | Running 2 or 200 API instances gives the same guarantees; no app-level locks to coordinate |
| Contention spread over many rows | One row per ticket, `SKIP LOCKED` | Concurrent buyers take different rows instead of queueing on one counter row |
| Short transactions, no external calls inside | Payment provider is called outside any transaction | Row locks are held for milliseconds, not for the length of a payment |
| Idempotent writes | `Idempotency-Key` on bookings (unique per user); booking id as the payment key | Clients and load balancers can retry safely after timeouts and failovers |
| Cacheable reads | `GET /events/:id` sends `Cache-Control: public, max-age=1, stale-while-revalidate=5` | A CDN can absorb the initial page loads |
| Expiry that works without a job | Claim query reclaims lapsed holds; sweeper is guarded by `pg_try_advisory_xact_lock` | The sweeper can run on every instance; only one actually sweeps |

Measured on a laptop (`pnpm loadtest`, API and Postgres on one machine): ~1,400 bookings per second
with p95 of 93–151 ms. One instance is not the plan, but it shows the booking transaction itself is
cheap.

## 2. Identity and authentication

The assignment says users can be mocked, so the demo sends the user id in an `X-User-Id` header.
That is only a stand-in: anyone could send any id. A real deployment replaces it like this:

1. **Sign-in is handled by an identity provider** (Auth0, Cognito, Keycloak or an in-house auth
   service), with email/password, social login or SSO. The booking service never sees passwords.
2. **The browser holds a session in a secure cookie.** After sign-in the user gets either:
   - a short-lived **JWT access token** (about 15 minutes) plus a refresh token, both in `HttpOnly`,
     `Secure`, `SameSite=Lax` cookies so page scripts cannot read them, or
   - an opaque session id cookie, if instant revocation matters more than statelessness.
   Mobile apps send the same JWT in an `Authorization: Bearer` header instead of a cookie.
3. **The API verifies the token on every request without a database call.** It checks the JWT
   signature against the provider's public keys (JWKS, cached in memory), the expiry, issuer and
   audience. The user id comes from the token's `sub` claim. This keeps the API stateless, so it
   still scales by adding instances.
4. **The middleware is the only thing that changes.** Today `requireUser` reads `X-User-Id`; in
   production it reads the verified `sub`. Everything after it (`res.locals.userId`, ownership checks
   on bookings, idempotency keys unique per user) works unchanged.
5. **Cookie-based auth needs CSRF protection** on writes: `SameSite` cookies plus an anti-CSRF token
   or a check of the `Origin` header on `POST` and `DELETE`.
6. **Per-user limits use the verified identity.** Rate limits and the "max tickets per user per
   event" rule are keyed by the token's user id, which a client cannot forge, plus IP for anonymous
   traffic.
7. **WebSocket connections authenticate the same way.** The cookie is sent on the upgrade request
   (or a short-lived ticket is passed when connecting); the gateway verifies it once per connection.

## 3. Where the load is

Estimates for the brief's numbers. They are assumptions for sizing, not measurements.

| Traffic | Estimate | Reasoning |
| ------- | -------- | --------- |
| Open live connections at peak | ~50,000 | One WebSocket (or SSE stream) per user on an event page |
| Availability updates pushed | A few per second per event, fanned out to every viewer | Counts change only when a booking, payment, cancel or expiry happens; updates are batched (section 5) |
| Initial page loads | Bursty, served from CDN | Static React build plus one cached `GET /events/:id` |
| Booking holds, steady | ~1–2 per second | ~10% of 1M DAU book once a day ≈ 100k bookings/day |
| Booking holds, on-sale burst | Design for ~1,000 per second | A large share of 50k users click in the first seconds |
| Payments | ≤ holds | One per hold, at most |
| Booking transaction cost | ~5–20 ms | 3–5 indexed statements on the primary |

The shape matters more than the totals: **reading availability is most of the traffic and can be a
second stale; booking writes are few but must be strongly consistent.** So the plan is to push
reads as far from the database as possible and keep the write path short and in one place.

## 4. Target architecture, step by step

How a user's requests travel through the production system:

1. **The user opens the site.** DNS sends them to the nearest CDN edge (CloudFront or similar),
   which serves the static React app from its cache. Nothing reaches the servers.
2. **The page asks for the event.** `GET /events/:id` also goes through the CDN, which caches it for
   1 second. Thousands of users opening the page together cause about one request per edge location
   per second to reach the API.
3. **The page opens a live connection** to the realtime gateway (WebSocket or SSE) and subscribes to
   that event's channel. From then on, new counts are pushed to it (section 5).
4. **The edge checks traffic before it reaches the API.** A web application firewall and rate limits
   drop abusive traffic. During an on-sale, a virtual waiting room admits users to checkout at a
   controlled rate (section 8).
5. **Global load balancing picks a region.** Global Accelerator or latency-based DNS routes the user
   to the nearest healthy region. There are at least two regions; one holds the database primary.
6. **A regional load balancer picks an API instance.** API containers (ECS/Fargate or Kubernetes)
   run in three availability zones and autoscale on CPU and request count. The instance verifies the
   user's token (section 2).
7. **Reads go to a read replica in the same region.** "My bookings" and any uncached event reads use
   a local replica, so they are fast everywhere and never load the primary.
8. **Booking writes go to the primary.** `POST /bookings`, payment and cancel go through a
   connection pooler (PgBouncer or RDS Proxy) to the single Postgres primary (Aurora PostgreSQL,
   Multi-AZ). That is where row locks decide who gets each ticket. Users in the other region pay one
   cross-region round trip for this.
9. **Payment is a separate step.** The API calls the payment provider outside any database
   transaction, then confirms or releases the hold in one short transaction.
10. **Every committed change is published.** After a booking, payment, cancel or expiry commits, the
    new counts for that event are published to the realtime layer, which pushes them to every
    connected viewer of that event.
11. **The database is copied continuously.** A synchronous standby in another availability zone
    takes over within about a minute if the primary's zone fails. An asynchronous global replica in
    the second region can be promoted if the whole primary region fails.

## 5. Live availability: push instead of polling

 The demo UI asks for counts every
5 seconds, which means ~10,000 requests per second from 50k users even when nothing has changed,
and counts that can be up to 5 seconds old. With a push channel the server sends counts only when
they change, and users see them within about a second.

### WebSocket or Server-Sent Events

| Option | Fit |
| ------ | --- |
| **Server-Sent Events (SSE)** | One-way, server to browser, which is all live counts need. Plain HTTP, reconnects automatically, works through most proxies and load balancers. Preferred for counts. |
| **WebSocket** | Two-way. Worth it if the page later needs to send messages back (for example a live queue position or seat selection). Slightly more work: sticky upgrades, custom reconnect logic. |
| **Managed service** | AWS API Gateway WebSockets, Ably, Pusher or similar. Removes the job of running connection servers, at a per-message cost. |

Either way the design is the same:

1. **A realtime gateway holds the connections.** A separate, stateless service (Node is fine)
   accepts WebSocket/SSE connections, checks the user's token once, and subscribes the connection
   to a channel per event, such as `event:<id>:availability`. One instance can hold tens of
   thousands of idle connections, so a handful of instances per region covers 50k users with
   headroom.
2. **The booking API publishes after commit.** When a booking, payment, cancel or expiry commits,
   the API publishes "event X changed" to a pub/sub bus (Redis Pub/Sub, NATS or SNS). 
3. **Updates are batched per event.** During an on-sale, counts change hundreds of times a second.
   The gateway (or one publisher per event) sends at most one update per event every 500 ms to 1 s,
   carrying the latest counts, not every change. A user sees the count fall smoothly, and the
   message rate stays fixed however many bookings happen.
4. **Each update carries the full counts and a version.** Clients replace what they have instead
   of applying deltas, so a missed or reordered message cannot leave a wrong number on screen.
5. **The first state comes from the cached HTTP response.** The page renders from
   `GET /events/:id` (served by the CDN) and then switches to pushed updates, so the database is not
   hit once per new connection.
6. **Reconnects are spread out.** If a gateway instance dies, its clients reconnect with random
   back-off (jitter) to other instances and fetch the latest counts once, so a failure does not turn
   into a wave of 50k simultaneous requests.
7. **Polling stays as the fallback.** If a browser or network blocks WebSockets/SSE, the client falls
   back to polling the cached endpoint every few seconds. The CDN keeps that cheap.

Trade-offs to accept: long-lived connections cannot be cached by a CDN, need load balancers that
support them (with idle timeouts set high), and make deploys slightly more careful (drain
connections gradually). For 50k users these are well understood and much cheaper than polling.

The count shown on screen is still only a guide. Whether a user actually gets a ticket is always
decided by the claim on the primary; the worst case of a slightly old count is a `409 SOLD_OUT` with
the real number.

## 6. Scaling reads

1. **CDN for the first load.** `GET /events/:id` is already marked `public, max-age=1,
   stale-while-revalidate=5`, so the CDN serves initial page loads and the polling fallback.
2. **Push for live updates** (section 5) instead of repeated reads.
3. **Read replicas per region** for "my bookings", booking details and any uncached event reads.
   Replica lag of a second or two is fine for these.
4. **Cheaper counts if needed.** Today the remaining count is a filtered `count` over each tier's
   ticket rows, which is fine at thousands of tickets per tier. At very large inventories, keep a
   per-tier counter table updated in the same transaction as the claim, and read that instead. The
   same numbers feed the push updates.

## 7. Scaling booking writes

All holds, payments and cancellations go to the Postgres primary, because that is where row locks
decide who gets each ticket.

### API tier

- Stateless containers spread over 3 availability zones, autoscaled on CPU and request count.
- Keep-alive connections from load balancer to API and from API to the database.
- Request timeouts below the client's, so a stuck request fails fast and the idempotent retry takes
  over.

### Connections

Thousands of API workers cannot each hold their own Postgres connections. Put **PgBouncer (or RDS
Proxy) in transaction mode** in front of the primary so a few hundred real connections are shared.
The code is compatible with transaction pooling: every write is one transaction, and the sweeper's
lock is transaction-scoped (`pg_try_advisory_xact_lock`), not session-scoped, so it never leaks
across pooled connections.

### The primary

- One booking is ~5–20 ms of database work on a handful of indexed statements. A single well-sized
  primary handles thousands of these per second; the steady load (~1–2 per second) is far below
  that, and the on-sale target (~1,000 per second) is within it.
- `SKIP LOCKED` means throughput is limited by CPU and I/O, not by buyers waiting on each other's
  locks. The partial index `tickets (tier_id, id) WHERE status <> 'SOLD'` keeps the claim scan small
  as tickets sell.
- Payment never runs inside a transaction, so slow payments do not consume database capacity.

### Contention near sell-out

When a tier is almost gone, many claims race for the same few rows. `SKIP LOCKED` makes losers
fail fast with `409` instead of queueing. A rare false "sold out" is possible when the last tickets
are locked by a transaction that then rolls back; the UI offers a retry. That is the right
direction to fail: never an oversell.

### Background work

- The hold sweeper runs on every instance every 30 s but only one wins the advisory lock; it
  expires bookings in batches of 500 with `SKIP LOCKED`, so it never blocks a buyer. Each sweep that
  frees tickets also publishes an availability update.
- As volume grows, old `EXPIRED`/`FAILED`/`CANCELLED` bookings can be archived or the `bookings`
  table partitioned by month, so hot indexes stay small.

## 8. On-sale spikes

The hardest moment is a popular on-sale: tens of thousands of users clicking at the same second.

1. **Virtual waiting room at the edge.** Users get a place in a queue and are admitted to checkout
   at a rate the primary can serve (for example a few hundred per second). Admission is a signed,
   short-lived token tied to the user's id; the API rejects bookings without one. The queue position
   is pushed over the same live connection.
2. **Rate limits per user and per IP.** Keyed by the verified user id from the token, so they cannot
   be bypassed by changing a header. They stop bots and scripts from draining tiers; the per-booking
   cap (10 per tier) is already enforced, and a per-user cap per event can be added.
3. **Bot protection.** A challenge (CAPTCHA or proof-of-work) at the waiting room, and account
   checks such as verified email, before a user can join an on-sale.
4. **Sold-out gate in front of Postgres.** A Redis counter per tier (decremented on hold,
   incremented on release) rejects requests for an obviously sold-out tier before they reach the
   database. Postgres stays the source of truth; the counter only filters.
5. **Pre-warmed capacity.** Scale API instances, realtime gateways and the database up before a
   known on-sale instead of waiting for autoscaling.
6. **Graceful degradation.** If booking is overloaded, browsing and counts keep working from the CDN
   and the push channel; booking returns a clear "try again" and idempotency makes the retry safe.

## 9. Global users and latency

### p95 under 500 ms for booking

| Step | Budget |
| ---- | ------ |
| User to nearest edge and regional API | 20–60 ms |
| Token verification (signature check, keys cached in memory) | < 1 ms |
| Regional API to the database primary | 0–200 ms (zero for users in the primary's region, one cross-region round trip for others) |
| Booking transaction | 5–20 ms |
| Validation, serialisation, logging | < 10 ms |
| **Worst case** | **~290 ms**, leaving headroom under 500 ms |

What keeps it there:

- **No external calls inside the transaction.** Payment is a separate request.
- **No lock waits.** `SKIP LOCKED` instead of queueing.
- **No database lookup for identity.** JWTs are verified locally.
- **Few round trips.** The claim is one statement per tier inside one transaction. If a region is
  far from the primary, the next step is to wrap the whole hold in a single database function so it
  costs one round trip instead of several.
- **Place each event's primary near its venue**, where most of its buyers are.
- **Pooled, kept-alive connections** so no request pays for a TLS or Postgres handshake.

### Single currency, many time zones

Prices are integer USD cents end to end, so there is no rounding or currency conversion. Timestamps
are `timestamptz` in UTC; the UI shows the viewer's local time and the venue's time zone.

## 10. Availability (99.99%)

99.99% allows about 52 minutes of downtime a year, or 4.3 minutes a month. Every failure has to
recover automatically.

| Failure | Protection | Recovery |
| ------- | ---------- | -------- |
| API instance crashes | Several instances per AZ, health checks on `/api/health` | Load balancer stops routing to it within seconds; in-flight transactions roll back and release their locks |
| Realtime gateway instance crashes | Several instances per region | Clients reconnect with jitter to another instance and fetch the latest counts once |
| Availability zone down | API, gateways and a synchronous database standby in other AZs | Multi-AZ failover in ~30–60 s |
| Region down | API deployed in a second region; Aurora Global Database replica there | Promote the replica (~1 min) and move traffic with global DNS / Global Accelerator |
| Database briefly unreachable | Event page served from CDN cache; live counts pause | Bookings return a clear retry; idempotency keys make retries safe once the database is back |
| Pub/sub bus down | Updates stop, nothing else breaks | Clients fall back to polling the cached endpoint; the outbox replays missed updates when the bus returns |
| Identity provider down | Already-issued tokens keep working until they expire, because verification is local | New sign-ins wait; existing users can still book |
| Bad deploy | Blue/green or rolling deploys, automatic rollback on error rate | Previous version back in minutes |
| Overload | Waiting room, rate limits, autoscaling | The system queues users instead of falling over |
| Payment provider slow or down | Provider is called outside transactions with a timeout | Holds expire on their own after 5 minutes; no tickets are stuck |

Why the code holds up during failovers:

- A request that dies mid-transaction is rolled back by Postgres, so a crash never leaves a
  half-booked state.
- Clients retry with the same idempotency key, so a timeout during failover never creates a second
  booking or a second charge.
- Hold expiry does not depend on the sweeper being alive: the claim query reclaims lapsed holds by
  itself.

## 11. Observability

Needed to keep the targets honest:

- **Metrics:** booking p50/p95/p99, `409 SOLD_OUT` rate per tier, payment success rate, expired
  holds per minute, database connections in use, lock waits, replica lag, open realtime
  connections, push delay (commit to client), auth failures.
- **Logs:** already structured JSON (pino) with a request id on every line, returned to the client
  as `X-Request-Id`, so a user's report can be traced to one request. In production each line also
  carries the user id from the token.
- **Tracing:** OpenTelemetry spans around token verification, the claim transaction and the payment
  call.
- **Alerts:** p95 above 400 ms, error rate above a threshold, replica lag above a few seconds, push
  delay above a few seconds, failover events.
- **Load tests before on-sales:** `pnpm loadtest` locally; a k6 or similar run against staging at
  the expected on-sale rate, including 50k open live connections.

## 12. Growth path

Scale in steps, each one only when measurements say it is needed:

| Stage | Change | Trigger |
| ----- | ------ | ------- |
| 1 | Real auth (identity provider, JWT in secure cookies); several API instances behind a load balancer; managed Postgres Multi-AZ | Going to production |
| 2 | CDN in front of the app and event reads; read replicas for history | Read traffic grows |
| 3 | Realtime gateway with SSE/WebSocket push; polling kept as fallback | Polling traffic or stale counts become a problem |
| 4 | PgBouncer / RDS Proxy | Connection count approaches database limits |
| 5 | Waiting room, rate limits and bot protection | First large on-sale |
| 6 | Second region with a global database replica | Availability target or users far from the primary region |
| 7 | Redis sold-out gate in front of the claim | Sold-out traffic dominates the primary at on-sales |
| 8 | **Shard by `event_id`** | One primary can no longer carry the write load. Each event lives on one shard, so a booking never spans shards and the locking design is unchanged. A small routing table maps event to shard. |

## 13. What would change in the code

| Area | Change |
| ---- | ------ |
| Identity | `requireUser` verifies a JWT (cookie or `Authorization` header) instead of reading `X-User-Id`; CSRF check on writes; the web app signs in through the identity provider instead of the user picker |
| Live counts | Publish an availability update after each booking, payment, cancel and expiry commit (via an outbox); the web app subscribes over SSE/WebSocket and keeps polling only as a fallback |
| Reads | A read-only database client for `GET /events/:id` and `GET /me/bookings` |
| Edge controls | Waiting-room admission token checked on `POST /bookings`; rate-limit middleware keyed by user id |
| Configuration | Database URL pointing at the pooler, replica URL, pool size, `HOLD_SWEEP_INTERVAL_MS` |
| **Unchanged** | The claim query, the constraints, the payment flow, idempotency and the booking state machine. These are what guarantee no double-booking, and they work the same with one API instance or hundreds. |

## Scope of this plan

This plan is about correctness, performance and availability only. It does **not** take into
account:

- **Cost.** No cost estimates or cost optimisation were done: instance sizes, number of regions,
  replica count, managed services (Aurora, CDN, managed WebSocket/pub-sub) and on-sale over-provisioning
  were chosen for the targets, not for price. Cheaper options (fewer regions, self-hosted
  components, reserved or spot capacity, scaling down between on-sales) would need a separate review.
- **Resource availability.** It assumes the chosen cloud services, instance types and capacity are
  available in the needed regions and within account quotas when required. Regional service
  availability, capacity limits and quota increases were not checked.
