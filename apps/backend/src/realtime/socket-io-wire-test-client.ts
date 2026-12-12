/** Shared test-only Engine.IO / Socket.IO wire client. */
interface WireMessageEvent {
  data: unknown;
}

interface WireCloseEvent {
  code: number;
  reason: string;
}

interface WireWebSocket {
  readonly readyState: number;
  onmessage: ((event: WireMessageEvent) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: WireCloseEvent) => void) | null;
  send(data: string): void;
  close(): void;
}

type WireWebSocketConstructor = new (url: string) => WireWebSocket;

interface AckWaiter {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Minimal Engine.IO v4 + Socket.IO v4 websocket client for integration tests.
 * It deliberately covers only namespace connect, event ACKs and server events,
 * keeping the backend test independent from a sibling workspace client package.
 */
export class SocketIoWireClient {
  private socket: WireWebSocket | null = null;
  private nextAckId = 1;
  private readonly ackWaiters = new Map<number, AckWaiter>();
  private readonly eventHandlers = new Map<string, Set<(payload: unknown) => void>>();
  private connectResolve: (() => void) | null = null;
  private connectReject: ((error: Error) => void) | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionalClose = false;

  constructor(private readonly url: string, private readonly namespace = '/realtime') {}

  connect(token: string): Promise<void> {
    const WebSocketCtor = (
      globalThis as unknown as { WebSocket: WireWebSocketConstructor }
    ).WebSocket;
    if (!WebSocketCtor) {
      return Promise.reject(new Error('Node WebSocket is unavailable'));
    }

    return new Promise<void>((resolve, reject) => {
      this.connectResolve = resolve;
      this.connectReject = reject;
      this.connectTimer = setTimeout(() => {
        this.failConnect(new Error('Timed out connecting Socket.IO test client'));
      }, 3_000);

      const socket = new WebSocketCtor(this.url);
      this.socket = socket;
      socket.onmessage = (event) => this.handleTransportMessage(String(event.data), token);
      socket.onerror = () => this.failConnect(new Error('Socket.IO test websocket failed'));
      socket.onclose = (event) => {
        if (!this.intentionalClose) {
          const error = new Error(
            `Socket.IO test websocket closed unexpectedly (${event.code} ${event.reason})`,
          );
          this.failConnect(error);
          this.rejectOutstandingAcks(error);
        }
      };
    });
  }

  emitWithAck<T>(event: string, payload: unknown): Promise<T> {
    const socket = this.requireSocket();
    const ackId = this.nextAckId++;
    const packet = `42${this.namespace},${ackId}${JSON.stringify([event, payload])}`;

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.ackWaiters.delete(ackId);
        reject(new Error(`Timed out waiting for ${event} ACK`));
      }, 3_000);
      this.ackWaiters.set(ackId, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });
      socket.send(packet);
    });
  }

  on<T>(event: string, handler: (payload: T) => void): () => void {
    const wrapped = (payload: unknown): void => handler(payload as T);
    const handlers = this.eventHandlers.get(event) ?? new Set<(payload: unknown) => void>();
    handlers.add(wrapped);
    this.eventHandlers.set(event, handlers);
    return () => handlers.delete(wrapped);
  }

  async close(): Promise<void> {
    this.intentionalClose = true;
    this.clearConnectTimer();
    this.rejectOutstandingAcks(new Error('Socket.IO test client closed'));
    const socket = this.socket;
    if (!socket) return;
    if (socket.readyState !== 3) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Socket.IO transport close timeout')), 5_000);
        socket.onclose = () => { clearTimeout(timer); resolve(); };
        if (socket.readyState < 2) socket.close();
      });
    }
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    this.socket = null;
  }

  private handleTransportMessage(raw: string, token: string): void {
    for (const frame of raw.split('\x1e')) {
      if (frame === '2') {
        this.requireSocket().send('3');
        continue;
      }
      if (frame.startsWith('0')) {
        this.requireSocket().send(`40${this.namespace},${JSON.stringify({ token })}`);
        continue;
      }
      if (!frame.startsWith('4')) continue;
      this.handleSocketIoPacket(frame.slice(1));
    }
  }

  private handleSocketIoPacket(packet: string): void {
    const connectPrefix = `0${this.namespace},`;
    if (packet.startsWith(connectPrefix)) {
      this.clearConnectTimer();
      const resolve = this.connectResolve;
      this.connectResolve = null;
      this.connectReject = null;
      resolve?.();
      return;
    }

    const connectErrorPrefix = `4${this.namespace},`;
    if (packet.startsWith(connectErrorPrefix)) {
      this.failConnect(new Error(`Socket.IO namespace connect failed: ${packet}`));
      return;
    }

    const ackPrefix = `3${this.namespace},`;
    if (packet.startsWith(ackPrefix)) {
      this.handleAck(packet.slice(ackPrefix.length));
      return;
    }

    const eventPrefix = `2${this.namespace},`;
    if (packet.startsWith(eventPrefix)) {
      this.handleEvent(packet.slice(eventPrefix.length));
    }
  }

  private handleAck(body: string): void {
    const match = /^(\d+)(\[.*\])$/s.exec(body);
    if (!match) return;
    const ackId = Number(match[1]);
    const payload = this.parseArray(match[2]);
    const waiter = this.ackWaiters.get(ackId);
    if (!waiter) return;
    clearTimeout(waiter.timer);
    this.ackWaiters.delete(ackId);
    waiter.resolve(payload[0]);
  }

  private handleEvent(body: string): void {
    const payload = this.parseArray(body);
    const event = payload[0];
    if (typeof event !== 'string') return;
    if (event === 'exception') {
      this.rejectOutstandingAcks(new Error('Socket.IO server emitted an exception while awaiting acknowledgement'));
    }
    const handlers = this.eventHandlers.get(event);
    if (!handlers) return;
    for (const handler of handlers) handler(payload[1]);
  }

  private parseArray(value: string | undefined): unknown[] {
    if (!value) return [];
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  }

  private requireSocket(): WireWebSocket {
    if (!this.socket) throw new Error('Socket.IO test client is not connected');
    return this.socket;
  }

  private failConnect(error: Error): void {
    this.clearConnectTimer();
    const reject = this.connectReject;
    this.connectResolve = null;
    this.connectReject = null;
    reject?.(error);
  }

  private clearConnectTimer(): void {
    if (!this.connectTimer) return;
    clearTimeout(this.connectTimer);
    this.connectTimer = null;
  }

  private rejectOutstandingAcks(error: Error): void {
    for (const waiter of this.ackWaiters.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.ackWaiters.clear();
  }
}
