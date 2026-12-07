import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { ApiError, toBase64, type Screenplay, type SyncState } from "../api/client";
import { DocumentSync, type SyncApi, type SyncOptions, type SyncStatus } from "./documentSync";

/** An in-memory stand-in for the backend's update log. */
class FakeServer implements SyncApi {
  log: { seq: number; data: Uint8Array }[] = [];
  snapshot: { seqThrough: number; state: Uint8Array } | undefined;
  projections: { seqThrough: number; screenplay: Screenplay }[] = [];
  nextSeq = 1;
  failAppends = 0;
  /** When set, every append is refused with this error, as for a deleted document. */
  refuse: ApiError | undefined;
  /** When set, appends fail with compact_required while the log holds this many updates. */
  logLimit: number | undefined;

  async getSyncState(_id: string, after = 0): Promise<SyncState> {
    const useSnapshot = this.snapshot && after < this.snapshot.seqThrough;
    const from = useSnapshot ? this.snapshot!.seqThrough : after;
    return {
      snapshot: useSnapshot ? { seqThrough: this.snapshot!.seqThrough, state: toBase64(this.snapshot!.state), createdAt: "" } : null,
      updates: this.log.filter((u) => u.seq > from).map((u) => ({ seq: u.seq, data: toBase64(u.data) })),
      latestSeq: Math.max(this.snapshot?.seqThrough ?? 0, ...this.log.map((u) => u.seq), 0),
    };
  }

  async appendUpdate(_id: string, data: Uint8Array): Promise<number> {
    if (this.refuse) throw this.refuse;
    if (this.failAppends > 0) {
      this.failAppends--;
      throw new ApiError(0, "network_error", "offline");
    }
    if (this.logLimit !== undefined && this.log.length >= this.logLimit) {
      throw new ApiError(409, "compact_required", "update log full");
    }
    const seq = this.nextSeq++;
    this.log.push({ seq, data });
    return seq;
  }

  async compact(_id: string, seqThrough: number, state: Uint8Array): Promise<void> {
    this.snapshot = { seqThrough, state };
    this.log = this.log.filter((u) => u.seq > seqThrough);
  }

  async putProjection(_id: string, p: { seqThrough: number; screenplay: Screenplay }): Promise<void> {
    this.projections.push(p);
  }

  /** What a fresh client would load. */
  async contents(): Promise<string> {
    const sync = new DocumentSync(this, "doc", options());
    await sync.load();
    return sync.doc.getText("t").toString();
  }
}

function options(overrides: Partial<SyncOptions> = {}): SyncOptions {
  return { flushDelayMs: 100, retryDelayMs: 1_000, maxRetryDelayMs: 8_000, compactEvery: 1_000, ...overrides };
}

