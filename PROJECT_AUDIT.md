# BinFlow — Project Audit

> Rules followed: every claim is checked against the actual code (file paths and function names cited), unverified items are labeled **Unverified**, technical terms are defined on first use, and no secret values from `.env` are printed.

---

## Phase 1: Overview

### 1.1 What BinFlow does and who it's for

**BinFlow** is a full-stack smart waste-management prototype built around New Delhi coordinates (roughly `28.595–28.640° N, 77.187–77.238° E`, centered on `28.6139, 77.2090`).

From the actual code, it currently lets a user:
1. **Monitor garbage bins on an interactive map** (`frontend/src/pages/Dashboard.tsx`, `frontend/src/components/MapView.tsx`), grouped by fill-level priority (`Low`, `Medium`, `High`, `Critical`), search/filter them, and mark a bin as collected (`POST /bins/:id/collect` in `backend/src/routes/bin.route.ts`).
2. **View hexagonal city zones** overlaid on the map (`frontend/src/components/ZoneLayer.tsx` on the frontend; `backend/src/services/hexagonService.ts` on the backend) showing average fill level per zone.
3. **Plan and animate a single-truck pickup route** (`useTruckSim` in `frontend/src/hooks/useTruckSim.ts` calling `GET /routes/truck` in `backend/src/routes/truckRoute.route.ts` and the public OSRM road-routing service in `frontend/src/services/roadPath.ts`). As the animated truck reaches each stop, it marks that bin collected in PostgreSQL.
4. **Simulate waste filling up automatically**: when the backend starts, `startSimulation(7000, 2)` (`backend/src/server.ts`) adds `2%` to every bin's `fill_level` (capped at `100`) every 7 seconds inside PostgreSQL (`backend/src/simulator/simulationEngine.ts` + `backend/src/simulator/fillSimulator.ts`).
5. **Manage a fleet of trucks via the backend API** (`backend/src/routes/truck.route.ts` + `backend/src/services/truckService.ts`). Note that the **Fleet** and **Routes** pages in the frontend (`FleetPage.tsx`, `RoutesPage.tsx`) are **not yet wired to the backend** — both currently use `USE_SAMPLE = true` hardcoded sample arrays (`frontend/src/services/fleetService.ts`, `frontend/src/services/optimizationService.ts`).

**Who it's for:** Municipal waste-operations dispatchers or city sanitation planners who want a live view of which bins are full, which neighborhood zones are filling fastest, and which pickup order a collection truck should follow. (In its current state, it is a demo/prototype rather than production software — there are no user accounts, login, real IoT sensors, or database migration scripts.)

> **Documentation note:** `ReadMe.md` does not contain project documentation — it contains an old copy of a `MapView` React component. `PROJECT_STATUS.md` is empty. `frontend/README.md` exists (not verified in this phase whether it is boilerplate).

---

### 1.2 Glossary of technical terms (first use)

