import type {
  MediaControlMessage,
  MediaItem,
} from "@filestream/protocol/media";
import type { ObjectUrlRegistry } from "../../utils/objectUrls.js";
import { isImageMime, isVideoMime } from "../media/MediaMetadata.js";
import type { ControlChannel } from "../transport/ControlChannel.js";
import type { RangeRequestManager } from "../transport/RangeRequestManager.js";
import { BlobPlayback, type PlaybackSnapshot } from "./BlobPlayback.js";
import { ImageViewer, type LoadedImage } from "./ImageViewer.js";
import { ProgressivePlayback } from "./progressive/ProgressivePlayback.js";
import { MSEController } from "./progressive/MSEController.js";

export type OpenMediaResult =
  | { kind: "image"; image: LoadedImage }
  | { kind: "video-progressive"; mediaId: string }
  | { kind: "video-blob"; snapshot: PlaybackSnapshot };

export class PlaybackEngine {
  public readonly imageViewer: ImageViewer;
  public readonly videoPlayback: BlobPlayback;
  public readonly progressivePlayback: ProgressivePlayback;
  private activeMediaId: string | null = null;
  private activeKind: "none" | "image" | "video-progressive" | "video-blob" = "none";
  private boundVideoEl: HTMLVideoElement | null = null;

  constructor(
    rangeManager: RangeRequestManager,
    urlRegistry: ObjectUrlRegistry,
    private readonly maxBlobBytes: number
  ) {
    this.imageViewer = new ImageViewer(rangeManager, urlRegistry, maxBlobBytes);
    this.videoPlayback = new BlobPlayback(rangeManager, urlRegistry, maxBlobBytes);
    this.progressivePlayback = new ProgressivePlayback(rangeManager, urlRegistry);
  }

  get currentMediaId(): string | null {
    return this.activeMediaId;
  }

  get activeMode(): "none" | "image" | "video-progressive" | "video-blob" {
    return this.activeKind;
  }

  getVideoElement(): HTMLVideoElement | null {
    return this.boundVideoEl;
  }

  bindVideoElement(videoEl: HTMLVideoElement): void {
    this.boundVideoEl = videoEl;
    this.videoPlayback.bindVideoElement(videoEl);
    this.progressivePlayback.bindVideoElement(videoEl);
  }

  async openMedia(
    item: MediaItem,
    controlChannel?: ControlChannel,
    preferProgressive = true
  ): Promise<OpenMediaResult> {
    if (controlChannel?.isOpen) {
      controlChannel.send({
        v: 1,
        type: "media:open",
        mediaId: item.id,
      });
    }

    this.activeMediaId = item.id;

    if (isImageMime(item.mimeType)) {
      this.progressivePlayback.cancel();
      this.videoPlayback.revokeCurrent();
      this.activeKind = "image";
      const image = await this.imageViewer.load(item);
      return { kind: "image", image };
    }

    if (isVideoMime(item.mimeType)) {
      this.imageViewer.revokeCurrent();
      const isMp4 = item.mimeType.toLowerCase() === "video/mp4";
      const canMse =
        preferProgressive &&
        isMp4 &&
        typeof window !== "undefined" &&
        typeof window.MediaSource === "function" &&
        MSEController.isTypeSupported('video/mp4; codecs="avc1.42E01E, mp4a.40.2"') ||
        (preferProgressive &&
          isMp4 &&
          typeof window !== "undefined" &&
          typeof window.MediaSource === "function");

      if (canMse) {
        this.activeKind = "video-progressive";
        this.videoPlayback.cancelPending();
        this.videoPlayback.revokeCurrent();
        await this.progressivePlayback.start(item);
        return { kind: "video-progressive", mediaId: item.id };
      }

      if (item.size <= this.maxBlobBytes) {
        this.activeKind = "video-blob";
        this.progressivePlayback.cancel();
        const snapshot = await this.videoPlayback.load(item);
        return { kind: "video-blob", snapshot };
      }

      this.activeKind = "none";
      throw new Error(
        `Unsupported or oversized video (${item.mimeType}, ${item.size} bytes)`
      );
    }

    throw new Error(`Unsupported media format: ${item.mimeType}`);
  }

  handleMediaUnshared(mediaIds: string[]): void {
    if (this.activeMediaId && mediaIds.includes(this.activeMediaId)) {
      this.stopActive();
    }
  }

