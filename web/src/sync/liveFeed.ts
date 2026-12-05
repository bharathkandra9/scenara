import type { LiveMessage } from "../api/client";

// Hears that a document has new updates (GET /documents/{id}/live). The
// messages carry no document data: each one, and each (re)connection,
// just prompts the sync to fetch what is new, so a missed message only
// delays catching up (ADR 0005).

export interface LiveFeedOptions {
  /** First reconnection delay after a failure; doubles up to maxReconnectDelayMs. */
  reconnectDelayMs: number;
  maxReconnectDelayMs: number;
  /** Called when the connection opens or closes. */
  onConnected?: (connected: boolean) => void;
  /** Called when the server ends the feed because access was lost. */
  onAccessEnded?: () => void;
}

export const defaultLiveFeedOptions: LiveFeedOptions = {
  reconnectDelayMs: 1_000,
  maxReconnectDelayMs: 30_000,
};

/** The subset of WebSocket this uses, so tests can supply a fake. */
export interface LiveSocket {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  close(code?: number): void;
}

/** Close codes from api/openapi.yaml (watchDocument). */
const closeRenew = 4000;
const closePolicyViolation = 1008;

export class LiveFeed {
  private socket: LiveSocket | undefined;
  private delay: number;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  constructor(
    private readonly url: string,
    /** Fetch what is new. latestSeq is given when the server knows it. */
    private readonly onChange: (latestSeq?: number) => void,
    private readonly options: LiveFeedOptions = defaultLiveFeedOptions,
    private readonly connect: (url: string) => LiveSocket = (url) => new WebSocket(url) as unknown as LiveSocket,
  ) {
    this.delay = options.reconnectDelayMs;
  }

  start(): void {
    this.stopped = false;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    const socket = this.socket;
    this.socket = undefined;
    socket?.close(1000);
  }

  private open() {
    const socket = this.connect(this.url);
    this.socket = socket;
    socket.onopen = () => {
      this.delay = this.options.reconnectDelayMs;
      this.options.onConnected?.(true);
      this.onChange(); // catch up on anything sent while disconnected
    };
    socket.onmessage = (event) => {
      const message = parse(event.data);
      if (message?.type === "updated") this.onChange(message.latestSeq);
      else if (message?.type === "resync") this.onChange();
    };
    socket.onclose = (event) => {
      if (this.socket !== socket) return; // replaced or stopped
      this.socket = undefined;
      this.options.onConnected?.(false);
      if (this.stopped) return;
      if (event.code === closePolicyViolation) {
        this.options.onAccessEnded?.();
        return;
      }
      // A renewal is routine: reconnect at once. Anything else backs off.
      const wait = event.code === closeRenew ? 0 : this.delay;
      if (event.code !== closeRenew) this.delay = Math.min(this.delay * 2, this.options.maxReconnectDelayMs);
      this.timer = setTimeout(() => this.open(), wait);
    };
  }
}

function parse(data: unknown): LiveMessage | undefined {
  if (typeof data !== "string") return undefined;
  try {
    const message = JSON.parse(data) as LiveMessage;
    return typeof message === "object" && message !== null ? message : undefined;
  } catch {
    return undefined;
  }
}
