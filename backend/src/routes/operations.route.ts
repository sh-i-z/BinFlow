import { Router, Request, Response } from "express";
import { pool } from "../config/db";
import { getAppConfig } from "../services/configService";
import { getAllTrucks } from "../services/truckService";
import { buildRoadDistanceProvider } from "../services/roadDistanceService";
import { planFleet, type PlannerBin } from "../services/fleetPlanner";
import { markPendingPredictionsCollected } from "../services/monitoringService";
import { predictBatchFastApi, type MlFeatureRow } from "../services/mlServiceClient";
import {
    computeEffectiveTickRate,
    getIsWeekend,
    normalizeLocationType
} from "../simulator/fillModel";
import { resetBinFillCarry } from "../simulator/simulationEngine";
import { TICKS_PER_SIM_DAY } from "../services/readingsService";

const router = Router();

const CO2_KG_PER_LITRE = 2.68;

const csvEscape = (val: unknown): string => {
    const s = String(val ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * Generates and persists a global dispatch plan with:
 * - Automatic fleet activation (total, available, dispatched, standby, maintenance)
 * - Prediction-aware priority (current fill + predicted 24h fill + overflow probability)
 * - Cached OSRM road distance matrix (explicit source reported)
 */
router.post("/dispatch-plan", async (_req: Request, res: Response) => {
    try {
        const [binsRes, trucks, config] = await Promise.all([
            pool.query(`
                SELECT id, name, latitude, longitude, fill_level,
                       max_waste_capacity_kg, estimated_waste_kg, fill_rate_per_tick,
                       location_type, waste_type
                FROM bins
                ORDER BY id ASC
            `),
            getAllTrucks(),
            getAppConfig(),
        ]);

        const nowDay = new Date().getDay();
        const weekday = (nowDay + 6) % 7;
        const isWeekend = getIsWeekend(weekday);

        const featureRows: MlFeatureRow[] = binsRes.rows.map((r) => {
            const binId = Number(r.id);
            const loc = normalizeLocationType(r.location_type, binId);
            const effRate = computeEffectiveTickRate(Number(r.fill_rate_per_tick ?? 0.3), {
                binId,
                locationType: loc,
                isWeekend,
                wasteType: r.waste_type,
                capacityKg: Number(r.max_waste_capacity_kg ?? 100)
            });
            const dailyBase = Math.max(1, Number((effRate * TICKS_PER_SIM_DAY).toFixed(2)));
            return {
                weekday,
                is_weekend: isWeekend,
                location_type: loc,
                fill_before: Number(r.fill_level),
                lag_1_increase: dailyBase,
                lag_2_increase: dailyBase,
                rolling_mean_3_increase: dailyBase,
                rolling_mean_7_increase: dailyBase,
            };
        });

        const pred = await predictBatchFastApi(featureRows);

        const plannerBins: PlannerBin[] = binsRes.rows.map((r, i) => ({
            id: Number(r.id),
            name: String(r.name),
            latitude: Number(r.latitude),
            longitude: Number(r.longitude),
            fill_level: Number(r.fill_level),
            max_waste_capacity_kg: Number(r.max_waste_capacity_kg ?? 100),
            estimated_waste_kg: Number(r.estimated_waste_kg ?? 0),
        }));

        // Prediction-aware filtering: include bins >= threshold OR overflow risk >= configured probability
        const probLimit = config.routing.overflowProbThreshold;
        const requiredBins = plannerBins.filter(
            (b, i) =>
                b.fill_level >= config.routing.minCollectFill ||
                (pred.overflow_probabilities[i] ?? 0) >= probLimit
        );

        const points = [
            ...requiredBins.map((b) => ({ latitude: b.latitude, longitude: b.longitude })),
            ...trucks.map((t) => ({ latitude: t.depot_latitude, longitude: t.depot_longitude })),
        ];
        const road = await buildRoadDistanceProvider(points, 12, false);

        const plan = planFleet(
            requiredBins,
            trucks,
            { ...config.routing, minCollectFill: 1 },
            config.priorityThresholds,
            "binflow",
            road.distanceFn
        );

        const totalTrucks = trucks.length;
        const maintenanceTrucks = trucks.filter((t) => t.status === "maintenance").length;
        const availableTrucks = totalTrucks - maintenanceTrucks;
        const dispatchedTrucks = plan.metrics.trucks_used;
        const standbyTrucks = Math.max(0, availableTrucks - dispatchedTrucks);
        const criticalTotal = requiredBins.filter((b) => b.fill_level > config.priorityThresholds.highMax).length;
        const fuelLitres = Number((plan.metrics.distance_km * config.routing.fuelLitresPerKm).toFixed(2));
        const co2Kg = Number((fuelLitres * CO2_KG_PER_LITRE).toFixed(2));

        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            await client.query(`UPDATE dispatch_plans SET status = 'superseded' WHERE status = 'active'`);

            const insPlan = await client.query<{ id: string }>(
                `INSERT INTO dispatch_plans (
                    solver, distance_source, total_trucks, available_trucks,
                    dispatched_trucks, standby_trucks, maintenance_trucks,
                    required_bins, assigned_bins, unassigned_bins,
                    critical_bins, critical_assigned,
                    total_distance_km, estimated_travel_time_min,
                    fuel_litres, co2_kg, total_cost, utilization_pct, status
                )
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'active')
                RETURNING id`,
                [
                    "binflow_global_capacity_planner",
                    road.meta.source,
                    totalTrucks,
                    availableTrucks,
                    dispatchedTrucks,
                    standbyTrucks,
                    maintenanceTrucks,
                    requiredBins.length,
                    plan.metrics.bins_collected,
                    plan.metrics.unassigned_bins,
                    criticalTotal,
                    plan.metrics.critical_served,
                    plan.metrics.distance_km,
                    plan.metrics.fleet_time_min,
                    fuelLitres,
                    co2Kg,
                    plan.metrics.total_cost,
                    plan.metrics.utilization_pct,
                ]
            );
            const planId = Number(insPlan.rows[0]!.id);

            for (const tp of plan.trucks) {
                if (tp.assigned_bins.length === 0) continue;
                const stopsJson = tp.assigned_bins.map((b, idx) => ({
                    stop_order: idx + 1,
                    id: b.id,
                    name: b.name,
                    latitude: b.latitude,
                    longitude: b.longitude,
                    fill_level: b.fill_level,
                    estimated_waste_kg: b.estimated_waste_kg,
                    priority: b.priority,
                    status: "planned",
                }));
                const utilPct = tp.capacity_kg > 0 ? Number(((tp.load_kg / tp.capacity_kg) * 100).toFixed(1)) : 0;

                await client.query(
                    `INSERT INTO route_assignments (
                        plan_id, truck_id, truck_code, capacity_kg, load_kg,
                        utilization_pct, distance_km, duration_min, status, stops_json, is_simulated
                    )
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'planned',$9::jsonb,TRUE)`,
                    [
                        planId,
                        tp.id,
                        tp.truck_code,
                        tp.capacity_kg,
                        tp.load_kg,
                        utilPct,
                        tp.total_distance_km,
                        tp.shift_used_minutes,
                        JSON.stringify(stopsJson),
                    ]
                );

                for (const b of tp.assigned_bins) {
                    const reason =
                        b.fill_level > config.priorityThresholds.highMax
                            ? `Critical fill (${b.fill_level}%)`
                            : `Above threshold / overflow risk (${b.fill_level}%)`;
                    await client.query(
                        `INSERT INTO collection_records (plan_id, bin_id, truck_id, status, planned_time, priority_reason)
                         VALUES ($1,$2,$3,'planned',CURRENT_TIMESTAMP,$4)`,
                        [planId, b.id, tp.id, reason]
                    );
                }
            }

            await client.query(
                `INSERT INTO operational_events (event_type, severity, message, payload_json)
                 VALUES ('route_generated', 'info', $1, $2::jsonb)`,
                [
                    `Generated planned routes for ${dispatchedTrucks}/${availableTrucks} available trucks (${plan.metrics.bins_collected} bins, ${standbyTrucks} standby). Dispatch and start collection explicitly.`,
                    JSON.stringify({ planId, distanceSource: road.meta.source }),
                ]
            );

            await client.query("COMMIT");

            return res.status(201).json({
                plan_id: planId,
                distance_meta: road.meta,
                ml_source: pred.source,
                fleet_activation: {
                    total_trucks: totalTrucks,
                    available_trucks: availableTrucks,
                    dispatched_trucks: dispatchedTrucks,
                    standby_trucks: standbyTrucks,
                    maintenance_trucks: maintenanceTrucks,
                },
                metrics: {
                    ...plan.metrics,
                    fuel_litres: fuelLitres,
                    co2_kg: co2Kg,
                    critical_total: criticalTotal,
                },
                trucks: plan.trucks.filter((t) => t.assigned_bins.length > 0),
            });
        } catch (err) {
            await client.query("ROLLBACK");
            throw err;
        } finally {
            client.release();
        }
    } catch (error) {
        console.error("Failed to create dispatch plan:", error);
        return res.status(500).json({ message: "Failed to create dispatch plan" });
    }
});

/**
 * Fetches current active dispatch plan, assignments, recent events, and collection summary.
 */
router.get("/state", async (_req: Request, res: Response) => {
    try {
        const [planRes, assignRes, eventsRes, collSummaryRes] = await Promise.all([
            pool.query(`SELECT * FROM dispatch_plans WHERE status = 'active' ORDER BY id DESC LIMIT 1`),
            pool.query(`
                SELECT ra.*,
                       t.depot_latitude,
                       t.depot_longitude,
                       t.status AS truck_status
                FROM route_assignments ra
                JOIN dispatch_plans dp ON dp.id = ra.plan_id
                LEFT JOIN trucks t ON t.id = ra.truck_id
                WHERE dp.status = 'active'
                ORDER BY ra.truck_id ASC
            `),
            pool.query(`SELECT * FROM operational_events ORDER BY id DESC LIMIT 20`),
            pool.query(`
                SELECT
                    COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE status = 'collected')::int AS collected,
                    COUNT(*) FILTER (WHERE status = 'planned')::int AS planned,
                    COUNT(*) FILTER (WHERE status IN ('inaccessible','skipped','missed'))::int AS missed
                FROM collection_records
                WHERE plan_id = (SELECT id FROM dispatch_plans WHERE status = 'active' ORDER BY id DESC LIMIT 1)
            `),
        ]);

        return res.status(200).json({
            plan: planRes.rows[0] ?? null,
            assignments: assignRes.rows,
            events: eventsRes.rows,
            collections: collSummaryRes.rows[0] ?? { total: 0, collected: 0, planned: 0, missed: 0 },
            simulated_notice: "Locations and movement are simulated; no physical GPS devices attached.",
        });
    } catch (error) {
        console.error("Failed to load operations state:", error);
        return res.status(500).json({ message: "Failed to load operations state" });
    }
});

/**
 * Explicit route stage transition for a truck inside the active dispatch plan.
 * Keeps route generation ('planned'), dispatch ('dispatched'), collection ('in_progress'),
 * pause ('paused'), and completion ('completed') clearly separated.
 */
router.post("/driver/assignment-status", async (req: Request, res: Response) => {
    const truckId = Number(req.body?.truckId);
    const status = req.body?.status as "planned" | "dispatched" | "in_progress" | "paused" | "completed";
    const allowed = ["planned", "dispatched", "in_progress", "paused", "completed"];

    if (!Number.isInteger(truckId) || !allowed.includes(status)) {
        return res.status(400).json({ message: "Invalid truckId or assignment status" });
    }

    try {
        const currentRes = await pool.query<{
            id: string;
            truck_code: string;
            status: string;
            truck_status: string | null;
        }>(
            `SELECT ra.id, ra.truck_code, ra.status, t.status AS truck_status
             FROM route_assignments ra
             JOIN dispatch_plans dp ON dp.id = ra.plan_id
             LEFT JOIN trucks t ON t.id = ra.truck_id
             WHERE dp.status = 'active' AND ra.truck_id = $1
             ORDER BY ra.id DESC LIMIT 1`,
            [truckId]
        );

        const row = currentRes.rows[0];
        if (!row) {
            return res.status(404).json({ message: "No active route assignment found for this truck" });
        }

        if ((status === "dispatched" || status === "in_progress") && row.truck_status === "maintenance") {
            return res.status(409).json({ message: `${row.truck_code} is in maintenance. Generate a new plan to reassign remaining stops.` });
        }

        await pool.query(
            `UPDATE route_assignments
             SET status = $1, updated_at = CURRENT_TIMESTAMP
             WHERE id = $2`,
            [status, row.id]
        );

        if (status === "dispatched" || status === "in_progress") {
            await pool.query(
                `UPDATE trucks SET status = 'active', updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND status <> 'maintenance'`,
                [truckId]
            );
        }

        const eventLabel: Record<string, string> = {
            planned: `Reset ${row.truck_code} route status to planned.`,
            dispatched: `Dispatched ${row.truck_code} with assigned route (awaiting Start Collection).`,
            in_progress: `Collection started/resumed for ${row.truck_code}.`,
            paused: `Collection paused for ${row.truck_code}. Completed stops are preserved.`,
            completed: `Route completed for ${row.truck_code}.`,
        };

        await pool.query(
            `INSERT INTO operational_events (event_type, truck_id, severity, message)
             VALUES ($1, $2, 'info', $3)`,
            [`route_${status}`, truckId, eventLabel[status] ?? `${row.truck_code} status -> ${status}`]
        );

        return res.status(200).json({
            message: eventLabel[status],
            truckId,
            status,
        });
    } catch (error) {
        console.error("Assignment status update failed:", error);
        return res.status(500).json({ message: "Failed to update route assignment status" });
    }
});

/**
 * Driver action: mark a bin collected, inaccessible, or skipped.
 */
router.post("/driver/stop-action", async (req: Request, res: Response) => {
    const truckId = Number(req.body?.truckId);
    const binId = Number(req.body?.binId);
    const action = req.body?.action as "collected" | "inaccessible" | "skipped";
    const reason = typeof req.body?.reason === "string" ? req.body.reason.slice(0, 180) : null;

    if (!Number.isInteger(truckId) || !Number.isInteger(binId) || !["collected", "inaccessible", "skipped"].includes(action)) {
        return res.status(400).json({ message: "Invalid truckId, binId, or action" });
    }

    try {
        if (action === "collected") {
            const binRes = await pool.query(`SELECT estimated_waste_kg FROM bins WHERE id = $1`, [binId]);
            const collectedKg = Number(binRes.rows[0]?.estimated_waste_kg ?? 0);
            await pool.query(`UPDATE bins SET fill_level = 0, last_collected_at = CURRENT_TIMESTAMP WHERE id = $1`, [binId]);
            resetBinFillCarry(binId);
            await markPendingPredictionsCollected(binId);
            await pool.query(
                `UPDATE collection_records
                 SET status = 'collected', actual_time = CURRENT_TIMESTAMP, collected_kg = $1
                 WHERE id = (
                     SELECT id FROM collection_records
                     WHERE bin_id = $2
                       AND truck_id = $3
                       AND plan_id = (SELECT id FROM dispatch_plans WHERE status = 'active' ORDER BY id DESC LIMIT 1)
                     ORDER BY id DESC LIMIT 1
                 )`,
                [collectedKg, binId, truckId]
            );
        } else {
            await pool.query(
                `UPDATE collection_records
                 SET status = $1, actual_time = CURRENT_TIMESTAMP, missed_reason = $2
                 WHERE id = (
                     SELECT id FROM collection_records
                     WHERE bin_id = $3
                       AND truck_id = $4
                       AND plan_id = (SELECT id FROM dispatch_plans WHERE status = 'active' ORDER BY id DESC LIMIT 1)
                     ORDER BY id DESC LIMIT 1
                 )`,
                [action, reason || `Marked ${action} by driver`, binId, truckId]
            );
        }

        // Update JSON stop status inside active route_assignment
        const assignRes = await pool.query<{ id: string; stops_json: Record<string, unknown>[] }>(
            `SELECT ra.id, ra.stops_json
             FROM route_assignments ra
             JOIN dispatch_plans dp ON dp.id = ra.plan_id
             WHERE dp.status = 'active' AND ra.truck_id = $1
             ORDER BY ra.id DESC LIMIT 1`,
            [truckId]
        );
        if (assignRes.rows[0]) {
            const stops = (assignRes.rows[0].stops_json ?? []).map((s) =>
                Number(s.id) === binId ? { ...s, status: action, reason } : s
            );
            const allDone = stops.every((s) => s.status !== "planned");
            await pool.query(
                `UPDATE route_assignments
                 SET stops_json = $1::jsonb, status = $2, updated_at = CURRENT_TIMESTAMP
                 WHERE id = $3`,
                [JSON.stringify(stops), allDone ? "completed" : "in_progress", assignRes.rows[0].id]
            );
        }

        await pool.query(
            `INSERT INTO operational_events (event_type, truck_id, bin_id, severity, message)
             VALUES ($1, $2, $3, $4, $5)`,
            [
                `stop_${action}`,
                truckId,
                binId,
                action === "collected" ? "info" : "warning",
                `Driver marked bin #${binId} as ${action}${reason ? `: ${reason}` : ""}.`,
            ]
        );

        return res.status(200).json({ message: `Bin #${binId} marked ${action}` });
    } catch (error) {
        console.error("Driver stop action failed:", error);
        return res.status(500).json({ message: "Failed to record driver action" });
    }
});

/**
 * Driver action: report breakdown or major delay.
 * Breakdown marks truck as maintenance, preserves completed stops, and triggers reassignment.
 */
router.post("/driver/incident", async (req: Request, res: Response) => {
    const truckId = Number(req.body?.truckId);
    const type = req.body?.type as "breakdown" | "delay";
    const note = typeof req.body?.note === "string" ? req.body.note.slice(0, 200) : "";

    if (!Number.isInteger(truckId) || !["breakdown", "delay"].includes(type)) {
        return res.status(400).json({ message: "Invalid truckId or incident type" });
    }

    try {
        await pool.query(
            `INSERT INTO operational_events (event_type, truck_id, severity, message)
             VALUES ($1, $2, $3, $4)`,
            [
                `driver_${type}`,
                truckId,
                type === "breakdown" ? "critical" : "warning",
                `Truck #${truckId} reported ${type}${note ? `: ${note}` : ""}.`,
            ]
        );

        if (type === "breakdown") {
            await pool.query(`UPDATE trucks SET status = 'maintenance', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [truckId]);
            await pool.query(
                `UPDATE route_assignments SET status = 'breakdown', updated_at = CURRENT_TIMESTAMP
                 WHERE truck_id = $1 AND plan_id = (SELECT id FROM dispatch_plans WHERE status = 'active' ORDER BY id DESC LIMIT 1)`,
                [truckId]
            );
        } else {
            await pool.query(
                `UPDATE route_assignments SET status = 'delayed', updated_at = CURRENT_TIMESTAMP
                 WHERE truck_id = $1 AND plan_id = (SELECT id FROM dispatch_plans WHERE status = 'active' ORDER BY id DESC LIMIT 1)`,
                [truckId]
            );
        }

        return res.status(200).json({
            message: type === "breakdown"
                ? `Breakdown logged for truck #${truckId}; status set to maintenance. Regenerate dispatch plan to reassign remaining stops.`
                : `Delay logged for truck #${truckId}.`,
            type,
            truckId,
        });
    } catch (error) {
        console.error("Driver incident failed:", error);
        return res.status(500).json({ message: "Failed to report incident" });
    }
});

/**
 * Downloadable CSV operational reports (fleet summary, collections, missed bins).
 */
router.get("/reports/:kind.csv", async (req: Request, res: Response) => {
    const kind = req.params.kind;
    try {
        let headers: string[] = [];
        let rows: unknown[][] = [];

        if (kind === "fleet") {
            const q = await pool.query(`
                SELECT plan_id, truck_code, capacity_kg, load_kg, utilization_pct, distance_km, duration_min, status, updated_at
                FROM route_assignments ORDER BY id DESC LIMIT 200
            `);
            headers = ["plan_id", "truck_code", "capacity_kg", "load_kg", "utilization_pct", "distance_km", "duration_min", "status", "updated_at"];
            rows = q.rows.map((r) => headers.map((h) => r[h]));
        } else if (kind === "collections") {
            const q = await pool.query(`
                SELECT plan_id, bin_id, truck_id, status, planned_time, actual_time, collected_kg, priority_reason, missed_reason
                FROM collection_records ORDER BY id DESC LIMIT 500
            `);
            headers = ["plan_id", "bin_id", "truck_id", "status", "planned_time", "actual_time", "collected_kg", "priority_reason", "missed_reason"];
            rows = q.rows.map((r) => headers.map((h) => r[h]));
        } else if (kind === "missed") {
            const q = await pool.query(`
                SELECT plan_id, bin_id, truck_id, status, planned_time, missed_reason
                FROM collection_records WHERE status IN ('inaccessible','skipped','missed')
                ORDER BY id DESC LIMIT 500
            `);
            headers = ["plan_id", "bin_id", "truck_id", "status", "planned_time", "missed_reason"];
            rows = q.rows.map((r) => headers.map((h) => r[h]));
        } else {
            return res.status(404).json({ message: "Unknown report kind (use fleet, collections, or missed)" });
        }

        const csv = [headers.join(","), ...rows.map((r) => r.map(csvEscape).join(","))].join("\n") + "\n";
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="binflow_${kind}_report.csv"`);
        return res.status(200).send(csv);
    } catch (error) {
        console.error("CSV export failed:", error);
        return res.status(500).json({ message: "Failed to export CSV report" });
    }
});

export default router;
