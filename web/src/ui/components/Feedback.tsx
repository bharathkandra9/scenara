import { CircleExclamationPoint, Info, OctagonExclamationPoint, RefreshCw, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "./Button";

export function Callout({ tone = "info", children, action }: { tone?: "info" | "danger" | "warning"; children: ReactNode; action?: ReactNode }) {
  const Icon = tone === "danger" ? OctagonExclamationPoint : tone === "warning" ? CircleExclamationPoint : Info;
  return (
    <div className={`callout callout-${tone}`} role={tone === "danger" ? "alert" : "status"}>
      <Icon size={16} aria-hidden />
      <div>{children}</div>
      {action}
    </div>
  );
}

/** A failed load, with a way to try again. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Callout tone="danger" action={<Button size="sm" icon={RefreshCw} onClick={onRetry}>Try again</Button>}>
      {message}
    </Callout>
  );
}

export interface EmptyStateProps {
  icon: LucideIcon;
  /** A picture to show in place of the icon. */
  art?: ReactNode;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}

export function EmptyState({ icon: Icon, art, title, children, actions }: EmptyStateProps) {
  return (
    <div className="empty" data-art={art ? "" : undefined}>
      {art ?? <span className="empty-icon"><Icon size={22} aria-hidden /></span>}
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {actions && <div className="empty-actions">{actions}</div>}
    </div>
  );
}

export function Skeleton({ width, height = "1rem", radius }: { width?: string; height?: string; radius?: string }) {
  return <span className="skeleton" aria-hidden style={{ display: "block", width, height, ...(radius ? { borderRadius: radius } : {}) }} />;
}

export function Badge({ tone, children }: { tone?: "accent" | "success" | "warning" | "danger" | undefined; children: ReactNode }) {
  return <span className={tone ? `badge badge-${tone}` : "badge"}>{children}</span>;
}
