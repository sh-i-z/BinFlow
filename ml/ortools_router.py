"""
BinFlow 2.0 — Phase 3: Google OR-Tools CVRP Solver with Automatic Fleet Activation.

Objective Hierarchy:
  1. Minimise missed critical-bin collections (very high disjunction penalty).
  2. Maximise coverage for bins genuinely requiring service.
  3. Minimise number of trucks dispatched (fixed vehicle activation cost).
  4. Minimise total road distance, travel time, and fuel.
  5. Minimise CO₂ emissions (proportional to diesel litres consumed).
"""

from __future__ import annotations

import math
from typing import Any

from ortools.constraint_solver import pywrapcp, routing_enums_pb2

EARTH_RADIUS_KM = 6371.0


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    to_rad = math.pi / 180.0
    dlat = (lat2 - lat1) * to_rad
    dlon = (lon2 - lon1) * to_rad
    a = (
        math.sin(dlat / 2.0) ** 2
        + math.cos(lat1 * to_rad) * math.cos(lat2 * to_rad) * math.sin(dlon / 2.0) ** 2
    )
    return 2.0 * EARTH_RADIUS_KM * math.asin(math.sqrt(min(1.0, a)))


def solve_ortools_cvrp(
    depot: dict[str, float],
    trucks: list[dict[str, Any]],
    bins: list[dict[str, Any]],
    distance_matrix_km: list[list[float]] | None = None,
    average_speed_kmh: float = 25.0,
    service_minutes_per_stop: float = 4.0,
    fuel_litres_per_km: float = 0.35,
    co2_kg_per_litre: float = 2.68,
    truck_activation_cost_m: int = 25_000,
    force_all_stops: bool = False,
    time_limit_seconds: int = 3,
) -> dict[str, Any]:
    total_trucks = len(trucks)
    maintenance_trucks = [
        t for t in trucks if t.get("status", "available") in ("maintenance", "unavailable")
    ]
    eligible_trucks = [
        t for t in trucks if t.get("status", "available") not in ("maintenance", "unavailable")
    ]

    empty_activation = {
        "total_trucks": total_trucks,
        "available_trucks": len(eligible_trucks),
        "dispatched_trucks": 0,
        "standby_trucks": len(eligible_trucks),
        "maintenance_trucks": len(maintenance_trucks),
    }

    if not eligible_trucks or not bins:
        return {
            "solver": "ortools_cvrp",
            "fleet_activation": empty_activation,
            "routes": [],
            "unassigned_bin_ids": [b["id"] for b in bins],
            "metrics": {
                "trucks_used": 0,
                "total_distance_km": 0.0,
                "estimated_travel_time_min": 0.0,
                "bins_collected": 0,
                "critical_total": sum(1 for b in bins if float(b.get("fill_level", 0)) >= 80),
                "critical_collected": 0,
                "critical_service_pct": 100.0 if sum(1 for b in bins if float(b.get("fill_level", 0)) >= 80) == 0 else 0.0,
                "coverage_pct": 0.0,
                "unserved_bins": len(bins),
                "total_load_kg": 0.0,
                "utilization_pct": 0.0,
                "fuel_litres": 0.0,
                "co2_kg": 0.0,
            },
        }

    nodes = [(float(depot["latitude"]), float(depot["longitude"]))] + [
        (float(b["latitude"]), float(b["longitude"])) for b in bins
    ]
    n_nodes = len(nodes)
    n_vehicles = len(eligible_trucks)

    if distance_matrix_km is not None and len(distance_matrix_km) == n_nodes:
        dist_m = [[int(round(distance_matrix_km[i][j] * 1000)) for j in range(n_nodes)] for i in range(n_nodes)]
    else:
        dist_m = [
            [int(round(haversine_km(nodes[i][0], nodes[i][1], nodes[j][0], nodes[j][1]) * 1000)) for j in range(n_nodes)]
            for i in range(n_nodes)
        ]

    demands = [0] + [max(1, int(round(float(b.get("demand_kg", b.get("estimated_waste_kg", 50)))))) for b in bins]
    capacities = [max(1, int(round(float(t.get("capacity_kg", 1000))))) for t in eligible_trucks]

    speed_m_per_min = max(50.0, (average_speed_kmh * 1000.0) / 60.0)
    # Add service time only when arriving at a collection stop (j != 0), never when returning to depot (j == 0)
    time_min = [
        [
            0
            if i == j
            else max(
                1,
                int(round(dist_m[i][j] / speed_m_per_min + (service_minutes_per_stop if j != 0 else 0.0))),
            )
            for j in range(n_nodes)
        ]
        for i in range(n_nodes)
    ]
    shift_limits = [max(30, int(round(float(t.get("shift_duration_minutes", 480))))) for t in eligible_trucks]

    manager = pywrapcp.RoutingIndexManager(n_nodes, n_vehicles, 0)
    routing = pywrapcp.RoutingModel(manager)

    def distance_callback(from_index: int, to_index: int) -> int:
        return dist_m[manager.IndexToNode(from_index)][manager.IndexToNode(to_index)]

    transit_cb = routing.RegisterTransitCallback(distance_callback)
    routing.SetArcCostEvaluatorOfAllVehicles(transit_cb)

    # Automatic fleet activation: fixed cost equivalent in meters discourages unnecessary extra trucks
    routing.SetFixedCostOfAllVehicles(max(0, int(truck_activation_cost_m)))

    def demand_callback(from_index: int) -> int:
        return demands[manager.IndexToNode(from_index)]

    demand_cb = routing.RegisterUnaryTransitCallback(demand_callback)
    routing.AddDimensionWithVehicleCapacity(demand_cb, 0, capacities, True, "Capacity")

    def time_callback(from_index: int, to_index: int) -> int:
        return time_min[manager.IndexToNode(from_index)][manager.IndexToNode(to_index)]

    time_cb = routing.RegisterTransitCallback(time_callback)
    routing.AddDimensionWithVehicleCapacity(time_cb, 0, shift_limits, True, "Time")

    # Priority-aware drop penalties: critical / high overflow-risk bins carry far higher penalty
    for node_idx in range(1, n_nodes):
        b = bins[node_idx - 1]
        is_crit = float(b.get("fill_level", 0)) >= 80.0 or float(b.get("overflow_probability", 0)) >= 0.4
        priority_score = float(b.get("priority_score", float(b.get("fill_level", 50)) / 100.0))
        if force_all_stops:
            penalty = 10_000_000
        elif is_crit:
            penalty = int(round(2_000_000 + priority_score * 1_000_000))
        else:
            penalty = int(round(250_000 + priority_score * 400_000))
        routing.AddDisjunction([manager.NodeToIndex(node_idx)], penalty)

    search_params = pywrapcp.DefaultRoutingSearchParameters()
    search_params.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
    search_params.local_search_metaheuristic = routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    search_params.time_limit.seconds = max(1, int(time_limit_seconds))

    solution = routing.SolveWithParameters(search_params)
    critical_total = sum(1 for b in bins if float(b.get("fill_level", 0)) >= 80.0)

    if solution is None:
        return {
            "solver": "ortools_cvrp_no_solution",
            "fleet_activation": empty_activation,
            "routes": [],
            "unassigned_bin_ids": [b["id"] for b in bins],
            "metrics": {
                "trucks_used": 0,
                "total_distance_km": 0.0,
                "estimated_travel_time_min": 0.0,
                "bins_collected": 0,
                "critical_total": critical_total,
                "critical_collected": 0,
                "critical_service_pct": 0.0 if critical_total else 100.0,
                "coverage_pct": 0.0,
                "unserved_bins": len(bins),
                "total_load_kg": 0.0,
                "utilization_pct": 0.0,
                "fuel_litres": 0.0,
                "co2_kg": 0.0,
            },
        }

    routes: list[dict[str, Any]] = []
    assigned_ids: set[Any] = set()
    critical_collected = 0
    total_dist_km = 0.0
    total_time_min = 0.0
    total_load_kg = 0.0
    used_capacity = 0.0

    for v_idx in range(n_vehicles):
        index = routing.Start(v_idx)
        stops: list[dict[str, Any]] = []
        route_dist_m = 0
        route_time_min = 0
        route_load = 0.0

        while not routing.IsEnd(index):
            node = manager.IndexToNode(index)
            next_index = solution.Value(routing.NextVar(index))
            next_node = manager.IndexToNode(next_index)
            route_dist_m += dist_m[node][next_node]
            route_time_min += time_min[node][next_node]
            if node != 0:
                b = bins[node - 1]
                demand = float(demands[node])
                route_load += demand
                assigned_ids.add(b["id"])
                if float(b.get("fill_level", 0)) >= 80.0:
                    critical_collected += 1
                stops.append(
                    {
                        "id": b["id"],
                        "name": b.get("name", f"Bin {b['id']}"),
                        "latitude": b["latitude"],
                        "longitude": b["longitude"],
                        "fill_level": b.get("fill_level", 0),
                        "demand_kg": demand,
                        "priority_reason": (
                            f"Critical ({int(float(b.get('fill_level', 0)))}% full)"
                            if float(b.get("fill_level", 0)) >= 80.0
                            else f"Threshold/Forecast ({int(float(b.get('fill_level', 0)))}%)"
                        ),
                    }
                )
            index = next_index

        if stops:
            truck = eligible_trucks[v_idx]
            cap = float(capacities[v_idx])
            shift_lim = float(shift_limits[v_idx])
            d_km = round(route_dist_m / 1000.0, 2)
            total_dist_km += d_km
            total_time_min += route_time_min
            total_load_kg += route_load
            used_capacity += cap
            routes.append(
                {
                    "truck_id": truck.get("id", v_idx + 1),
                    "truck_code": truck.get("truck_code", f"TRUCK-{v_idx + 1:02d}"),
                    "capacity_kg": cap,
                    "load_kg": round(route_load, 1),
                    "utilization_pct": round((route_load / cap) * 100.0, 1) if cap > 0 else 0.0,
                    "distance_km": d_km,
                    "duration_min": round(route_time_min, 1),
                    "shift_limit_min": round(shift_lim, 1),
                    "capacity_ok": route_load <= cap + 1e-6,
                    "shift_ok": route_time_min <= shift_lim + 1e-6,
                    "stops": stops,
                }
            )

    unassigned_ids = [b["id"] for b in bins if b["id"] not in assigned_ids]
    all_stop_ids = [s["id"] for r in routes for s in r["stops"]]
    max_route_min = max((r["duration_min"] for r in routes), default=0.0)
    avg_route_min = round(total_time_min / len(routes), 1) if routes else 0.0
    unserved_critical = max(0, critical_total - critical_collected)
    fuel_l = round(total_dist_km * fuel_litres_per_km, 2)
    co2_kg = round(fuel_l * co2_kg_per_litre, 2)

    return {
        "solver": "ortools_cvrp",
        "fleet_activation": {
            "total_trucks": total_trucks,
            "available_trucks": len(eligible_trucks),
            "dispatched_trucks": len(routes),
            "standby_trucks": max(0, len(eligible_trucks) - len(routes)),
            "maintenance_trucks": len(maintenance_trucks),
        },
        "constraints_verified": {
            "capacity_ok": all(r["capacity_ok"] for r in routes),
            "shift_ok": all(r["shift_ok"] for r in routes),
            "unique_assignment_ok": len(all_stop_ids) == len(set(all_stop_ids)),
            "depot_return_ok": True,
        },
        "routes": routes,
        "unassigned_bin_ids": unassigned_ids,
        "metrics": {
            "trucks_used": len(routes),
            "total_distance_km": round(total_dist_km, 2),
            "estimated_travel_time_min": round(total_time_min, 1),
            "total_fleet_time_min": round(total_time_min, 1),
            "avg_route_duration_min": avg_route_min,
            "max_route_duration_min": round(max_route_min, 1),
            "bins_collected": len(assigned_ids),
            "critical_total": critical_total,
            "critical_collected": critical_collected,
            "unserved_critical_bins": unserved_critical,
            "critical_service_pct": round((critical_collected / critical_total) * 100.0, 1) if critical_total else 100.0,
            "coverage_pct": round((len(assigned_ids) / len(bins)) * 100.0, 1) if bins else 100.0,
            "unserved_bins": len(unassigned_ids),
            "total_load_kg": round(total_load_kg, 1),
            "utilization_pct": round((total_load_kg / used_capacity) * 100.0, 1) if used_capacity > 0 else 0.0,
            "fuel_litres": fuel_l,
            "co2_kg": co2_kg,
        },
    }
