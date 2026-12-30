"""
BinFlow 2.0 — Phase 3: Head-to-Head Routing Comparison (Greedy Baseline vs Google OR-Tools CVRP).

Evaluates both algorithms on the EXACT SAME real Zenodo container coordinates
(from `ml/data/real_cleaned_readings.csv` latest snapshot) and truck fleet constraints,
measuring:
  - Total distance travelled (km)
  - Estimated travel time (min)
  - Collection coverage (%) & overflow bins served
  - Truck utilisation (%)
  - Estimated fuel consumption (L) & CO₂ emissions (kg CO₂)

Also tests dynamic reassignment when a truck becomes unavailable!
"""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

from ortools_router import haversine_km, solve_ortools_cvrp

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
CHARTS_DIR = ROOT / "charts" / "real"
REPORTS_DIR = ROOT / "reports"
CHARTS_DIR.mkdir(parents=True, exist_ok=True)
REPORTS_DIR.mkdir(parents=True, exist_ok=True)

FUEL_L_PER_KM = 0.35
CO2_KG_PER_L = 2.68
AVG_SPEED_KMH = 25.0
SERVICE_MIN_PER_STOP = 4.0

FOREST = "#3f6a3c"
ORANGE = "#c86022"
INK = "#241c14"
BG = "#faf5ea"


def greedy_nearest_feasible(
    depot: dict[str, float],
    trucks: list[dict],
    bins: list[dict],
) -> dict:
    eligible = [t for t in trucks if t.get("status", "available") not in ("maintenance", "unavailable")]
    remaining = [dict(b) for b in bins]
    routes = []
    total_dist = 0.0
    total_time = 0.0
    total_load = 0.0
    used_cap = 0.0
    collected_ids = set()

    for truck in eligible:
        if not remaining:
            break
        cap = float(truck["capacity_kg"])
        shift_lim = float(truck["shift_duration_minutes"])
        cur_lat, cur_lon = depot["latitude"], depot["longitude"]
        load = 0.0
        dist = 0.0
        elapsed = 0.0
        stops = []

        while remaining:
            best_i = -1
            best_d = float("inf")
            best_ret = 0.0
            for i, b in enumerate(remaining):
                dem = float(b["demand_kg"])
                if load + dem > cap:
                    continue
                d = haversine_km(cur_lat, cur_lon, b["latitude"], b["longitude"])
                ret = haversine_km(b["latitude"], b["longitude"], depot["latitude"], depot["longitude"])
                step_t = (d / AVG_SPEED_KMH) * 60.0 + SERVICE_MIN_PER_STOP
                ret_t = (ret / AVG_SPEED_KMH) * 60.0
                if elapsed + step_t + ret_t > shift_lim:
                    continue
                if d < best_d:
                    best_d = d
                    best_i = i
                    best_ret = ret
            if best_i == -1:
                break
            chosen = remaining.pop(best_i)
            load += float(chosen["demand_kg"])
            dist += best_d
            elapsed += (best_d / AVG_SPEED_KMH) * 60.0 + SERVICE_MIN_PER_STOP
            cur_lat, cur_lon = chosen["latitude"], chosen["longitude"]
            collected_ids.add(chosen["id"])
            stops.append(chosen)

        if stops:
            ret_d = haversine_km(cur_lat, cur_lon, depot["latitude"], depot["longitude"])
            dist += ret_d
            elapsed += (ret_d / AVG_SPEED_KMH) * 60.0
            total_dist += dist
            total_time += elapsed
            total_load += load
            used_cap += cap
            routes.append(
                {
                    "truck_code": truck["truck_code"],
                    "stops": len(stops),
                    "load_kg": round(load, 1),
                    "distance_km": round(dist, 2),
                    "duration_min": round(elapsed, 1),
                }
            )

    fuel_l = round(total_dist * FUEL_L_PER_KM, 2)
    co2_kg = round(fuel_l * CO2_KG_PER_L, 2)
    return {
        "solver": "greedy_nearest_feasible",
        "routes": routes,
        "unassigned_bin_ids": [b["id"] for b in bins if b["id"] not in collected_ids],
        "metrics": {
            "trucks_used": len(routes),
            "total_distance_km": round(total_dist, 2),
            "estimated_travel_time_min": round(total_time, 1),
            "bins_collected": len(collected_ids),
            "coverage_pct": round((len(collected_ids) / len(bins)) * 100.0, 1) if bins else 100.0,
            "total_load_kg": round(total_load, 1),
            "utilization_pct": round((total_load / used_cap) * 100.0, 1) if used_cap > 0 else 0.0,
            "fuel_litres": fuel_l,
            "co2_kg": co2_kg,
        },
    }


