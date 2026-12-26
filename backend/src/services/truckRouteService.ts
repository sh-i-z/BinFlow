import { getLiveFleetPlan } from "./fleetService";

/**
 * Generates a single truck's route from the live database-backed multi-truck plan.
 * Uses the truck's real depot and capacity from PostgreSQL (never hardcoded).
 */
export const generateTruckRoute = async (
    maxStops: number = 10,
    truckId?: number
) => {
    const plan = await getLiveFleetPlan();

    const selectedTruck = truckId !== undefined
        ? plan.trucks.find((t) => t.id === truckId)
        : plan.trucks.find((t) => t.rounds.length > 0) ?? plan.trucks[0];

    if (!selectedTruck) {
        return {
            depot: null,
            truck: null,
            totalStops: 0,
            totalDistance: 0,
            loadKg: 0,
            capacityKg: 0,
            route: []
        };
    }

    const firstRound = selectedTruck.rounds[0];
    const limitedStops = firstRound
        ? firstRound.stops.slice(0, maxStops)
        : [];
    const loadKg = Number(
        limitedStops.reduce((s, b) => s + b.estimated_waste_kg, 0).toFixed(2)
    );

    return {
        depot: {
            latitude: selectedTruck.depot_latitude,
            longitude: selectedTruck.depot_longitude
        },
        truck: {
            id: selectedTruck.id,
            truck_code: selectedTruck.truck_code,
            capacity_kg: selectedTruck.capacity_kg,
            status: selectedTruck.status
        },
        totalStops: limitedStops.length,
        totalDistance: firstRound ? firstRound.distance_km : 0,
        loadKg,
        capacityKg: selectedTruck.capacity_kg,
        route: limitedStops
    };
};
