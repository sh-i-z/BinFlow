import express from "express";
import cors from "cors";
import { pool } from "./config/db";
import { ensureAdditiveSchema } from "./services/configService";
import { startSimulation } from "./simulator/simulationEngine";
import binRoutes from "./routes/bin.route";
import simulatorRoutes from "./routes/simulator.route";
import simulationControlRoutes from "./routes/simulation.route";
import hexagonRoutes from "./routes/hexagon.route";
import dispatchRoutes from "./routes/dispatch.route";
import truckRouteRoutes from "./routes/truckRoute.route";
import truckRoutes from "./routes/truck.route";
import fleetRoutes from "./routes/fleet.route";
import analyticsRoutes from "./routes/analytics.route";
import operationsRoutes from "./routes/operations.route";
import configRoutes from "./routes/config.route";

const app = express();
app.use(cors());
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json());

// Root health endpoint
app.get("/", (_req, res) => {
    res.json({
        message: "Welcome to BinFlow!",
        status: "Backend is running"
    });
});

// Routes
app.use("/config", configRoutes);
app.use("/simulation", simulationControlRoutes);
app.use("/bins", binRoutes);
app.use("/bins", simulatorRoutes);
app.use("/hexagons", hexagonRoutes);
app.use("/dispatch", dispatchRoutes);
app.use("/routes", truckRouteRoutes);
app.use("/trucks", truckRoutes);
app.use("/fleet", fleetRoutes);
app.use("/analytics", analyticsRoutes);
app.use("/ops", operationsRoutes);

const bootstrap = async () => {
    try {
        const result = await pool.query("SELECT NOW()");
        console.log("PostgreSQL connected!");
        console.log("Database time:", result.rows[0]);

        await ensureAdditiveSchema();
        console.log("Additive schema ready.");
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        console.error("Database initialization failed:", msg);
    }

    app.listen(PORT, () => {
        console.log(`BinFlow server running at http://localhost:${PORT}`);
        void startSimulation();
    });
};

void bootstrap();
