import { z } from "zod";
import {
  HighEntropyTokenSchema,
  JoinMethodSchema,
  PeerIdSchema,
  PeerRoleSchema,
  RoomIdSchema,
} from "./schemas.js";

/**
 * WebRTC-compatible signaling messages exchanged over the Cloudflare
 * Durable Object WebSocket Hibernation channel.
 */

export const AuthHelloMessageSchema = z.object({
  type: z.literal("auth:hello"),
  ticket: HighEntropyTokenSchema,
});

export const RoomJoinedMessageSchema = z.object({
  type: z.literal("room:joined"),
  roomId: RoomIdSchema,
  peerId: PeerIdSchema,
  role: PeerRoleSchema,
  status: z.enum(["pending", "approved"]),
  joinMethod: JoinMethodSchema.optional(),
});

export const RoomApprovedMessageSchema = z.object({
  type: z.literal("room:approved"),
  roomId: RoomIdSchema,
  peerId: PeerIdSchema,
});

export const RoomDeclinedMessageSchema = z.object({
  type: z.literal("room:declined"),
  roomId: RoomIdSchema,
  peerId: PeerIdSchema,
  reason: z.string().max(200).optional(),
});

export const RoomExpiredMessageSchema = z.object({
  type: z.literal("room:expired"),
  roomId: RoomIdSchema,
  reason: z.enum(["expired", "terminated"]),
});

export const PeerConnectedMessageSchema = z.object({
  type: z.literal("peer:connected"),
  peerId: PeerIdSchema,
  role: PeerRoleSchema,
});

export const PeerDisconnectedMessageSchema = z.object({
  type: z.literal("peer:disconnected"),
  peerId: PeerIdSchema,
  role: PeerRoleSchema,
  reason: z.string().max(200).optional(),
});

export const PeerReconnectingMessageSchema = z.object({
  type: z.literal("peer:reconnecting"),
  peerId: PeerIdSchema,
  role: PeerRoleSchema,
});

export const WebRtcSdpSchema = z.object({
  type: z.enum(["offer", "answer"]),
  sdp: z.string().min(1).max(24 * 1024),
});

export const WebRtcOfferMessageSchema = z.object({
  type: z.literal("webrtc:offer"),
  sdp: z.string().min(1).max(24 * 1024),
  senderId: PeerIdSchema.optional(), // Ignored server-side; overwritten with authenticated peerId
});

export const WebRtcAnswerMessageSchema = z.object({
  type: z.literal("webrtc:answer"),
  sdp: z.string().min(1).max(24 * 1024),
  senderId: PeerIdSchema.optional(),
});

export const WebRtcIceCandidateInitSchema = z.object({
  candidate: z.string().max(2048),
  sdpMid: z.string().max(128).nullable().optional(),
  sdpMLineIndex: z.number().int().min(0).max(64).nullable().optional(),
  usernameFragment: z.string().max(256).nullable().optional(),
});

export const WebRtcIceCandidateMessageSchema = z.object({
  type: z.literal("webrtc:ice-candidate"),
  candidate: WebRtcIceCandidateInitSchema,
  senderId: PeerIdSchema.optional(),
});

export const WebRtcRestartMessageSchema = z.object({
  type: z.literal("webrtc:restart"),
  reason: z.string().max(200).optional(),
  senderId: PeerIdSchema.optional(),
});

export const ConnectionPingMessageSchema = z.object({
  type: z.literal("connection:ping"),
  ts: z.number().int().nonnegative().optional(),
});

export const ConnectionPongMessageSchema = z.object({
  type: z.literal("connection:pong"),
  ts: z.number().int().nonnegative().optional(),
});

export const SignalingErrorMessageSchema = z.object({
  type: z.literal("error"),
  code: z.string().max(64),
  message: z.string().max(256),
});

/**
 * Messages allowed from client -> server after authentication.
 */
export const ClientSignalingMessageSchema = z.discriminatedUnion("type", [
  WebRtcOfferMessageSchema,
  WebRtcAnswerMessageSchema,
  WebRtcIceCandidateMessageSchema,
  WebRtcRestartMessageSchema,
  ConnectionPingMessageSchema,
]);

/**
 * All signaling messages (including auth handshake and server-emitted events).
 */
export const AnySignalingMessageSchema = z.discriminatedUnion("type", [
  AuthHelloMessageSchema,
  RoomJoinedMessageSchema,
  RoomApprovedMessageSchema,
  RoomDeclinedMessageSchema,
  RoomExpiredMessageSchema,
  PeerConnectedMessageSchema,
  PeerDisconnectedMessageSchema,
  PeerReconnectingMessageSchema,
  WebRtcOfferMessageSchema,
  WebRtcAnswerMessageSchema,
  WebRtcIceCandidateMessageSchema,
  WebRtcRestartMessageSchema,
  ConnectionPingMessageSchema,
  ConnectionPongMessageSchema,
  SignalingErrorMessageSchema,
]);

export type ClientSignalingMessage = z.infer<typeof ClientSignalingMessageSchema>;
export type AnySignalingMessage = z.infer<typeof AnySignalingMessageSchema>;
