import { MAX_MEDIA_CONTROL_MESSAGE_BYTES } from "@filestream/protocol/constants";
import {
  MediaControlMessageSchema,
  type MediaControlMessage,
} from "@filestream/protocol/media";
import { TypedEventEmitter } from "../../utils/events.js";

export type ControlChannelEvents = {
  open: void;
  close: void;
  message: MediaControlMessage;
  error: Error;
};

export class ControlChannel extends TypedEventEmitter<ControlChannelEvents> {
  private dc: RTCDataChannel | null = null;
  private bytesSent = 0;
  private bytesReceived = 0;

  get isOpen(): boolean {
    return this.dc?.readyState === "open";
  }

  get stats(): { bytesSent: number; bytesReceived: number } {
    return { bytesSent: this.bytesSent, bytesReceived: this.bytesReceived };
  }

  attach(dc: RTCDataChannel): void {
    this.detach();
    this.dc = dc;

    const onOpen = () => {
      if (this.dc === dc) this.emit("open", undefined);
    };
    const onClose = () => {
      if (this.dc === dc) this.emit("close", undefined);
    };
    const onError = () => {
      if (this.dc === dc) this.emit("error", new Error("Control channel error"));
    };
    const onMessage = (ev: MessageEvent) => {
      if (this.dc !== dc) return;
      if (typeof ev.data !== "string") {
        this.emit("error", new Error("Unexpected binary data on control channel"));
        return;
      }
      const byteLen = new TextEncoder().encode(ev.data).byteLength;
      if (byteLen > MAX_MEDIA_CONTROL_MESSAGE_BYTES) {
        this.emit("error", new Error("Control message exceeds maximum size"));
        return;
      }
      this.bytesReceived += byteLen;

      let raw: unknown;
      try {
        raw = JSON.parse(ev.data);
      } catch {
        this.emit("error", new Error("Malformed JSON on control channel"));
        return;
      }

      const parsed = MediaControlMessageSchema.safeParse(raw);
      if (!parsed.success) {
        this.emit("error", new Error("Invalid media control message schema"));
        return;
      }
      this.emit("message", parsed.data);
    };

    dc.addEventListener("open", onOpen);
    dc.addEventListener("close", onClose);
    dc.addEventListener("error", onError);
    dc.addEventListener("message", onMessage);

    if (dc.readyState === "open") {
      this.emit("open", undefined);
    }
  }

  send(msg: MediaControlMessage): boolean {
    if (!this.dc || this.dc.readyState !== "open") return false;
    const json = JSON.stringify(msg);
    const byteLen = new TextEncoder().encode(json).byteLength;
    if (byteLen > MAX_MEDIA_CONTROL_MESSAGE_BYTES) {
      throw new Error("Outgoing control message exceeds maximum size");
    }
    this.dc.send(json);
    this.bytesSent += byteLen;
    return true;
  }

  detach(): void {
    this.dc = null;
  }

  destroy(): void {
    this.detach();
    this.removeAllListeners();
  }
}
