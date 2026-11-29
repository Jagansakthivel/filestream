import type { z } from "zod";
import {
  JoinRoomRequestSchema,
  PeerActionRequestSchema,
  RoomIdSchema,
} from "@filestream/protocol/schemas";
import type { Env } from "../env.js";
import { getClientIp } from "../security/origin.js";
import { extractBearerToken } from "../security/tokens.js";
import { AppError } from "../utils/errors.js";
import { jsonResponse } from "../utils/response.js";

async function parseJsonBody<T>(
  request: Request,
  schema: z.ZodType<T>
): Promise<T> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new AppError(400, "BAD_REQUEST", "Invalid JSON body");
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      result.error.issues[0]?.message ?? "Invalid request payload"
    );
  }
  return result.data;
}

function getRegistryStub(env: Env): DurableObjectStub {
  return env.ROOM_REGISTRY.get(env.ROOM_REGISTRY.idFromName("global"));
}

function getRoomStub(env: Env, roomId: string): DurableObjectStub {
  const parsed = RoomIdSchema.safeParse(roomId);
  if (!parsed.success) {
    throw new AppError(400, "VALIDATION_ERROR", "Invalid room ID");
  }
  return env.ROOM.get(env.ROOM.idFromName(parsed.data));
}

async function forwardDoJson(res: Response): Promise<Response> {
  const data = (await res.json()) as {
    ok?: boolean;
    error?: { code: string; message: string };
    headers?: Record<string, string>;
  };
  const headers = data.headers ?? {};
  if (!res.ok && data.error) {
    return jsonResponse({ ok: false, error: data.error }, res.status, headers);
  }
  return jsonResponse({ ok: true, ...data }, res.status, headers);
}

export async function handleCreateRoom(
  request: Request,
  env: Env
): Promise<Response> {
  const clientIp = getClientIp(request);
  const registry = getRegistryStub(env);
  const res = await registry.fetch("https://internal/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientIp }),
  });
  return forwardDoJson(res);
}

export async function handleJoinRoom(
  request: Request,
  env: Env
): Promise<Response> {
  const body = await parseJsonBody(request, JoinRoomRequestSchema);
  const clientIp = getClientIp(request);
  const registry = getRegistryStub(env);

  const lookupRes = await registry.fetch("https://internal/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clientIp,
      pin: body.pin,
      qrToken: body.qrToken,
      roomId: body.roomId,
    }),
  });

  if (!lookupRes.ok) {
    return forwardDoJson(lookupRes);
  }

  const lookup = (await lookupRes.json()) as {
    roomId: string;
    joinMethod: "pin" | "qr";
  };

  const roomStub = getRoomStub(env, lookup.roomId);
  const joinRes = await roomStub.fetch("https://internal/join", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ joinMethod: lookup.joinMethod }),
  });

  return forwardDoJson(joinRes);
}

export async function handleApprovePeer(
  request: Request,
  env: Env,
  roomId: string
): Promise<Response> {
  const token = extractBearerToken(request);
  if (!token) {
    throw new AppError(401, "UNAUTHORIZED", "Missing Bearer session token");
  }
  const body = await parseJsonBody(request, PeerActionRequestSchema);
  const roomStub = getRoomStub(env, roomId);
  const res = await roomStub.fetch("https://internal/approve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, peerId: body.peerId }),
  });
  return forwardDoJson(res);
}

export async function handleDeclinePeer(
  request: Request,
  env: Env,
  roomId: string
): Promise<Response> {
  const token = extractBearerToken(request);
  if (!token) {
    throw new AppError(401, "UNAUTHORIZED", "Missing Bearer session token");
  }
  const body = await parseJsonBody(request, PeerActionRequestSchema);
  const roomStub = getRoomStub(env, roomId);
  const res = await roomStub.fetch("https://internal/decline", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, peerId: body.peerId }),
  });
  return forwardDoJson(res);
}

export async function handleRegeneratePin(
  request: Request,
  env: Env,
  roomId: string
): Promise<Response> {
  const token = extractBearerToken(request);
  if (!token) {
    throw new AppError(401, "UNAUTHORIZED", "Missing Bearer session token");
  }
  const roomStub = getRoomStub(env, roomId);
  const verifyRes = await roomStub.fetch("https://internal/verify-host", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  if (!verifyRes.ok) {
    return forwardDoJson(verifyRes);
  }

  const registry = getRegistryStub(env);
  const res = await registry.fetch("https://internal/regenerate-pin", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ roomId }),
  });
  return forwardDoJson(res);
}

export async function handleIssueWsTicket(
  request: Request,
  env: Env,
  roomId: string
): Promise<Response> {
  const token = extractBearerToken(request);
  if (!token) {
    throw new AppError(401, "UNAUTHORIZED", "Missing Bearer session token");
  }
  const roomStub = getRoomStub(env, roomId);
  const res = await roomStub.fetch("https://internal/ws-ticket", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  return forwardDoJson(res);
}

export async function handleDeleteRoom(
  request: Request,
  env: Env,
  roomId: string
): Promise<Response> {
  const token = extractBearerToken(request);
  if (!token) {
    throw new AppError(401, "UNAUTHORIZED", "Missing Bearer session token");
  }
  const roomStub = getRoomStub(env, roomId);
  const res = await roomStub.fetch("https://internal/terminate", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  return forwardDoJson(res);
}

export async function handleWebSocketUpgrade(
  request: Request,
  env: Env
): Promise<Response> {
  if (request.headers.get("Upgrade") !== "websocket") {
    throw new AppError(426, "UPGRADE_REQUIRED", "Expected Upgrade: websocket");
  }
  const url = new URL(request.url);
  const roomId = url.searchParams.get("roomId") ?? "";
  const roomStub = getRoomStub(env, roomId);
  return roomStub.fetch(request);
}
