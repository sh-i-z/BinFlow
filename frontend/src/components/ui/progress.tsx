import type { HTMLAttributes } from "react";
import { cn } from "../../lib/utils";

export interface ProgressProps extends HTMLAttributes<HTMLDivElement> {
    value: number;
    tone?: "sage" | "ochre" | "rust" | "charcoal";
}

export function Progress({ value, tone = "sage", className, ...props }: ProgressProps) {
    const clamped = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
    return (
        <div
            className={cn("ui-progress", className)}
            role="progressbar"
            aria-valuenow={Math.round(clamped)}
            aria-valuemin={0}
            aria-valuemax={100}
            {...props}
        >
            <div className={cn("ui-progress-fill", `tone-${tone}`)} style={{ width: `${clamped}%` }} />
        </div>
    );
}
