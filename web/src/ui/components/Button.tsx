import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { LoaderCircle, type LucideIcon } from "lucide-react";
import { Tip } from "./Tooltip";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  icon?: LucideIcon;
  /** Shows a spinner and blocks clicks while an action runs. */
  busy?: boolean;
  block?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", icon: Icon, busy = false, block = false, className, children, disabled, type = "button", ...rest },
  ref,
) {
  const classes = ["btn", `btn-${variant}`, size !== "md" && `btn-${size}`, block && "btn-block", className].filter(Boolean).join(" ");
  const iconSize = size === "sm" ? 14 : 16;
  return (
    <button ref={ref} type={type} className={classes} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <LoaderCircle size={iconSize} className="spinner" aria-hidden /> : Icon && <Icon size={iconSize} aria-hidden />}
      {children}
    </button>
  );
});

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: LucideIcon;
  /** The accessible name, also shown as a tooltip. */
  label: string;
  keys?: string[];
  size?: "sm" | "md";
  tooltipSide?: "top" | "right" | "bottom" | "left";
  /** Leave the tooltip out, for buttons inside a menu trigger that has its own. */
  noTooltip?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon: Icon, label, keys, size = "md", tooltipSide, noTooltip, className, type = "button", ...rest },
  ref,
) {
  const button = (
    <button ref={ref} type={type} aria-label={label} className={["icon-btn", size === "sm" && "icon-btn-sm", className].filter(Boolean).join(" ")} {...rest}>
      <Icon size={size === "sm" ? 15 : 17} aria-hidden />
    </button>
  );
  if (noTooltip) return button;
  return <Tip label={label} {...(keys ? { keys } : {})} {...(tooltipSide ? { side: tooltipSide } : {})}>{button}</Tip>;
});

export function Spinner({ size = 16, label = "Loading" }: { size?: number; label?: string }) {
  return <LoaderCircle size={size} className="spinner" role="status" aria-label={label} />;
}

export function ButtonRow({ children }: { children: ReactNode }) {
  return <div className="page-header-actions">{children}</div>;
}
