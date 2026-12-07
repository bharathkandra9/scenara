import * as Y from "yjs";
import { ApiError, fromBase64, type Screenplay, type SyncState } from "../api/client";

// Keeps a Y.Doc in step with a document's update log on the backend
// (ADR 0002). Local edits are queued, merged and sent; nothing is dropped
// from the queue until the server confirms it, so a failed send is retried
// rather than lost (ADR 0003, Consequences).

/** The calls this needs, so tests can supply a fake. */
export interface SyncApi {
  getSyncState(documentId: string, after?: number): Promise<SyncState>;
  appendUpdate(documentId: string, update: Uint8Array): Promise<number>;
  compact(documentId: string, seqThrough: number, state: Uint8Array): Promise<void>;
  putProjection(
    documentId: string,
    projection: { seqThrough: number; stateVector: Uint8Array; formatVersion: number; screenplay: Screenplay },
  ): Promise<void>;
}

/**
 * "retrying": sending failed for a reason that may pass (offline, a server
 * error); it is tried again. "failed": the server refused the changes (the
 * document is gone, or access was removed); they are not retried.
 */
export type SyncStatus = "loading" | "saved" | "saving" | "retrying" | "failed";

/** Whether a failed send can succeed if tried again. */
function isTransient(e: unknown): boolean {
  if (!(e instanceof ApiError)) return true;
  if (e.code === "network_error") return true;
  return e.status >= 500 || e.status === 408 || e.status === 429 || e.status === 0;
}

export interface SyncOptions {
  /** How long to gather keystrokes into one update before sending. */
  flushDelayMs: number;
  /** First retry delay after a failed send; doubles up to maxRetryDelayMs. */
  retryDelayMs: number;
  maxRetryDelayMs: number;
  /** Compact the log after this many updates have been sent. */
  compactEvery: number;
  onStatus?: (status: SyncStatus) => void;
  onError?: (error: unknown) => void;
}

export const defaultSyncOptions: SyncOptions = {
  flushDelayMs: 400,
  retryDelayMs: 1_000,
  maxRetryDelayMs: 30_000,
  compactEvery: 200,
};

export class DocumentSync {
  /**
   * The document. Several syncs can share one, each with its own backend:
   * on the desktop, a synced document is kept in step with the sidecar and
   * the server at once. Each marks the updates it applies with its own
   * origin, so it does not send them back, while the others do pass them on.
   */
  readonly doc: Y.Doc;
  private readonly origin = Symbol("backend");
  private readonly ownsDoc: boolean;
  private pending: Uint8Array[] = [];
  /** The newest seq fetched from the server: the cursor for pulling. */
  private fetchedThrough = 0;
  private sentSinceCompaction = 0;
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private retryDelay: number;
  private flushing: Promise<void> | undefined;
  private pulling: Promise<void> | undefined;
  private pullAgain = false;
  private status: SyncStatus = "loading";
  private destroyed = false;
  private destroying = false;
  /** Set while destroy() waits for the queue to empty. */
  private drained: (() => void) | undefined;

  constructor(
    private readonly api: SyncApi,
    readonly documentId: string,
    private readonly options: SyncOptions = defaultSyncOptions,
    doc?: Y.Doc,
  ) {
    this.retryDelay = options.retryDelayMs;
    this.ownsDoc = !doc;
    this.doc = doc ?? new Y.Doc();
  }

  /**
   * Loads the document from the backend, then starts sending local edits.
   * Content the shared document already holds and the backend lacks (say,
   * offline edits made elsewhere) is sent too.
   */
  async load(): Promise<void> {
    const state = await this.api.getSyncState(this.documentId, 0);
    // Closed while loading (the view went away): there is nothing to start.
    if (this.destroyed) return;
    const before = this.ownsDoc ? undefined : Y.encodeStateAsUpdate(this.doc);
    this.apply(state);
    this.sentSinceCompaction = state.updates.length;
    this.doc.on("update", this.onUpdate);
    this.setStatus("saved");
    if (before && before.length > 2) this.onUpdate(before, undefined);
  }

  /** Fetches and applies updates other clients have sent since the last pull. */
  async pull(): Promise<void> {
    this.apply(await this.api.getSyncState(this.documentId, this.fetchedThrough));
  }

  /**
   * Pulls because the server announced new updates. Announcements can come
   * in bursts: one pull runs at a time, and those arriving meanwhile become
   * a single pull after it. An announcement for updates already fetched is
   * ignored.
   */
  catchUp(latestSeq?: number): Promise<void> {
    if (this.destroyed || (latestSeq !== undefined && latestSeq <= this.fetchedThrough)) {
      return this.pulling ?? Promise.resolve();
    }
    if (this.pulling) {
      this.pullAgain = true;
      return this.pulling;
    }
    this.pulling = (async () => {
      try {
        do {
          this.pullAgain = false;
          await this.pull();
        } while (this.pullAgain && !this.destroyed);
      } catch (e) {
        this.options.onError?.(e);
      } finally {
        this.pulling = undefined;
      }
    })();
    return this.pulling;
  }