- **API (Application Programming Interface):** A set of URLs (endpoints) on the backend that the frontend calls to read or update data.
- **REST / HTTP methods (`GET`, `POST`, `PATCH`, `DELETE`):** Standard ways to talk to an API — `GET` reads data, `POST` creates or triggers an action, `PATCH` updates part of a record, `DELETE` removes a record.
- **Backend / Server:** The Node.js program (`backend/`) that listens on a port (`3000`), talks to the database, runs simulation/routing logic, and replies with JSON data.
- **Frontend / Client:** The web app (`frontend/`) that runs in the browser, renders the map and pages, and sends HTTP requests to the backend.
- **Express:** A minimal Node.js web framework used to define API routes and middleware (like JSON parsing and CORS).
- **CORS (Cross-Origin Resource Sharing):** A browser security rule that controls whether a frontend on one port (`5173`) can call a backend on another port (`3000`). `app.use(cors())` in `backend/src/server.ts` allows it.
- **TypeScript (`tsc`, `tsx`):** JavaScript with static type checking. `tsc` checks/compiles types; `tsx` runs TypeScript files directly without a separate compile step.
- **PostgreSQL (`pg`):** A relational database storing tables (`bins`, `trucks`). `pg`'s `Pool` reuses open database connections.
- **SQL transaction (`BEGIN` / `COMMIT` / `ROLLBACK`):** Groups multiple database queries so they all succeed together or all undo on error.
- **Zod:** A schema validation library used to verify incoming request data (types, min/max, required fields) before running database queries.
- **H3 (`h3-js`):** Uber's open-source hexagonal grid system that maps a `(latitude, longitude)` point to a hexagon cell ID at a chosen resolution (higher number = smaller hexagons).
- **Min-Heap:** A binary-tree data structure that efficiently extracts the "smallest" (highest-priority) item first in `O(log n)` time.
- **Haversine distance:** A formula calculating straight-line ("as the crow flies") distance between two latitude/longitude points on a sphere (Earth).
- **Heuristic:** A practical rule-of-thumb algorithm that finds a *good* route quickly without guaranteeing the mathematically *best* route.
- **React / Vite:** React builds the UI from reusable components and state hooks (`useState`, `useEffect`); Vite is the dev server and bundler that compiles and serves it.
- **Leaflet / React-Leaflet:** A JavaScript mapping library displaying OpenStreetMap map tiles, circle markers, polygons, polylines, and custom pins.
- **OSRM (Open Source Routing Machine):** An external routing API (`router.project-osrm.org`) that converts straight-line stop coordinates into real road paths.
- **Environment variables (`.env`):** Key-value configuration loaded at runtime (like database host and password) so settings stay out of source code.
- **Linting (ESLint):** An automated code checker that flags style issues, React bugs, and bad patterns without running the app.

---

### 1.3 Tech stack

| Layer | Technology & Version (from `package.json`) | Purpose |
|---|---|---|
| Runtime | Node.js `v22.23.2` (verified locally) | Runs backend and frontend tooling |
| Backend framework | Express `^5.3.0`, `cors` `^2.8.6`, `dotenv` `^18.0.10` | HTTP server, CORS, `.env` loading |
| Backend language / runner | TypeScript `^7.0.2`, `tsx` `^4.23.15` | Type checking and direct TS execution |
| Validation | Zod `^4.6.7` | Request body & ID validation |
| Database driver | `pg` `^8.23.1` with PostgreSQL 18 (`postgresql-x64-18` service running locally) | Stores `bins` and `trucks` tables |
| Geospatial | `h3-js` `^4.5.0` (both backend and frontend) | Maps GPS coordinates to hexagon cells & boundaries |
| Frontend framework | React `^19.3.1`, React DOM `^19.3.1`, Vite `^8.3.6`, TypeScript `~6.0.3` | SPA (single-page app) with hash routing (`#/`, `#/fleet`, `#/routes`) |
| Maps | `leaflet` `^1.9.4`, `react-leaflet` `^5.0.0` | Interactive OpenStreetMap viewer and overlays |
| HTTP client | Native `fetch` (used in services); `axios` `^1.21.1` is installed in `frontend/package.json` but not used in the inspected service files | Calls backend API and OSRM |
| Linting | ESLint `^10.14.0` + `typescript-eslint` + React hooks/refresh plugins | Static code checks on frontend |

**Environment variables referenced in `backend/.env`** (names only, no values):
- `DB_HOST`
- `DB_PORT` (defaults to `5432` in `backend/src/config/db.ts` if unset)
- `DB_USER`
- `DB_PASSWORD`
- `DB_NAME`
- Also referenced in `backend/src/server.ts` (not listed in `backend/.env`): `PORT` (defaults to `3000`).

---

### 1.4 Folder structure and important files

