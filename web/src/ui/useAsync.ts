import { useCallback, useEffect, useRef, useState } from "react";

export type AsyncState<T> =
  | { status: "loading" }
  | { status: "ready"; value: T }
  | { status: "failed"; error: unknown };

/**
 * Runs load on mount, when deps change and on reload(), ignoring results
 * that arrive after unmount or after a newer load started. A change of deps
 * shows loading again; reload() keeps the current value on screen until
 * the new one arrives, so refreshing never flickers.
 */
export function useAsync<T>(load: () => Promise<T>, deps: readonly unknown[]): [AsyncState<T>, () => void] {
  const [state, setState] = useState<AsyncState<T>>({ status: "loading" });
  const [generation, setGeneration] = useState(0);
  const lastDeps = useRef(deps);
  useEffect(() => {
    let current = true;
    const changed = lastDeps.current.length !== deps.length || lastDeps.current.some((d, i) => !Object.is(d, deps[i]));
    lastDeps.current = deps;
    if (changed) setState({ status: "loading" });
    load().then(
      (value) => current && setState({ status: "ready", value }),
      (error: unknown) => current && setState({ status: "failed", error }),
    );
    return () => {
      current = false;
    };
    // The caller lists the inputs of load in deps.
  }, [...deps, generation]);
  const reload = useCallback(() => setGeneration((g) => g + 1), []);
  return [state, reload];
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
