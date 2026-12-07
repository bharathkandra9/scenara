import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import type { DocumentMeta, Project, Role } from "../../api/client";
import type { DocumentSync, SyncStatus } from "../../sync/documentSync";
import { LiveFeed, defaultLiveFeedOptions } from "../../sync/liveFeed";
import { useApp } from "../app/context";
import { Button } from "../components/Button";
import { Callout } from "../components/Feedback";

/** An open document, of any kind: what the document pages share. */
export interface Session {
  meta: DocumentMeta;
  project: Project;
  sync: DocumentSync;
  readOnly: boolean;
  /** The user's role in the project: in the account, for a synced desktop document. */
  role: Role;
  /** On the desktop, a synced document also syncs with the account, sharing the same Yjs document. */
  remote?: { id: string; sync: DocumentSync };
}

/** How an open document's syncing is going. */
export interface SessionStatus {
  status: SyncStatus;
  syncError: string | undefined;
  /** How syncing with the account is going, for a synced desktop document. */
  remoteStatus: SyncStatus | undefined;
}

/**
 * Hears about other people's changes while a document is open: from the
 * server on the web, and through the sidecar for a synced desktop document.
 */
export function useLiveUpdates(session: Session): { live: boolean; connected: boolean; accessEnded: boolean } {
  const { platform, me, desktop } = useApp();
  const [connected, setConnected] = useState(false);
  const [accessEnded, setAccessEnded] = useState(false);
  const { remote, sync, meta } = session;
  const livePath = (id: string) => `/api/v1/documents/${encodeURIComponent(id)}/live`;
  const liveUrl = remote && desktop
    ? desktop.liveUrl(livePath(remote.id))
    : me.live ? platform.liveUrl(livePath(meta.id)) : null;
  const liveSync = remote?.sync ?? sync;

  useEffect(() => {
    const feed = liveUrl
      ? new LiveFeed(liveUrl, (latestSeq) => void liveSync.catchUp(latestSeq), {
          ...defaultLiveFeedOptions,
          onConnected: setConnected,
          onAccessEnded: () => setAccessEnded(true),
        })
      : undefined;
    feed?.start();
    return () => feed?.stop();
  }, [liveSync, liveUrl]);

  return { live: liveUrl !== null, connected, accessEnded };
}

/** Warnings about access and connection, shown above a document. */
export function SyncWarnings({ session, state, accessEnded, noun }: {
  session: Session;
  state: SessionStatus;
  accessEnded: boolean;
  /** What the document is, for the messages: "screenplay", "story". */
  noun: string;
}) {
  const navigate = useNavigate();
  const { desktop } = useApp();
  return (
    <>
      {accessEnded && (
        <div style={{ padding: "var(--space-3) var(--space-4) 0" }}>
          <Callout tone="danger" action={<Button size="sm" onClick={() => navigate("/")}>Back to projects</Button>}>
            Your access to this {noun} was removed. Changes you make now will not be saved.
          </Callout>
        </div>
      )}
      {state.syncError && state.status === "retrying" && !accessEnded && (
        <div style={{ padding: "var(--space-3) var(--space-4) 0" }}>
          <Callout tone="warning">Can’t reach the server. Your changes are kept and will be saved automatically when the connection returns.</Callout>
        </div>
      )}
      {state.status === "failed" && !accessEnded && (
        <div style={{ padding: "var(--space-3) var(--space-4) 0" }}>
          <Callout tone="danger">
            Your latest changes couldn’t be saved{state.syncError ? ` (${state.syncError.replace(/\.$/, "")})` : ""}. The {noun} may have been deleted, or your access changed. Copy anything you need to keep before leaving.
          </Callout>
        </div>
      )}
      {desktop?.links.documents[session.meta.id] && state.remoteStatus === "retrying" && !accessEnded && (
        <div style={{ padding: "var(--space-3) var(--space-4) 0" }}>
          <Callout tone="warning">Can’t reach your account. Your changes are saved on this computer and will sync when the connection returns.</Callout>
        </div>
      )}
    </>
  );
}
