import { RefreshCw, CircleExclamationPoint } from "lucide-react";
import { useRouteError } from "react-router";
import { Button } from "../components/Button";
import { errorMessage } from "../useAsync";

/** Shown when a screen fails to render, instead of a blank window. */
export function RouteError() {
  const error = useRouteError();
  return (
    <div className="center-state" role="alert">
      <div>
        <span className="empty-icon"><CircleExclamationPoint size={22} aria-hidden /></span>
        <h1 style={{ fontSize: "var(--text-xl)" }}>Something went wrong</h1>
        <p>This screen hit an unexpected problem. Your saved work is not affected.</p>
        <p className="subtle" style={{ fontSize: "var(--text-sm)" }}>{errorMessage(error)}</p>
        <Button icon={RefreshCw} onClick={() => location.reload()}>Reload</Button>
      </div>
    </div>
  );
}
