import {
  decodeBinaryChunkFrame,
  type BinaryChunkHeader,
} from "@filestream/protocol/media";
import { TypedEventEmitter } from "../../utils/events.js";

export type MediaChannelEvents = {
  open: void;
  close: void;
  chunk: { header: BinaryChunkHeader; payload: Uint8Array };
  error: Error;
};

export class MediaChannel extends TypedEventEmitter<MediaChannelEvents> {
  private dc: RTCDataChannel | null = null;
  private bytesReceived = 0;

  get channel(): RTCDataChannel | null {
    return this.dc;
  }

  get isOpen(): boolean {
    return this.dc?.readyState === "open";
  }

  get bufferedAmount(): number {
    return this.dc?.bufferedAmount ?? 0;
  }

  get totalBytesReceived(): number {
    return this.bytesReceived;
  }

  attach(dc: RTCDataChannel): void {
    this.detach();
    dc.binaryType = "arraybuffer";
    this.dc = dc;

    dc.addEventListener("open", () => {
      if (this.dc === dc) this.emit("open", undefined);
    });
    dc.addEventListener("close", () => {
      if (this.dc === dc) this.emit("close", undefined);
    });
    dc.addEventListener("error", () => {
      if (this.dc === dc) this.emit("error", new Error("Media DataChannel error"));
    });
    dc.addEventListener("message", (ev: MessageEvent) => {
      if (this.dc !== dc) return;
      if (!(ev.data instanceof ArrayBuffer)) {
        this.emit("error", new Error("Expected ArrayBuffer on media channel"));
        return;
      }
      try {
        const decoded = decodeBinaryChunkFrame(new Uint8Array(ev.data));
        this.bytesReceived += decoded.payload.byteLength;
        this.emit("chunk", decoded);
      } catch (err) {
        this.emit(
          "error",
          err instanceof Error ? err : new Error("Invalid FSM1 binary frame")
        );
      }
    });

    if (dc.readyState === "open") {
      this.emit("open", undefined);
    }
  }

  detach(): void {
    this.dc = null;
  }

  destroy(): void {
    this.detach();
    this.removeAllListeners();
  }
}
