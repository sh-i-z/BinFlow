import type { ButtonHTMLAttributes } from "react";
import { cn } from "../../lib/utils";

export type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: ButtonVariant;
    size?: ButtonSize;
}

export function Button({
    className,
    variant = "primary",
    size = "md",
    type = "button",
    ...props
}: ButtonProps) {
    return (
        <button
            type={type}
            className={cn("ui-btn", `ui-btn-${variant}`, `ui-btn-${size}`, className)}
            {...props}
        />
    );
}
