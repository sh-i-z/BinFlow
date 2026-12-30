import type { HTMLAttributes } from "react";
import { cn } from "../../lib/utils";

export type BadgeVariant = "default" | "sage" | "ochre" | "rust" | "charcoal" | "outline";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
    variant?: BadgeVariant;
}

export function Badge({ className, variant = "default", ...props }: BadgeProps) {
    return <span className={cn("ui-badge", `ui-badge-${variant}`, className)} {...props} />;
}