const type = (sync: DocumentSync, text: string) => {
  const t = sync.doc.getText("t");
  t.insert(t.length, text);
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("DocumentSync", () => {
  it("batches keystrokes into one update after the flush delay", async () => {
    const server = new FakeServer();
    const sync = new DocumentSync(server, "doc", options());
    await sync.load();
    type(sync, "Fade ");
    type(sync, "in.");
    expect(server.log).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(server.log).toHaveLength(1);
    expect(await server.contents()).toBe("Fade in.");
  });

  it("loads existing content without sending it back", async () => {
    const server = new FakeServer();
    const writer = new DocumentSync(server, "doc", options());
    await writer.load();
    type(writer, "Hello");
    await writer.flush();

    const reader = new DocumentSync(server, "doc", options());
    await reader.load();
    expect(reader.doc.getText("t").toString()).toBe("Hello");
    expect(reader.hasPendingChanges).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(server.log).toHaveLength(1);
  });

  it("keeps edits and retries with backoff while the backend fails", async () => {
    const server = new FakeServer();
    server.failAppends = 2;
    const statuses: SyncStatus[] = [];
    const sync = new DocumentSync(server, "doc", options({ onStatus: (s) => statuses.push(s) }));
    await sync.load();
    type(sync, "Kept");
    await vi.advanceTimersByTimeAsync(100); // first try fails
    expect(sync.hasPendingChanges).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000); // retry fails
    expect(server.log).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2_000); // second retry, after doubling, succeeds
    expect(sync.hasPendingChanges).toBe(false);
    expect(await server.contents()).toBe("Kept");
    expect(statuses).toEqual(["saved", "saving", "retrying", "saved"]);
  });

  it("compacts after enough updates, and new clients still see everything", async () => {
    const server = new FakeServer();
    const sync = new DocumentSync(server, "doc", options({ compactEvery: 3 }));
    await sync.load();
    for (const word of ["one ", "two ", "three ", "four"]) {
      type(sync, word);
      await sync.flush();
    }
    expect(server.snapshot?.seqThrough).toBe(3);
    expect(server.log.map((u) => u.seq)).toEqual([4]);
    expect(await server.contents()).toBe("one two three four");
  });

  it("compacts and sends again when the server's log is full", async () => {
    const server = new FakeServer();
    server.logLimit = 2;
    const sync = new DocumentSync(server, "doc", options());
    await sync.load();
    for (const word of ["one ", "two ", "three"]) {
      type(sync, word);
      await sync.flush();
    }
    expect(sync.hasPendingChanges).toBe(false);
    expect(server.snapshot?.seqThrough).toBe(2);
    expect(await server.contents()).toBe("one two three");
  });

  it("does not lose another client's update when compacting", async () => {
    const server = new FakeServer();
    const a = new DocumentSync(server, "doc", options({ compactEvery: 2 }));
    const b = new DocumentSync(server, "doc", options());
    await a.load();
    await b.load();
    type(a, "A1 ");
    await a.flush();
    type(b, "B1 "); // sent between a's updates, never pulled by a
    await b.flush();
    type(a, "A2");
    await a.flush(); // a compacts here
    expect(server.snapshot).toBeDefined();
    const text = await server.contents();
    expect(text).toContain("A1");
    expect(text).toContain("B1");
    expect(text).toContain("A2");
  });

  it("sends queued edits when destroyed", async () => {
    const server = new FakeServer();
    const sync = new DocumentSync(server, "doc", options());
    await sync.load();
    type(sync, "Last words");
    await sync.destroy();
    expect(await server.contents()).toBe("Last words");
  });

  it("keeps sending edits after being destroyed while offline", async () => {
    const server = new FakeServer();
    server.failAppends = 2;
    const sync = new DocumentSync(server, "doc", options());
    await sync.load();
    type(sync, "Written offline");
    let closed = false;
    void sync.destroy().then(() => (closed = true));
    await vi.advanceTimersByTimeAsync(1_000); // the first retry fails too
    expect(closed).toBe(false);
    expect(server.log).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2_000); // back online
    expect(closed).toBe(true);
    expect(await server.contents()).toBe("Written offline");
  });

  it("stops retrying when the server refuses the edits", async () => {
    const server = new FakeServer();
    server.refuse = new ApiError(404, "not_found", "document not found");
    const statuses: SyncStatus[] = [];
    const errors: unknown[] = [];
    const sync = new DocumentSync(server, "doc", options({ onStatus: (s) => statuses.push(s), onError: (e) => errors.push(e) }));
    await sync.load();
    type(sync, "Nowhere to go");
    await vi.advanceTimersByTimeAsync(100);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(statuses).toEqual(["saved", "saving", "failed"]);
    expect(errors).toHaveLength(1);
    expect(sync.hasPendingChanges).toBe(true);
    await sync.destroy(); // returns, rather than waiting for a send that will never succeed
  });

  it("treats a newer stored projection as success", async () => {
    const server = new FakeServer();
    server.putProjection = async () => {
      throw new ApiError(409, "conflict", "stale");
    };
    const sync = new DocumentSync(server, "doc", options());
    await sync.load();
    await expect(sync.saveProjection({ elements: [] }, 1)).resolves.toBeUndefined();
  });

  it("applies remote updates without echoing them", async () => {
    const server = new FakeServer();
    const remote = new Y.Doc();
    remote.getText("t").insert(0, "remote");
    server.log.push({ seq: 1, data: Y.encodeStateAsUpdate(remote) });
    server.nextSeq = 2;
    const sync = new DocumentSync(server, "doc", options());
    await sync.load();
    await sync.pull();
    await vi.advanceTimersByTimeAsync(500);
    expect(server.log).toHaveLength(1);
    expect(sync.doc.getText("t").toString()).toBe("remote");
  });
});

