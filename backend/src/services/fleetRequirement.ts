export type FleetRequirementStatus =
    | "sufficient"
    | "insufficient"
    | "excess"
    | "fully_utilised";

export interface FleetRequirementInput {
    registeredTrucks: {
        id: number;
        capacity_kg: number;
        shift_duration_minutes: number;
        status: string;
        load_kg?: number;
        shift_used_minutes?: number;
        assigned_bins?: unknown[];
    }[];
    demandBins: {
        id: number;
        fill_level: number;
        estimated_waste_kg: number;
    }[];
    unassignedBinsCount: number;
    minCollectFill: number;
    criticalThreshold: number;
    maxFleetSize?: number;
}

export interface FleetRequirementReport {
    status: FleetRequirementStatus;
    max_fleet_size: number;
    registered_trucks: number;
    available_trucks: number;
    maintenance_trucks: number;
    required_trucks: number;
    dispatched_trucks: number;
    standby_trucks: number;
    shortage_trucks: number;
    total_demand_kg: number;
    available_capacity_kg: number;
    critical_bins_count: number;
    headline: string;
    reasons: string[];
}

/**
 * Dynamically computes required trucks, standby count, shortage, and plain-English
 * explanations from actual demand, capacity, shift usage, and maintenance status.
 */
export function computeFleetRequirement(
    input: FleetRequirementInput
): FleetRequirementReport {
    const maxFleetSize = input.maxFleetSize ?? 10;
    const registered = input.registeredTrucks;
    const maintenanceTrucks = registered.filter((t) => t.status === "maintenance");
    const availableTrucks = registered.filter((t) => t.status !== "maintenance");

    const urgentBins = input.demandBins.filter((b) => b.fill_level >= input.minCollectFill);
    const criticalBins = urgentBins.filter((b) => b.fill_level > input.criticalThreshold);
    const totalDemandKg = Math.round(
        urgentBins.reduce((sum, b) => sum + Math.max(0, b.estimated_waste_kg), 0)
    );

    const avgCap =
        availableTrucks.length > 0
            ? availableTrucks.reduce((s, t) => s + t.capacity_kg, 0) / availableTrucks.length
            : registered.length > 0
                ? registered.reduce((s, t) => s + t.capacity_kg, 0) / registered.length
                : 1000;

    const avgShift =
        availableTrucks.length > 0
            ? availableTrucks.reduce((s, t) => s + t.shift_duration_minutes, 0) / availableTrucks.length
            : 480;

    const availableCapacityKg = Math.round(
        availableTrucks.reduce((s, t) => s + t.capacity_kg, 0)
    );

    // Trucks actually assigned stops by the planner
    const dispatchedTrucks = availableTrucks.filter(
        (t) => (t.assigned_bins?.length ?? 0) > 0
    ).length;

    // Estimate extra trucks needed if bins remained unassigned due to shift/capacity ceiling
    let extraRequired = 0;
    if (input.unassignedBinsCount > 0) {
        const remainingLoadKg = Math.max(0, totalDemandKg - availableCapacityKg);
        const capExtra = remainingLoadKg > 0 ? Math.ceil(remainingLoadKg / Math.max(1, avgCap)) : 0;
        const avgBinKg = urgentBins.length > 0 ? totalDemandKg / urgentBins.length : 50;
        const shiftExtra = Math.ceil((input.unassignedBinsCount * Math.max(10, avgBinKg)) / Math.max(1, avgCap));
        extraRequired = Math.max(1, capExtra, shiftExtra);
    }

    const requiredTrucks =
        urgentBins.length === 0 ? 0 : Math.max(dispatchedTrucks + extraRequired, totalDemandKg > 0 ? 1 : 0);

    const shortageTrucks = Math.max(0, requiredTrucks - availableTrucks.length);
    const standbyTrucks = Math.max(0, availableTrucks.length - dispatchedTrucks);

    let status: FleetRequirementStatus;
    let headline: string;

    if (shortageTrucks > 0) {
        status = "insufficient";
        headline = `${requiredTrucks} truck${requiredTrucks === 1 ? "" : "s"} required, but only ${availableTrucks.length} ${availableTrucks.length === 1 ? "is" : "are"} available. Shortage: ${shortageTrucks} truck${shortageTrucks === 1 ? "" : "s"}.`;
    } else if (availableTrucks.length > 0 && requiredTrucks === availableTrucks.length) {
        status = "fully_utilised";
        headline = `All ${availableTrucks.length} available truck${availableTrucks.length === 1 ? "" : "s"} are required for the current collection demand.`;
    } else if (standbyTrucks >= 3) {
        status = "excess";
        headline = `Only ${requiredTrucks} truck${requiredTrucks === 1 ? "" : "s"} required today. Remaining ${standbyTrucks} trucks are not needed for this collection plan.`;
    } else {
        status = "sufficient";
        headline = `${requiredTrucks} truck${requiredTrucks === 1 ? "" : "s"} required. ${availableTrucks.length} available. ${standbyTrucks} truck${standbyTrucks === 1 ? "" : "s"} can remain on standby.`;
    }

    const reasons: string[] = [];
    if (totalDemandKg > availableCapacityKg) {
        reasons.push(
            `Total collection load (${totalDemandKg} kg) exceeds single-round available capacity (${availableCapacityKg} kg).`
        );
    }
    if (input.unassignedBinsCount > 0) {
        reasons.push(
            `${input.unassignedBinsCount} bin${input.unassignedBinsCount === 1 ? "" : "s"} remained unassigned due to shift-duration (${Math.round(avgShift)} min) or capacity constraints.`
        );
    }
    if (criticalBins.length > 0) {
        reasons.push(
            `${criticalBins.length} critical bin${criticalBins.length === 1 ? "" : "s"} (>${input.criticalThreshold}% fill) require priority service.`
        );
    }
    if (maintenanceTrucks.length > 0) {
        reasons.push(
            `${maintenanceTrucks.length} truck${maintenanceTrucks.length === 1 ? "" : "s"} excluded due to maintenance status.`
        );
    }
    if (standbyTrucks > 0 && shortageTrucks === 0) {
        reasons.push(
            `Available trucks cover current demand; dispatching extra trucks would raise daily operational cost unnecessarily.`
        );
    }
    if (reasons.length === 0) {
        reasons.push("No urgent bins cross the configured collection threshold.");
    }

    return {
        status,
        max_fleet_size: maxFleetSize,
        registered_trucks: registered.length,
        available_trucks: availableTrucks.length,
        maintenance_trucks: maintenanceTrucks.length,
        required_trucks: requiredTrucks,
        dispatched_trucks: dispatchedTrucks,
        standby_trucks: standbyTrucks,
        shortage_trucks: shortageTrucks,
        total_demand_kg: totalDemandKg,
        available_capacity_kg: availableCapacityKg,
        critical_bins_count: criticalBins.length,
        headline,
        reasons,
    };
}
