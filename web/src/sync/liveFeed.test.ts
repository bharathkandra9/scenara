import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveFeed, type LiveFeedOptions, type LiveSocket } from "./liveFeed";

class FakeSocket implements LiveSocket {
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  closedWith: number | undefined;
  close(code?: number) {
    this.closedWith = code;
    this.onclose?.({ code: code ?? 1005 });
  }
  send(data: unknown) {
    this.onmessage?.({ data });
  }
}

function setup(overrides: Partial<LiveFeedOptions> = {}) {
  const sockets: FakeSocket[] = [];
  const changes: (number | undefined)[] = [];
  const connected: boolean[] = [];
  const onAccessEnded = vi.fn();
  const feed = new LiveFeed(
    "ws://example/live",
    (seq) => changes.push(seq),
    { reconnectDelayMs: 1_000, maxReconnectDelayMs: 4_000, onConnected: (c) => connected.push(c), onAccessEnded, ...overrides },
    () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
  );
  return { feed, sockets, changes, connected, onAccessEnded };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("LiveFeed", () => {
  it("catches up on connecting and on each announcement", () => {
    const { feed, sockets, changes, connected } = setup();
    feed.start();
    sockets[0]!.onopen?.({});
    sockets[0]!.send(JSON.stringify({ type: "updated", latestSeq: 12 }));
    sockets[0]!.send(JSON.stringify({ type: "resync" }));
    sockets[0]!.send("not json");
    sockets[0]!.send(JSON.stringify({ type: "something-new" }));
    expect(changes).toEqual([undefined, 12, undefined]);
    expect(connected).toEqual([true]);
  });

  it("reconnects at once when the server asks it to renew", () => {
    const { feed, sockets } = setup();
    feed.start();
    sockets[0]!.onopen?.({});
    sockets[0]!.onclose?.({ code: 4000 });
    vi.advanceTimersByTime(0);
    expect(sockets).toHaveLength(2);
  });

  it("backs off after failures, and resets once connected", () => {
    const { feed, sockets } = setup();
    feed.start();
    sockets[0]!.onclose?.({ code: 1006 });
    vi.advanceTimersByTime(999);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
    sockets[1]!.onclose?.({ code: 1006 });
    vi.advanceTimersByTime(1_999);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);
    sockets[2]!.onopen?.({});
    sockets[2]!.onclose?.({ code: 1006 });
    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(4);
  });

  it("stops when access ends", () => {
    const { feed, sockets, onAccessEnded } = setup();
    feed.start();
    sockets[0]!.onopen?.({});
    sockets[0]!.onclose?.({ code: 1008 });
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    expect(onAccessEnded).toHaveBeenCalledOnce();
  });

  it("does not reconnect after stop", () => {
    const { feed, sockets, connected } = setup();
    feed.start();
    sockets[0]!.onopen?.({});
    feed.stop();
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.closedWith).toBe(1000);
    expect(connected).toEqual([true]);
  });
});
