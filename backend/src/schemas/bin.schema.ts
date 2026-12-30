import { z } from "zod";

export const WASTE_TYPES = ["general", "organic", "recyclable", "hazardous"] as const;
export const BIN_STATUSES = ["active", "inactive"] as const;
export const LOCATION_TYPES = ["residential", "market", "office", "park"] as const;

// Create a new bin
export const binSchema = z.object({
    name: z.string()
        .trim()
        .min(1, "Bin name is required")
        .max(100),

    latitude: z.number()
        .min(-90)
        .max(90),

    longitude: z.number()
        .min(-180)
        .max(180),

    fill_level: z.number()
        .min(0)
        .max(100),

    max_waste_capacity_kg: z.number()
        .positive("Bin capacity must be greater than 0")
        .optional(),

    fill_rate_per_tick: z.number()
        .min(0)
        .max(25)
        .optional(),

    location_type: z.enum(LOCATION_TYPES).optional(),
    waste_type: z.enum(WASTE_TYPES).optional(),
    status: z.enum(BIN_STATUSES).optional(),
});

// Update bin details
export const updateBinSchema = z.object({
    name: z.string()
        .trim()
        .min(1)
        .max(100)
        .optional(),

    latitude: z.number()
        .min(-90)
        .max(90)
        .optional(),

    longitude: z.number()
        .min(-180)
        .max(180)
        .optional(),

    fill_level: z.number()
        .min(0)
        .max(100)
        .optional(),

    max_waste_capacity_kg: z.number()
        .positive()
        .optional(),

    fill_rate_per_tick: z.number()
        .min(0)
        .max(25)
        .optional(),

    location_type: z.enum(LOCATION_TYPES).optional(),
    waste_type: z.enum(WASTE_TYPES).optional(),
    status: z.enum(BIN_STATUSES).optional(),
}).refine(
    (data) => Object.keys(data).length > 0,
    "At least one field must be provided"
);

// TypeScript types
export type BinInput = z.infer<typeof binSchema>;
export type UpdateBinInput = z.infer<typeof updateBinSchema>;
