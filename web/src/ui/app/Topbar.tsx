import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { SidebarToggle } from "./Shell";

export interface Crumb {
  label: string;
  to?: string;
}

/** The bar above each page: where you are, and that page's main actions. */
export function Topbar({ crumbs, children }: { crumbs: Crumb[]; children?: ReactNode }) {
  return (
    <header className="topbar">
      <SidebarToggle />
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <ol>
          {crumbs.map((c, i) => {
            const last = i === crumbs.length - 1;
            return (
              <li key={i}>
                {i > 0 && <ChevronRight size={14} className="sep" aria-hidden />}
                {last || !c.to ? <span aria-current={last ? "page" : undefined}>{c.label}</span> : <Link to={c.to}>{c.label}</Link>}
              </li>
            );
          })}
        </ol>
      </nav>
      {children && <div className="topbar-actions">{children}</div>}
    </header>
  );
}
