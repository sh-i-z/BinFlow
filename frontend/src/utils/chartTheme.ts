export interface ChartPalette {
    bg: string;
    panel: string;
    grid: string;
    axis: string;
    ink: string;
    muted: string;
    green: string;
    yellow: string;
    orange: string;
    red: string;
    charcoal: string;
    tooltipBg: string;
    tooltipBorder: string;
}

/**
 * Distinct, coordinated chart palettes (maintaining warm beige/cream day & deep emerald night identity)
 */
export const TRUCK_ROUTE_COLORS = [
    "#1E40AF", // Cobalt Blue
    "#6D28D9", // Deep Violet
    "#0F766E", // Deep Teal
    "#9D174D", // Berry Plum
    "#334155", // Slate Charcoal
    "#166534", // Forest Green
];

export const CHART_COLORS = {
    routing: {
        greedy: "#A95776",      // Dusty Rose
        ortools: "#405E78",     // Slate Blue
    },
    truckLoad: {
        load: "#315B43",        // Forest Green
        capacity: "#C49A36",    // Muted Gold
        accent: "#718A9B",      // Blue Grey
    },
    mlRegression: {
        mae: "#557FA6",         // Powder Blue
        rmse: "#986C96",        // Lavender
    },
    overflowCls: {
        precision: "#56856A",   // Sage
        recall: "#C49A32",      // Mustard
        f1: "#B9674F",          // Terracotta
    },
    strategy: {
        cost: "#6179AB",        // Periwinkle
        overflows: "#AD7049",   // Clay
        series: [
            "#6179AB", // Periwinkle
            "#AD7049", // Clay
            "#718D5B", // Sage
            "#9173A5", // Lavender
            "#B58E32", // Gold
            "#4E8582", // Teal
        ],
    },
    binFill: {
        low: "#56866A",
        medium: "#BBA04F",
        high: "#C47B49",
        critical: "#A94E46",
    },
    fleetUtil: {
        primary: "#405D8A",     // Denim Blue
        mist: "#829BAD",        // Mist Blue
        gold: "#BD983E",        // Gold
    },
    fuelCo2: {
        teal: "#39766E",        // Deep Teal
        eucalyptus: "#7C9F88",  // Eucalyptus
        clay: "#AD7450",        // Clay
    },
} as const;

export function getChartPalette(dusk: boolean): ChartPalette {
    if (dusk) {
        return {
            bg: "#0e1512",
            panel: "#151f1b",
            grid: "#26362f",
            axis: "#95aa9e",
            ink: "#eef3f0",
            muted: "#95aa9e",
            green: "#48a868",
            yellow: "#dfb236",
            orange: "#e07a32",
            red: "#d9503d",
            charcoal: "#b7c6be",
            tooltipBg: "#1a2621",
            tooltipBorder: "#32463d",
        };
    }
    return {
        bg: "#eae4d3",
        panel: "#f9f6ee",
        grid: "#dfd8c5",
        axis: "#615b4f",
        ink: "#231f1a",
        muted: "#6d6558",
        green: "#56866A",
        yellow: "#BBA04F",
        orange: "#C47B49",
        red: "#A94E46",
        charcoal: "#2f3934",
        tooltipBg: "#fcfaf4",
        tooltipBorder: "#d2c9b3",
    };
}
