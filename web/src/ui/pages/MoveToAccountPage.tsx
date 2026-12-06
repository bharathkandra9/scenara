import { ArrowRight, CloudUpload, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkspaceApi } from "../../api/workspace";
import type { BrowserWorkspace } from "../../local/browserWorkspace";
import { movedPath, moveToAccount, type MoveProgress } from "../../local/moveToAccount";
import { Button } from "../components/Button";
import { Callout } from "../components/Feedback";
import { errorMessage } from "../useAsync";

export interface MoveToAccountPageProps {
  browser: BrowserWorkspace;
  account: WorkspaceApi;
  email: string;
  /** Called when the move is done, or put off. */
  onDone: () => void;
}

/**
 * Shown after signing in when this browser holds work made without an
 * account: moves it into the account, then carries on where the person was.
 */
export function MoveToAccountPage({ browser, account, email, onDone }: MoveToAccountPageProps) {
  const [progress, setProgress] = useState<MoveProgress>({ done: 0, total: 0 });
  const [error, setError] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);
  const started = useRef(-1);

  const run = useCallback(async () => {
    setError(undefined);
    try {
      const moved = await moveToAccount(browser, account, setProgress);
      const here = location.pathname + location.search;
      const there = movedPath(here, moved);
      if (there !== here) history.replaceState(null, "", there);
      onDone();
    } catch (e) {
      setError(e);
    }
  }, [browser, account, onDone]);

  useEffect(() => {
    // Once per attempt, also under React's development double effects.
    if (started.current === attempt) return;
    started.current = attempt;
    void run();
  }, [attempt, run]);

  const percent = progress.total === 0 ? 0 : Math.round((progress.done / progress.total) * 100);
  return (
    <main className="center-state" style={{ height: "100%" }}>
      <div style={{ maxWidth: "26rem" }}>
        <span className="empty-icon"><CloudUpload size={22} aria-hidden /></span>
        <h1 style={{ fontSize: "var(--text-xl)" }}>Moving your work to your account</h1>
        <p>The projects you made in this browser are being added to <strong>{email}</strong>, so they sync across your devices and you can share them.</p>
        {error ? (
          <>
            <Callout tone="danger">Not everything was moved yet. Nothing is lost: it is still in this browser. {errorMessage(error)}</Callout>
            <div style={{ display: "flex", gap: "var(--space-2)", justifyContent: "center" }}>
              <Button variant="primary" icon={RefreshCw} onClick={() => setAttempt((a) => a + 1)}>Try again</Button>
              <Button icon={ArrowRight} onClick={onDone}>Not now</Button>
            </div>
          </>
        ) : (
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label="Moving your work">
            <div className="progress-bar" style={{ width: `${percent}%` }} />
          </div>
        )}
      </div>
    </main>
  );
}
