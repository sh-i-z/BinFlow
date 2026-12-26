import { latLngToCell, cellToBoundary } from "h3-js";

export const getBinCell = (
    latitude: number,
    longitude: number,
    resolution: number = 8
): string => {
    return latLngToCell(latitude, longitude, resolution);
};

export const getHexagonBoundary = (cellId: string) => {
    return cellToBoundary(cellId);
};
