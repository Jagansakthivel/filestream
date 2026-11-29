import type { MediaItem } from "@filestream/protocol/media";
import type {
  CastIntent,
  CastRole,
  CastSessionState,
  OwnershipRoute,
} from "./CastState.js";

export interface CastSessionConfig {
  castSessionId: string;
  role: CastRole;
  media: MediaItem;
  ownerDeviceId: string;
  ownershipRoute: OwnershipRoute;
  generation: number;
  requestedPositionSec: number;
  playbackRate: number;
  intent: CastIntent;
}

/**
 * Encapsulates state, sequencing, and ownership metadata for a single cast session.
 */
export class CastSession {
  public readonly castSessionId: string;
  public readonly role: CastRole;
  public readonly media: MediaItem;
  public readonly ownerDeviceId: string;
  public readonly ownershipRoute: OwnershipRoute;
  public readonly generation: number;
  public state: CastSessionState;
  public requestedPositionSec: number;
  public actualPositionSec: number;
  public playbackRate: number;
  public intent: CastIntent;
  public autoplayBlocked = false;
  public lastError: string | null = null;
  private outboundSeq = 0;
  private lastInboundSeq = -1;

  constructor(config: CastSessionConfig, initialState: CastSessionState) {
    this.castSessionId = config.castSessionId;
    this.role = config.role;
    this.media = config.media;
    this.ownerDeviceId = config.ownerDeviceId;
    this.ownershipRoute = config.ownershipRoute;
    this.generation = config.generation;
    this.requestedPositionSec = config.requestedPositionSec;
    this.actualPositionSec = config.requestedPositionSec;
    this.playbackRate = config.playbackRate;
    this.intent = config.intent;
    this.state = initialState;
  }

  nextSeq(): number {
    this.outboundSeq += 1;
    return this.outboundSeq;
  }

  get currentOutboundSeq(): number {
    return this.outboundSeq;
  }

  get lastSeq(): number {
    return Math.max(this.outboundSeq, this.lastInboundSeq);
  }

  recordInboundSeq(seq: number): void {
    if (seq > this.lastInboundSeq) {
      this.lastInboundSeq = seq;
    }
  }
}