  /** Sends everything queued now, instead of after the flush delay. */
  flush(): Promise<void> {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    this.flushing ??= this.sendPending().finally(() => {
      this.flushing = undefined;
    });
    return this.flushing;
  }

  /** Whether local edits are waiting to be confirmed by the server. */
  get hasPendingChanges(): boolean {
    return this.pending.length > 0;
  }

  /**
   * Stores the screenplay derived from the document, for server-side
   * features (ADR 0002, decision 5). A newer projection from another
   * client wins, so a conflict is not an error here.
   */
  async saveProjection(screenplay: Screenplay, formatVersion: number): Promise<void> {
    try {
      await this.api.putProjection(this.documentId, {
        seqThrough: this.fetchedThrough,
        stateVector: Y.encodeStateVector(this.doc),
        formatVersion,
        screenplay,
      });
    } catch (e) {
      if (!(e instanceof ApiError && e.code === "conflict")) throw e;
    }
  }

  /**
   * Stops syncing. Edits still queued are not dropped: if they can't be sent
   * now, retrying carries on in the background until they are, or until the
   * server refuses them. Resolves once nothing is left to send.
   */
  async destroy(): Promise<void> {
    if (this.destroyed || this.destroying) return;
    this.destroying = true;
    this.doc.off("update", this.onUpdate);
    if (this.pending.length > 0 && this.status !== "failed") {
      await new Promise<void>((resolve) => {
        this.drained = resolve;
        void this.flush();
      });
    }
    this.destroyed = true;
    clearTimeout(this.flushTimer);
    if (this.ownsDoc) this.doc.destroy();
  }

  private onUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === this.origin) return;
    this.pending.push(update);
    this.setStatus("saving");
    if (this.flushTimer === undefined) {
      this.flushTimer = setTimeout(() => void this.flush(), this.options.flushDelayMs);
    }
  };

  private apply(state: SyncState) {
    Y.transact(this.doc, () => {
      if (state.snapshot) Y.applyUpdate(this.doc, fromBase64(state.snapshot.state), this.origin);
      for (const update of state.updates) Y.applyUpdate(this.doc, fromBase64(update.data), this.origin);
    }, this.origin);
    this.fetchedThrough = Math.max(this.fetchedThrough, state.latestSeq);
  }

  private async sendPending(): Promise<void> {
    let compacted = false; // once per round, so a log that stays full cannot loop
    while (this.pending.length > 0 && !this.destroyed) {
      const batch = this.pending.length;
      const merged = batch === 1 ? this.pending[0]! : Y.mergeUpdates(this.pending.slice(0, batch));
      try {
        await this.api.appendUpdate(this.documentId, merged);
      } catch (e) {
        // The server's log for this document is full: compact it, which
        // makes room, and send again straight away.
        if (e instanceof ApiError && e.code === "compact_required" && !compacted) {
          compacted = true;
          if (await this.compact(true)) continue;
        }
        this.options.onError?.(e);
        if (!isTransient(e)) {
          this.setStatus("failed");
          this.finishDraining();
          return;
        }
        this.setStatus("retrying");
        this.scheduleRetry();
        return;
      }
      this.pending.splice(0, batch);
      this.sentSinceCompaction++;
      this.retryDelay = this.options.retryDelayMs;
    }
    if (this.pending.length === 0) {
      this.setStatus("saved");
      if (this.sentSinceCompaction >= this.options.compactEvery) await this.compact();
      this.finishDraining();
    }
  }

  private finishDraining() {
    const done = this.drained;
    this.drained = undefined;
    done?.();
  }

  private scheduleRetry() {
    if (this.destroyed) return;
    this.flushTimer = setTimeout(() => void this.flush(), this.retryDelay);
    this.retryDelay = Math.min(this.retryDelay * 2, this.options.maxRetryDelayMs);
  }

  /**
   * Replaces the log with a snapshot. It pulls first, so the snapshot holds
   * every update up to the seq it claims: updates sent after the pull get
   * later seqs and are kept. Routinely it waits until nothing is pending;
   * when the server requires it (withPending), the snapshot also carries
   * the unsent edits, which is harmless, as applying an update twice
   * changes nothing. Returns whether it compacted.
   */
  private async compact(withPending = false): Promise<boolean> {
    try {
      await this.pull();
      if ((!withPending && this.pending.length > 0) || this.fetchedThrough === 0) return false;
      await this.api.compact(this.documentId, this.fetchedThrough, Y.encodeStateAsUpdate(this.doc));
      this.sentSinceCompaction = 0;
      return true;
    } catch (e) {
      // Compaction only saves space; a failure leaves the log intact.
      if (!(e instanceof ApiError && e.code === "conflict")) this.options.onError?.(e);
      return false;
    }
  }

  private setStatus(status: SyncStatus) {
    if (status === this.status) return;
    this.status = status;
    this.options.onStatus?.(status);
  }
}
