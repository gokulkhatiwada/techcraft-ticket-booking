# TechCraft Ticket Booking

A ticket booking app built as a pnpm + Turborepo monorepo.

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

To run a single app, use a filter, for example `pnpm --filter api dev` or `pnpm --filter web dev`.

## Troubleshooting

- **`/api/health` returns `db: "disconnected"`**: check that the container is running (`docker ps`) and that `DATABASE_URL` matches the `POSTGRES_*` values in `.env`.
- **CORS errors in the browser**: make sure `WEB_ORIGIN` in `.env` matches the exact origin of the web app, including the port.
- **Changed `POSTGRES_*` values have no effect**: Postgres only reads them when the data directory is first created. Run `pnpm db:reset` (this deletes existing data).