  stopActive(): void {
    this.progressivePlayback.cancel();
    this.videoPlayback.cancelPending();
    this.videoPlayback.revokeCurrent();
    this.imageViewer.destroy();
    this.activeMediaId = null;
    this.activeKind = "none";
  }

  async playActive(): Promise<{ autoplayBlocked: boolean }> {
    if (this.activeKind === "video-progressive") {
      await this.progressivePlayback.play();
      const snap = this.progressivePlayback.getSnapshot();
      return { autoplayBlocked: snap.autoplayBlocked };
    }
    if (this.activeKind === "video-blob" && this.boundVideoEl) {
      try {
        await this.boundVideoEl.play();
        return { autoplayBlocked: false };
      } catch (err) {
        if (err instanceof DOMException && err.name === "NotAllowedError") {
          return { autoplayBlocked: true };
        }
        throw err;
      }
    }
    return { autoplayBlocked: false };
  }

  pauseActive(): void {
    if (this.activeKind === "video-progressive") {
      this.progressivePlayback.pause();
    } else if (this.activeKind === "video-blob") {
      this.videoPlayback.pause();
    }
  }

  seekActive(positionSec: number): void {
    if (this.activeKind === "video-progressive") {
      this.progressivePlayback.seek(positionSec);
    } else if (this.activeKind === "video-blob") {
      this.videoPlayback.seek(positionSec);
    }
  }

  setPlaybackRate(rate: number): void {
    if (this.boundVideoEl && Number.isFinite(rate) && rate >= 0.25 && rate <= 4) {
      this.boundVideoEl.playbackRate = rate;
    }
  }

  setVolume(volume: number): void {
    if (this.boundVideoEl && Number.isFinite(volume)) {
      this.boundVideoEl.volume = Math.min(1, Math.max(0, volume));
    }
  }

  setMuted(muted: boolean): void {
    if (this.boundVideoEl) {
      this.boundVideoEl.muted = muted;
    }
  }

  getStateSnapshot(): {
    mediaId: string | null;
    state: "playing" | "paused" | "buffering" | "ended" | "error" | "ready";
    positionSec: number;
    durationSec: number | null;
    playbackRate: number;
    volume: number;
    muted: boolean;
  } {
    if (this.activeKind === "video-progressive") {
      const s = this.progressivePlayback.getSnapshot();
      const mapped =
        s.state === "playing" ||
        s.state === "paused" ||
        s.state === "buffering" ||
        s.state === "ended" ||
        s.state === "error" ||
        s.state === "ready"
          ? s.state
          : "buffering";
      return {
        mediaId: this.activeMediaId,
        state: mapped,
        positionSec: s.currentTimeSec,
        durationSec: s.durationSec,
        playbackRate: this.boundVideoEl?.playbackRate ?? 1,
        volume: s.volume,
        muted: s.muted,
      };
    }
    if (this.activeKind === "video-blob") {
      const s = this.videoPlayback.getSnapshot();
      const mapped =
        s.status === "playing" ||
        s.status === "paused" ||
        s.status === "ended" ||
        s.status === "error"
          ? s.status
          : "buffering";
      return {
        mediaId: this.activeMediaId,
        state: mapped,
        positionSec: s.positionSec,
        durationSec: s.durationSec,
        playbackRate: this.boundVideoEl?.playbackRate ?? 1,
        volume: this.boundVideoEl?.volume ?? 1,
        muted: this.boundVideoEl?.muted ?? false,
      };
    }
    return {
      mediaId: this.activeMediaId,
      state: this.activeKind === "image" ? "ready" : "paused",
      positionSec: 0,
      durationSec: null,
      playbackRate: 1,
      volume: this.boundVideoEl?.volume ?? 1,
      muted: this.boundVideoEl?.muted ?? false,
    };
  }

  handleControlMessage(
    msg: MediaControlMessage,
    _controlChannel: ControlChannel
  ): void {
    if (msg.type === "media:manifest-update") {
      if (msg.removedIds && msg.removedIds.length > 0) {
        this.handleMediaUnshared(msg.removedIds);
      }
    }
  }

  destroy(): void {
    this.imageViewer.destroy();
    this.videoPlayback.destroy();
    this.progressivePlayback.destroy();
    this.activeMediaId = null;
    this.activeKind = "none";
  }
}
