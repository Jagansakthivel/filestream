import {
  AnySignalingMessageSchema,
  type AnySignalingMessage,
  type ClientSignalingMessage,
} from "@filestream/protocol/signaling";
import { TypedEventEmitter } from "../../utils/events.js";
import type { SignalingState } from "./ConnectionState.js";

export type SignalingEvents = {
  stateChange: SignalingState;
  message: AnySignalingMessage;
  close: { code: number; reason: string };
  error: Error;
};

export class SignalingClient extends TypedEventEmitter<SignalingEvents> {
  private ws: WebSocket | null = null;
  private state: SignalingState = "disconnected";
  private readonly serverUrl: string;
  private authTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private lastPongAt = 0;

  constructor(serverUrl: string) {
    super();
    this.serverUrl = serverUrl.replace(/\/+$/, "");
  }

  get currentState(): SignalingState {
    return this.state;
  }

  private setState(next: SignalingState): void {
    if (this.state !== next) {
      this.state = next;
      this.emit("stateChange", next);
    }
  }

  connect(roomId: string, wsTicket: string): void {
    this.disconnect();
    const wsBase = this.serverUrl.replace(/^http/, "ws");
    const url = `${wsBase}/ws?roomId=${encodeURIComponent(roomId)}`;
    this.setState("connecting");

    const ws = new WebSocket(url);
    this.ws = ws;
    this.authTimer = setTimeout(() => { if (this.ws === ws) ws.close(4007, "Signaling authentication timed out"); }, 12000);

    ws.addEventListener("open", () => {
      if (this.ws !== ws) return;
      this.setState("authenticating");
      ws.send(JSON.stringify({ type: "auth:hello", ticket: wsTicket }));
    });

    ws.addEventListener("message", (ev) => {
      if (this.ws !== ws) return;
      let raw: unknown;
      try {
        raw = JSON.parse(String(ev.data));
      } catch {
        this.emit("error", new Error("Malformed signaling JSON"));
        return;
      }
      const parsed = AnySignalingMessageSchema.safeParse(raw);
      if (!parsed.success) {
        this.emit("error", new Error("Invalid signaling message schema"));
        return;
      }
      if (parsed.data.type === "room:joined" && this.state !== "connected") {
        this.clearTimers();
        this.lastPongAt = Date.now();
        this.setState("connected");
        this.heartbeat = setInterval(() => {
          if (this.ws !== ws) return;
          if (Date.now() - this.lastPongAt > 45000) {
            ws.close(4007, "Signaling heartbeat timed out");
            return;
          }
          this.send({ type: "connection:ping", ts: Date.now() });
        }, 15000);
      }
      if (parsed.data.type === "connection:pong") this.lastPongAt = Date.now();
      this.emit("message", parsed.data);
    });

    ws.addEventListener("close", (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clearTimers();
      this.setState("closed");
      this.emit("close", { code: ev.code, reason: ev.reason });
    });

    ws.addEventListener("error", () => {
      if (this.ws !== ws) return;
      this.emit("error", new Error("WebSocket transport error"));
    });
  }

  send(msg: ClientSignalingMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.state !== "connected") {
      return false;
    }
    try { this.ws.send(JSON.stringify(msg)); return true; } catch { return false; }
  }

  private clearTimers(): void {
    if (this.authTimer !== null) clearTimeout(this.authTimer);
    if (this.heartbeat !== null) clearInterval(this.heartbeat);
    this.authTimer = null;
    this.heartbeat = null;
  }

  disconnect(): void {
    this.clearTimers();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.close(1000, "Client disconnect");
      } catch {
        // ignore
      }
    }
    this.setState("disconnected");
  }

  destroy(): void {
    this.disconnect();
    this.removeAllListeners();
  }
}