```text
BinFlow/
├── .gitignore                        Ignores node_modules, dist, build, .env*, logs, coverage
├── ReadMe.md                         NOT a README — contains an old MapView.tsx snippet
├── PROJECT_STATUS.md                 Empty file
├── PROJECT_AUDIT.md                  This audit report
├── backend/
│   ├── .env                          Database env vars (names listed above; values hidden)
│   ├── package.json                  Dependencies; NO dev/start/build scripts, test script is a stub
│   ├── tsconfig.json                 Strict TS config (src/ -> dist/, Node16 modules)
│   └── src/
│       ├── server.ts                 App entry point: mounts routes, checks DB, starts server & auto-simulation
│       ├── config/db.ts              Creates and exports PostgreSQL Pool from env vars
│       ├── models/
│       │   ├── Bin.ts                TypeScript interfaces Bin & BinWithPriority
│       │   └── Truck.ts              TypeScript type TruckStatus & interface Truck
│       ├── schemas/
│       │   ├── bin.schema.ts         Zod schemas (binSchema, updateBinSchema)
│       │   └── truck.schema.ts       Zod schemas (createTruckSchema, updateTruckSchema, truckIdSchema)
│       ├── routes/
│       │   ├── bin.route.ts          /bins CRUD, /bins/priority, POST /bins/:id/collect
│       │   ├── simulator.route.ts    POST /bins/generate, POST /bins/simulate
│       │   ├── hexagon.route.ts      GET /hexagons, /hexagons/stats, /hexagons/boundaries
│       │   ├── dispatch.route.ts     GET /dispatch (optional ?limit=)
│       │   ├── truckRoute.route.ts   GET /routes/truck (optional ?limit=)
│       │   └── truck.route.ts        /trucks CRUD (with active-truck delete guard)
│       ├── services/
│       │   ├── hexagonService.ts     Maps bins to H3 res-9 cells, computes zone stats & boundaries
│       │   ├── dispatchService.ts    Ranks bins via MinHeap + compareDispatchBins
│       │   ├── routePlanner.ts       Greedy urgency/proximity route heuristic (planRoute)
│       │   ├── truckRouteService.ts  Fetches bins and runs planRoute from a hardcoded depot
│       │   └── truckService.ts       PostgreSQL CRUD helpers for trucks table
│       ├── geospatial/
│       │   └── h3Converter.ts        Thin wrappers around h3-js latLngToCell & cellToBoundary
│       ├── simulator/
│       │   ├── cityGenerator.ts      Generates random bins (50% near 6 hotspots, 50% uniform)
│       │   ├── fillSimulator.ts      simulateFillLevel: adds wasteRate, rounds, caps at 100
│       │   ├── simulationEngine.ts   setInterval loop updating all bins in DB inside a transaction
│       │   └── *.test.ts             6 standalone/node:test verification scripts
│       └── utils/
│           ├── binPriority.ts        getBinPriority: <=30 low, <=60 medium, <=80 high, else critical
│           ├── dispatchComparator.ts compareDispatchBins: priority rank, then higher fill_level
│           ├── distance.ts           calculateDistance: Haversine formula in km (rounded to 3 decimals)
│           ├── MinHeap.ts            Generic MinHeap data structure
│           └── binPriority.test.ts   node:test suite for getBinPriority
└── frontend/
    ├── index.html                    HTML shell (title is still "frontend")
    ├── package.json                  Vite scripts (dev, build, lint, preview)
    ├── vite.config.ts                Default Vite + @vitejs/plugin-react config
    ├── eslint.config.js              ESLint configuration
    ├── tsconfig*.json                TypeScript configs
    └── src/
        ├── main.tsx                  Mounts <App /> into #root
        ├── App.tsx                   Hash-based router: #/fleet, #/routes, default Dashboard
        ├── atlas.css / index.css / App.css   Styling (atlas.css is imported by all 3 active pages)
        ├── pages/
        │   ├── Dashboard.tsx         Main Overview page: map, H3 zones, bin details, truck route sim
        │   ├── FleetPage.tsx         Fleet page (#/fleet) — currently reads SAMPLE data
        │   ├── RoutesPage.tsx        Routes comparison page (#/routes) — currently reads SAMPLE data
        │   └── CityMap.tsx           Empty file (unused)
        ├── components/
        │   ├── MapView.tsx           Leaflet map, OpenStreetMap tiles, CircleMarkers, color/priority helpers
        │   ├── ZoneLayer.tsx         Draws H3 res-8 hexagonal zone polygons under bin markers
        │   ├── TruckLayer.tsx        Draws planned dashed path, travelled path, depot/stop/truck pins
        │   └── layout/
        │       ├── Sidebar.tsx       Brand header, PageNav, priority filter buttons, top-15 dispatch queue
        │       ├── PageNav.tsx       Links to Overview, Fleet, Routes (Analytics & History disabled "soon")
        │       ├── Icon.tsx          Inline SVG icon dictionary
        │       ├── PageLAyout.tsx    Empty file (unused; also has typo casing)
        │       └── Topbar.tsx        Empty file (unused)
        ├── hooks/
        │   └── useTruckSim.ts        Animation engine (requestAnimationFrame) driving truck along route
        ├── services/
        │   ├── binService.ts         fetch wrappers for GET /bins, POST /bins/:id/collect, GET /routes/truck
        │   ├── fleetService.ts       Hardcoded SAMPLE trucks (USE_SAMPLE = true; real endpoint /fleet/trucks)
        │   ├── optimizationService.ts Hardcoded SAMPLE report (USE_SAMPLE = true; real endpoint /analytics/optimization)
        │   └── roadPath.ts           Calls public OSRM API for road geometry; falls back to straight lines
        └── types/                    TS types (bin.ts, fleet.ts, optimization.ts, route.ts)
```

