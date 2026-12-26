export type RouteStop = {
    id: number;
    name: string;
    latitude: number;
    longitude: number;
    fill_level: number;
    estimated_waste_kg?: number;
    priority: string;
};

export type TruckRoute = {
    depot: { latitude: number; longitude: number };
    truckId: number;
    truckCode: string;
    totalStops: number;
    totalDistance: number;
    loadKg: number;
    capacityKg: number;
    route: RouteStop[];
};
