import { useEffect, useState } from "react";
import type { Doc } from "yjs";

/** Re-renders when the document changes, from here or anyone else. */
export function useDocVersion(doc: Doc): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    doc.on("update", bump);
    return () => doc.off("update", bump);
  }, [doc]);
  return version;
}