describe("DocumentSync.catchUp", () => {
  it("applies another client's updates when told about them", async () => {
    const server = new FakeServer();
    const writer = new DocumentSync(server, "doc", options());
    const reader = new DocumentSync(server, "doc", options());
    await writer.load();
    await reader.load();
    type(writer, "INT. BOOTH");
    await writer.flush();
    await reader.catchUp(server.nextSeq - 1);
    expect(reader.doc.getText("t").toString()).toBe("INT. BOOTH");
  });

  it("ignores announcements of updates it already has", async () => {
    const server = new FakeServer();
    const sync = new DocumentSync(server, "doc", options());
    await sync.load();
    const fetch = vi.spyOn(server, "getSyncState");
    await sync.catchUp(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("folds a burst of announcements into one extra pull", async () => {
    const server = new FakeServer();
    const sync = new DocumentSync(server, "doc", options());
    await sync.load();
    let release!: () => void;
    const original = server.getSyncState.bind(server);
    const fetch = vi.spyOn(server, "getSyncState").mockImplementation(async (id, after) => {
      if (fetch.mock.calls.length === 1) await new Promise<void>((r) => (release = r));
      return original(id, after);
    });
    const first = sync.catchUp();
    void sync.catchUp();
    void sync.catchUp();
    void sync.catchUp();
    release();
    await first;
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  });
});

describe("DocumentSync lifecycle", () => {
  it("does nothing more when destroyed while loading", async () => {
    const server = new FakeServer();
    const statuses: SyncStatus[] = [];
    const sync = new DocumentSync(server, "doc", options({ onStatus: (s) => statuses.push(s) }));
    const loading = sync.load();
    await sync.destroy();
    await loading;
    expect(statuses).not.toContain("saved");
    expect(server.log).toHaveLength(0);
  });
});

describe("two syncs sharing one document", () => {
  it("keeps both backends in step, merging what each has", async () => {
    const local = new FakeServer(); // the desktop sidecar
    const remote = new FakeServer(); // the server
    // Each has edits the other lacks: offline work on this computer, and a collaborator's.
    const seed = new DocumentSync(local, "doc", options());
    await seed.load();
    type(seed, "Offline. ");
    await seed.destroy();
    const other = new DocumentSync(remote, "doc", options());
    await other.load();
    type(other, "Online.");
    await other.destroy();

    const doc = new Y.Doc();
    const a = new DocumentSync(local, "doc", options(), doc);
    const b = new DocumentSync(remote, "doc", options(), doc);
    await a.load();
    await b.load();
    await vi.advanceTimersByTimeAsync(100);
    const both = doc.getText("t").toString();
    expect(both).toContain("Offline.");
    expect(both).toContain("Online.");
    expect(await local.contents()).toBe(both);
    expect(await remote.contents()).toBe(both);

    // A new edit goes to both, once each.
    const localAppends = local.log.length;
    const remoteAppends = remote.log.length;
    doc.getText("t").insert(0, ">");
    await vi.advanceTimersByTimeAsync(100);
    expect(local.log.length).toBe(localAppends + 1);
    expect(remote.log.length).toBe(remoteAppends + 1);

    await a.destroy();
    expect(doc.isDestroyed).toBe(false); // shared: whoever made it destroys it
    await b.destroy();
    doc.destroy();
  });
});