---

### 1.5 How to run it locally & actual test results

**Prerequisites:** Node.js (v22 tested), npm, and a running PostgreSQL instance matching `backend/.env` with existing `bins` and `trucks` tables.
> **Important gap:** There are **no SQL schema/migration/seed files** in the repository, so setting up a fresh database requires recreating the `bins` and `trucks` tables manually.

**Commands to run locally:**
1. **Backend** (note: `backend/package.json` has no `dev`, `start`, or `build` scripts, so you run `tsx` directly):
   ```powershell
   cd backend
   npm install
   npx tsx src/server.ts
   ```
   Starts on `http://localhost:3000` (or `PORT`), checks PostgreSQL, and **immediately starts auto-filling bins by `+2%` every 7 seconds**.
2. **Frontend** (separate terminal):
   ```powershell
   cd frontend
   npm install
   npm run dev
   ```
   Starts Vite dev server (default `http://localhost:5173`).

**What I actually ran and what happened:**

| Check | Result | Details |
|---|---|---|
| PostgreSQL service (`postgresql-x64-18`) | **Worked** | Status: `Running` |
| Backend TypeScript check (`npx tsc --noEmit`) | **Worked** | Exit code `0`, no type errors |
| Backend startup & API smoke test (`GET /`, `/bins`, `/trucks`, `/hexagons/stats`, `/dispatch?limit=3`, `/routes/truck?limit=3`) | **Worked** | All 6 endpoints returned HTTP `200` with live PostgreSQL data (92 H3 res-9 hexagons, 3 trucks). Note: a pre-existing `node.exe` process (PID `24660`, started before this audit) was already listening on port `3000`; I left it untouched. Because `server.ts` already runs `startSimulation(7000, 2)`, the database's bins were already mostly at `100%` fill level. |
| Backend test files (`backend/src/**/*.test.ts` run with `npx tsx`) | **Worked** | All 7 test scripts exited with code `0` (`fillSimulator.test.ts`: 4/4 pass; `binPriority.test.ts`: 4/4 pass; the other 5 are script/console checks, not formal test-runner suites). Note: `npm test` in `backend/package.json` **fails** (`Error: no test specified`). |
| Frontend dev server (`npx vite --port 5173`) | **Worked** | Served HTTP `200` (stopped cleanly after check) |
| Frontend production build (`npm run build`) | **Worked** | Exit code `0` (`tsc -b && vite build` succeeded in 2.12s). Warning: JS bundle is `618.80 kB` (> 500 kB chunk warning). |
| Frontend lint (`npm run lint`) | **Failed** | Exit code `1` — **6 ESLint errors**: 2 `react-refresh/only-export-components` and 1 `react-hooks/immutability` in `frontend/src/components/MapView.tsx`; 3 `react-hooks/set-state-in-effect` errors in `Dashboard.tsx`, `FleetPage.tsx`, and `RoutesPage.tsx`. |
| UI rendering in a live browser | **Unverified** | Did not open a headless/live browser in Phase 1. |
| Exact PostgreSQL table schemas & constraints | **Unverified** | No migration files exist in the repo; inferred columns come from SQL queries in code and sample API responses only. |
