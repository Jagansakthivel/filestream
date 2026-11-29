/**
 * Shared protocol constants for FileStream Phase 1.
 */

export const PROTOCOL_VERSION = "1.0.0" as const;
export const MEDIA_PROTOCOL_VERSION = 1 as const;

export const MAX_PEERS_PER_ROOM = 2;

// Timeouts and TTLs (milliseconds)
export const PIN_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const ROOM_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
export const WS_TICKET_TTL_MS = 30 * 1000; // 30 seconds
export const WS_AUTH_HANDSHAKE_TIMEOUT_MS = 5 * 1000; // 5 seconds
export const RECONNECT_GRACE_MS = 60 * 1000; // 60 seconds

// Message size limits (bytes)
export const MAX_SIGNALING_MESSAGE_BYTES = 32 * 1024; // 32 KiB
export const MAX_MEDIA_CONTROL_MESSAGE_BYTES = 64 * 1024; // 64 KiB
export const DEFAULT_MEDIA_CHUNK_SIZE_BYTES = 16 * 1024; // 16 KiB conservative start
export const MAX_WEBRTC_MESSAGE_BYTES = 64 * 1024; // 64 KiB conservative ceiling
export const BINARY_FRAME_HEADER_BYTES = 24;

// WebSocket Data Channel labels
export const DATA_CHANNEL_CONTROL = "filestream-control" as const;
export const DATA_CHANNEL_MEDIA = "filestream-media" as const;

// WebSocket close codes (4000-4999 application-defined)
export const WS_CLOSE_CODES = {
  ROOM_EXPIRED: 4000,
  UNAUTHORIZED: 4001,
  REPLACED_BY_NEW_CONNECTION: 4002,
  DECLINED_BY_HOST: 4003,
  ROOM_TERMINATED: 4004,
  RATE_LIMITED: 4005,
  INVALID_MESSAGE: 4006,
  AUTH_TIMEOUT: 4007,
} as const;
