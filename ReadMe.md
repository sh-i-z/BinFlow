# BinFlow

BinFlow is a full-stack smart waste-collection prototype built with **React + Leaflet**, **Express + TypeScript**, **PostgreSQL**, and **H3**. It visualizes live bin fill levels on a map, groups bins into hexagonal zones, simulates varied per-bin fill rates, plans capacity-constrained multi-truck routes, and compares BinFlow against a nearest-first baseline using live database data.

## What Works Today

- **Landing Page (`#/`)**: minimal editorial overview (no app sidebar) with an **Open BinFlow** button leading to `#/overview`, how it works, comparison vs fixed collection, live backend snapshot, tech stack, and simulated-data disclaimer.
- **Live Overview Dashboard (`#/overview`)**:
  - Live bins, trucks, H3 resolution, priority thresholds, and simulation speeds loaded from PostgreSQL (`GET /config`, `/bins`, `/fleet/trucks`, `/simulation/status`).
  - Priority filtering (`Low`, `Medium`, `High`, `Critical`), search, top-15 dispatch queue, critical-alerts popover, and system-status/refresh popover.
  - H3 hexagonal zone overlay using the same resolution (`8` by default, configured in `app_config`) across backend and frontend.
  - **Multi-truck Route Card**: compact switcher (`Truck 1 of N`) with left/right arrows based on the live truck count. Each truck independently supports **Generate route**, **Start**, **Pause**, **Continue**, **Speed**, and **Clear**, returning to its own depot when finished or full. Switching trucks does **not** reset another truck's progress, and multiple trucks can move in parallel.
  - **City Simulation Controls**: pause, resume, speed cycle, and explicit **Reset** (runs only when clicked; never deletes bins or trucks).
- **Live Fleet Page (`#/fleet`)**: displays real PostgreSQL trucks, capacities, depots, shift usage, assigned bins, and round totals computed by the shared multi-truck planner (`GET /fleet/trucks`). Start/Pause buttons persist truck status via `PATCH /trucks/:id`.
- **Live Routes Page (`#/routes`)**: compares the nearest-first baseline against BinFlow on the **same** live bins, trucks, depots, capacity limits, and fuel assumptions (`GET /analytics/optimization`). Shows real distance, fleet time, estimated fuel cost, rounds, utilization, workload balance, and real-coordinate SVG route previews.
- **Additive PostgreSQL Schema & Config**: `bins.fill_rate_per_tick` gives each bin its own slightly randomized fill rate; `app_config` stores H3 resolution, priority thresholds, simulation speeds/rates, and routing/fuel assumptions.

## Setup

### 1. Database

Create a PostgreSQL database (e.g., `binflow`) and apply the additive schema and optional starter seed:

```powershell
psql -U postgres -d binflow -f backend/db/schema.sql
psql -U postgres -d binflow -f backend/db/seed.sql
```

Both scripts are safe to re-run and never delete existing rows. Starting the backend also runs `ensureAdditiveSchema()` automatically to add missing columns/config rows without modifying existing `fill_level` values.

### 2. Backend

```powershell
cd backend
cp .env.example .env
# Edit backend/.env with your PostgreSQL credentials
npm install
npm run dev
```

Scripts: `npm run dev`, `npm start`, `npm run build`, `npm run typecheck`, `npm test`.

### 3. Frontend

```powershell
cd frontend
cp .env.example .env
# Optional: set VITE_API_URL (defaults to http://localhost:3000)
npm install
npm run dev
```

Scripts: `npm run dev`, `npm run build`, `npm run lint`, `npm run preview`.

## Key API Routes

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/config` | Active configuration from `app_config` |
| `GET` | `/simulation/status` | Running/paused state, speed, tick count |
| `POST` | `/simulation/pause` · `/resume` | Pause or resume auto-simulation |
| `POST` | `/simulation/speed` | Change simulation speed (`{ speed }`) |
| `POST` | `/simulation/reset` | Explicitly reset bin fill levels (`{ mode?: "spread" \| "zero" }`) |
| `GET` / `POST` | `/bins` | List or register bins |
| `GET` / `PATCH` / `DELETE` | `/bins/:id` | Read, update (any validated field), or delete a bin |
| `POST` | `/bins/:id/collect` | Collect a bin (`fill_level = 0`) |
| `GET` | `/bins/priority` | Filter/sort bins by priority (`?level=&minFill=`) |
| `POST` | `/bins/generate` · `/simulate` | Generate random bins or run one manual tick |
| `GET` | `/hexagons` · `/stats` · `/boundaries` | H3 cells/stats/polygons using configured resolution |
| `GET` | `/dispatch` | Min-Heap priority queue (`?limit=`) |
| `GET` / `POST` | `/trucks` | List or create trucks |
| `GET` / `PATCH` / `DELETE` | `/trucks/:id` | Read, update, or delete non-active trucks |
| `GET` | `/fleet/trucks` · `/fleet/plan` | Live multi-truck capacity-constrained plan |
| `GET` | `/routes/truck` | Single-truck route from live plan (`?truckId=&limit=`) |
| `GET` | `/analytics/optimization` | Live baseline vs BinFlow comparison report |