def main() -> None:
    print("=== BinFlow 2.0 — Phase 3: Greedy vs Google OR-Tools CVRP Benchmark ===")
    df = pd.read_csv(DATA_DIR / "real_cleaned_readings.csv")
    latest = (
        df.sort_values("timestamp")
        .groupby("container_id", as_index=False)
        .last()
    )
    latest = latest.dropna(subset=["latitude", "longitude"])

    # Select all real containers with fill >= 60% as urgent pickup candidates
    candidates_df = latest[latest["fill_level"] >= 60].copy()
    if len(candidates_df) > 100:
        candidates_df = candidates_df.sort_values("fill_level", ascending=False).head(100)

    depot = {
        "latitude": float(latest["latitude"].median()),
        "longitude": float(latest["longitude"].median()),
    }

    # Realistic demand: convert (fill% * capacity_L * 0.08 kg/L bulk density proxy for dry recyclables)
    bins = [
        {
            "id": int(r["container_id"]),
            "name": f"Container {int(r['container_id'])}",
            "latitude": float(r["latitude"]),
            "longitude": float(r["longitude"]),
            "fill_level": float(r["fill_level"]),
            "demand_kg": max(5.0, round(float(r["fill_level"]) / 100.0 * float(r["capacity_l"]) * 0.08, 1)),
            "priority_score": float(r["fill_level"]) / 100.0,
        }
        for _, r in candidates_df.iterrows()
    ]

    # 10 trucks with 1,500 kg capacity and 8h (480 min) shifts
    trucks = [
        {
            "id": i + 1,
            "truck_code": f"TRUCK-{i + 1:02d}",
            "capacity_kg": 1500,
            "shift_duration_minutes": 480,
            "status": "available",
        }
        for i in range(10)
    ]

    greedy = greedy_nearest_feasible(depot, trucks, bins)
    ortools_res = solve_ortools_cvrp(
        depot,
        trucks,
        bins,
        average_speed_kmh=AVG_SPEED_KMH,
        service_minutes_per_stop=SERVICE_MIN_PER_STOP,
        fuel_litres_per_km=FUEL_L_PER_KM,
        co2_kg_per_litre=CO2_KG_PER_L,
        time_limit_seconds=5,
    )

    # Dynamic reassignment test: mark TRUCK-01 & TRUCK-02 unavailable and re-solve
    degraded_trucks = [dict(t) for t in trucks]
    degraded_trucks[0]["status"] = "maintenance"
    degraded_trucks[1]["status"] = "maintenance"
    reassigned = solve_ortools_cvrp(
        depot,
        degraded_trucks,
        bins,
        average_speed_kmh=AVG_SPEED_KMH,
        service_minutes_per_stop=SERVICE_MIN_PER_STOP,
        fuel_litres_per_km=FUEL_L_PER_KM,
        co2_kg_per_litre=CO2_KG_PER_L,
        time_limit_seconds=4,
    )

    gm = greedy["metrics"]
    om = ortools_res["metrics"]
    dist_saved_pct = round(((om["total_distance_km"] - gm["total_distance_km"]) / max(0.1, gm["total_distance_km"])) * 100.0, 2)
    fuel_saved_pct = round(((om["fuel_litres"] - gm["fuel_litres"]) / max(0.1, gm["fuel_litres"])) * 100.0, 2)
    time_saved_pct = round(((om["estimated_travel_time_min"] - gm["estimated_travel_time_min"]) / max(0.1, gm["estimated_travel_time_min"])) * 100.0, 2)

    # Also benchmark pure-distance OR-Tools on a feasible 40-bin subset (same exact stops as Greedy!)
    feasible_40 = sorted(bins, key=lambda b: b["priority_score"], reverse=True)[:40]
    for b in feasible_40:
        b["priority_score"] = 5.0  # force visiting all 40 stops for fair apples-to-apples distance comparison
    greedy_40 = greedy_nearest_feasible(depot, trucks, feasible_40)
    ortools_40 = solve_ortools_cvrp(
        depot,
        trucks,
        feasible_40,
        average_speed_kmh=AVG_SPEED_KMH,
        service_minutes_per_stop=SERVICE_MIN_PER_STOP,
        fuel_litres_per_km=FUEL_L_PER_KM,
        co2_kg_per_litre=CO2_KG_PER_L,
        time_limit_seconds=4,
    )
    g40m, o40m = greedy_40["metrics"], ortools_40["metrics"]
    same_set_dist_delta = round(((o40m["total_distance_km"] - g40m["total_distance_km"]) / max(0.1, g40m["total_distance_km"])) * 100.0, 2)
    same_set_co2_saved = round(g40m["co2_kg"] - o40m["co2_kg"], 2)

    report = {
        "benchmark_setup": {
            "source": "Deliver_data real container coordinates (latest snapshot, fill >= 60%)",
            "candidate_containers": len(bins),
            "fleet_trucks": len(trucks),
            "truck_capacity_kg": 1500,
            "shift_limit_min": 480,
            "depot": depot,
            "assumptions": {
                "bulk_density_kg_per_litre": 0.08,
                "average_speed_kmh": AVG_SPEED_KMH,
                "service_minutes_per_stop": SERVICE_MIN_PER_STOP,
                "fuel_litres_per_km": FUEL_L_PER_KM,
                "co2_kg_per_litre_diesel": CO2_KG_PER_L,
            },
        },
        "greedy_baseline": gm,
        "ortools_cvrp": om,
        "delta_ortools_vs_greedy": {
            "distance_pct": dist_saved_pct,
            "travel_time_pct": time_saved_pct,
            "fuel_pct": fuel_saved_pct,
            "co2_kg_saved": round(gm["co2_kg"] - om["co2_kg"], 2),
        },
        "same_40_bin_comparison": {
            "greedy": g40m,
            "ortools_cvrp": o40m,
            "distance_pct": same_set_dist_delta,
            "co2_kg_saved": same_set_co2_saved,
        },
        "dynamic_reassignment_test": {
            "unavailable_trucks": ["TRUCK-01", "TRUCK-02"],
            "metrics": reassigned["metrics"],
            "status": "ok" if reassigned["metrics"]["coverage_pct"] >= om["coverage_pct"] else "partial",
        },
    }

    (REPORTS_DIR / "phase3_routing_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")

    # Visual comparison chart
    fig, axes = plt.subplots(1, 3, figsize=(12.5, 4.0))
    fig.patch.set_facecolor(BG)
    labels = ["Greedy", "OR-Tools CVRP"]

    axes[0].bar(labels, [gm["total_distance_km"], om["total_distance_km"]], color=[ORANGE, FOREST], edgecolor=INK)
    axes[0].set_title(f"Total Distance (km) [{dist_saved_pct:+.1f}%]")
    axes[0].set_ylabel("km")

    axes[1].bar(labels, [gm["estimated_travel_time_min"], om["estimated_travel_time_min"]], color=[ORANGE, FOREST], edgecolor=INK)
    axes[1].set_title(f"Travel Time (min) [{time_saved_pct:+.1f}%]")
    axes[1].set_ylabel("minutes")

    axes[2].bar(labels, [gm["co2_kg"], om["co2_kg"]], color=[ORANGE, FOREST], edgecolor=INK)
    axes[2].set_title(f"CO₂ Emissions (kg) [{fuel_saved_pct:+.1f}%]")
    axes[2].set_ylabel("kg CO₂")

    fig.tight_layout()
    fig.savefig(CHARTS_DIR / "11_greedy_vs_ortools_routing.png", dpi=130)
    plt.close(fig)

    print("\nGreedy Baseline :", json.dumps(gm))
    print("OR-Tools CVRP   :", json.dumps(om))
    print("Delta (vs Greedy):", json.dumps(report["delta_ortools_vs_greedy"]))
    print("Dynamic Reassign:", json.dumps(reassigned["metrics"]))
    print("Saved -> ml/reports/phase3_routing_report.json")


if __name__ == "__main__":
    main()
