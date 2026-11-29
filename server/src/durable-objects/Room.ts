import { DurableObject } from "cloudflare:workers";
import {
  MAX_PEERS_PER_ROOM,
  MAX_SIGNALING_MESSAGE_BYTES,
  WS_AUTH_HANDSHAKE_TIMEOUT_MS,
  WS_CLOSE_CODES,
  WS_TICKET_TTL_MS,
} from "@filestream/protocol/constants";
import {
  AuthHelloMessageSchema,
  ClientSignalingMessageSchema,
} from "@filestream/protocol/signaling";
import type { PeerRole } from "@filestream/protocol/schemas";
import type { Env } from "../env.js";
import {
  constantTimeEqual,
  generatePeerId,
  generateRandomToken,
  sha256Hex,
} from "../security/tokens.js";
import { AppError } from "../utils/errors.js";
import { logEvent } from "../utils/logger.js";

const WS_RATE_LIMIT_MAX_MSGS = 60;
const WS_RATE_LIMIT_WINDOW_MS = 1000;

interface SocketAttachment {
  socketId: string;
  peerId: string | null;
  role: PeerRole | null;
  authenticated: boolean;
  connectedAt: number;
  authDeadline: number;
  msgCount: number;
  msgWindowStart: number;
}

type SessionRow = {
  [key: string]: SqlStorageValue;
  peer_id: string;
  role: PeerRole;
  token_hash: string;
  status: "pending" | "approved" | "declined";
  created_at: number;
  expires_at: number;
  last_seen_at: number;
};

type RoomStateRow = {
  [key: string]: SqlStorageValue;
  room_id: string;
  status: "active" | "expired" | "terminated";
  host_peer_id: string;
  created_at: number;
  expires_at: number;
  pin_expires_at: number;
};

export class Room extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.initSchema();
    });
  }

  private initSchema(): void {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS room_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        room_id TEXT NOT NULL,
        status TEXT NOT NULL,
        host_peer_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        pin_expires_at INTEGER NOT NULL
      )
    `);
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        peer_id TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
      )
    `);
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS ws_tickets (
        ticket_hash TEXT PRIMARY KEY,
        peer_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        used INTEGER NOT NULL DEFAULT 0
      )
    `);
  }

  private getRoomState(): RoomStateRow | null {
    const rows = this.ctx.storage.sql
      .exec<RoomStateRow>(
        `SELECT room_id, status, host_peer_id, created_at, expires_at, pin_expires_at FROM room_state WHERE id = 1`
      )
      .toArray();
    return rows[0] ?? null;
  }

  private assertActiveRoom(now = Date.now()): RoomStateRow {
    const state = this.getRoomState();
    if (!state) {
      throw new AppError(404, "ROOM_NOT_FOUND", "Room does not exist");
    }
    if (state.status !== "active" || state.expires_at <= now) {
      throw new AppError(410, "ROOM_EXPIRED", "Room has expired or closed");
    }
    return state;
  }

  private async verifyBearerSession(
    token: string,
    requiredRole?: PeerRole
  ): Promise<SessionRow> {
    const now = Date.now();
    this.assertActiveRoom(now);
    const tokenHash = await sha256Hex(token);
    const sessions = this.ctx.storage.sql
      .exec<SessionRow>(
        `SELECT peer_id, role, token_hash, status, created_at, expires_at, last_seen_at FROM sessions WHERE expires_at > ?`,
        now
      )
      .toArray();

    const matched = sessions.find((s) =>
      constantTimeEqual(s.token_hash, tokenHash)
    );
    if (!matched) {
      throw new AppError(401, "UNAUTHORIZED", "Invalid or expired session token");
    }
    if (matched.status === "declined") {
      throw new AppError(403, "FORBIDDEN", "Session was declined by host");
    }
    if (requiredRole && matched.role !== requiredRole) {
      throw new AppError(403, "FORBIDDEN", "Host privileges required");
    }
    return matched;
  }

  private async issueWsTicket(peerId: string, now = Date.now()): Promise<string> {
    const ticket = generateRandomToken(32);
    const ticketHash = await sha256Hex(ticket);
    this.ctx.storage.sql.exec(
      `DELETE FROM ws_tickets WHERE used = 1 OR expires_at <= ?`,
      now
    );
    this.ctx.storage.sql.exec(
      `INSERT INTO ws_tickets (ticket_hash, peer_id, expires_at, used) VALUES (?, ?, ?, 0)`,
      ticketHash,
      peerId,
      now + WS_TICKET_TTL_MS
    );
    return ticket;
  }

  private async storeProvidedWsTicket(
    peerId: string,
    ticket: string,
    now = Date.now()
  ): Promise<void> {
    const ticketHash = await sha256Hex(ticket);
    this.ctx.storage.sql.exec(
      `INSERT INTO ws_tickets (ticket_hash, peer_id, expires_at, used) VALUES (?, ?, ?, 0)`,
      ticketHash,
      peerId,
      now + WS_TICKET_TTL_MS
    );
  }

  private async scheduleNextAlarm(now = Date.now()): Promise<void> {
    const state = this.getRoomState();
    if (!state || state.status !== "active") return;

    let nextAlarm = state.expires_at;
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (att && !att.authenticated && att.authDeadline < nextAlarm) {
        nextAlarm = att.authDeadline;
      }
    }
    await this.ctx.storage.setAlarm(Math.max(now + 100, nextAlarm));
  }

  private sendJson(ws: WebSocket, payload: unknown): void {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Ignore send errors on closing sockets
    }
  }

  private getAuthenticatedSockets(): Array<{
    ws: WebSocket;
    att: SocketAttachment;
  }> {
    const result: Array<{ ws: WebSocket; att: SocketAttachment }> = [];
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (att && att.authenticated && att.peerId && att.role) {
        result.push({ ws, att });
      }
    }
    return result;
  }

  private findSocketsByPeerId(peerId: string): WebSocket[] {
    const matches: WebSocket[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (att?.authenticated && att.peerId === peerId) {
        matches.push(ws);
      }
    }
    return matches;
  }

  private async closeRoom(reason: "expired" | "terminated"): Promise<void> {
    const state = this.getRoomState();
    if (state) {
      for (const ws of this.ctx.getWebSockets()) {
        this.sendJson(ws, {
          type: "room:expired",
          roomId: state.room_id,
          reason,
        });
        try {
          ws.close(
            reason === "terminated"
              ? WS_CLOSE_CODES.ROOM_TERMINATED
              : WS_CLOSE_CODES.ROOM_EXPIRED,
            reason
          );
        } catch {
          // ignore
        }
      }

      this.ctx.storage.sql.exec(`DELETE FROM ws_tickets`);
      this.ctx.storage.sql.exec(`DELETE FROM sessions`);
      this.ctx.storage.sql.exec(
        `UPDATE room_state SET status = ? WHERE id = 1`,
        reason
      );

      // Remove from RoomRegistry
      const registryStub = this.env.ROOM_REGISTRY.get(
        this.env.ROOM_REGISTRY.idFromName("global")
      );
      await registryStub.fetch("https://internal/room", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId: state.room_id }),
      });
    }
  }

  override async alarm(): Promise<void> {
    const now = Date.now();
    const state = this.getRoomState();
    if (!state || state.status !== "active") return;

    if (state.expires_at <= now) {
      logEvent("info", "room.expired", { roomId: state.room_id });
      await this.closeRoom("expired");
      return;
    }

    // Close unauthenticated sockets past their auth handshake deadline
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (att && !att.authenticated && att.authDeadline <= now) {
        this.sendJson(ws, {
          type: "error",
          code: "AUTH_TIMEOUT",
          message: "Authentication handshake timed out",
        });
        try {
          ws.close(WS_CLOSE_CODES.AUTH_TIMEOUT, "Authentication timeout");
        } catch {
          // ignore
        }
      }
    }

    // Prune expired ws_tickets
    this.ctx.storage.sql.exec(
      `DELETE FROM ws_tickets WHERE expires_at <= ?`,
      now
    );

    await this.scheduleNextAlarm(now);
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // WebSocket Upgrade
    if (request.headers.get("Upgrade") === "websocket") {
      try {
        const now = Date.now();
        this.assertActiveRoom(now);

        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair);
        if (!client || !server) {
          return new Response("WebSocketPair failed", { status: 500 });
        }

        this.ctx.acceptWebSocket(server);
        const attachment: SocketAttachment = {
          socketId: generateRandomToken(8),
          peerId: null,
          role: null,
          authenticated: false,
          connectedAt: now,
          authDeadline: now + WS_AUTH_HANDSHAKE_TIMEOUT_MS,
          msgCount: 0,
          msgWindowStart: now,
        };
        server.serializeAttachment(attachment);
        await this.scheduleNextAlarm(now);

        return new Response(null, { status: 101, webSocket: client });
      } catch (err) {
        if (err instanceof AppError) {
          return Response.json(
            { ok: false, error: { code: err.code, message: err.message } },
            { status: err.status }
          );
        }
        return new Response("Internal error", { status: 500 });
      }
    }

    try {
      if (request.method === "POST" && url.pathname === "/init") {
        const body = (await request.json()) as {
          roomId: string;
          hostPeerId: string;
          hostSessionToken: string;
          wsTicket: string;
          roomExpiresAt: number;
          pinExpiresAt: number;
        };
        const now = Date.now();
        const hostTokenHash = await sha256Hex(body.hostSessionToken);

        this.ctx.storage.sql.exec(
          `INSERT OR REPLACE INTO room_state (id, room_id, status, host_peer_id, created_at, expires_at, pin_expires_at)
           VALUES (1, ?, 'active', ?, ?, ?, ?)`,
          body.roomId,
          body.hostPeerId,
          now,
          body.roomExpiresAt,
          body.pinExpiresAt
        );
        this.ctx.storage.sql.exec(
          `INSERT INTO sessions (peer_id, role, token_hash, status, created_at, expires_at, last_seen_at)
           VALUES (?, 'host', ?, 'approved', ?, ?, ?)`,
          body.hostPeerId,
          hostTokenHash,
          now,
          body.roomExpiresAt,
          now
        );
        await this.storeProvidedWsTicket(body.hostPeerId, body.wsTicket, now);
        await this.scheduleNextAlarm(now);

        return Response.json({ ok: true }, { status: 201 });
      }

      if (request.method === "POST" && url.pathname === "/join") {
        const body = (await request.json()) as {
          joinMethod: "pin" | "qr";
        };

        // Pre-compute crypto values BEFORE the synchronous SQLite capacity check + insert
        // so concurrent /join requests cannot race across an await boundary.
        const peerId = generatePeerId();
        const peerSessionToken = generateRandomToken(32);
        const tokenHash = await sha256Hex(peerSessionToken);
        const wsTicket = generateRandomToken(32);
        const wsTicketHash = await sha256Hex(wsTicket);

        const now = Date.now();
        const state = this.assertActiveRoom(now);

        // Enforce max 2 active devices (1 host + 1 guest) atomically
        const activeGuests = this.ctx.storage.sql
          .exec<{ peer_id: string; status: string }>(
            `SELECT peer_id, status FROM sessions WHERE role = 'guest' AND status IN ('pending', 'approved') AND expires_at > ?`,
            now
          )
          .toArray();

        if (activeGuests.length >= MAX_PEERS_PER_ROOM - 1) {
          throw new AppError(
            409,
            "ROOM_FULL",
            "Room already has the maximum of two devices"
          );
        }

        // Prune previously declined guest rows to keep sessions table bounded
        this.ctx.storage.sql.exec(
          `DELETE FROM sessions WHERE role = 'guest' AND status = 'declined'`
        );

        this.ctx.storage.sql.exec(
          `INSERT INTO sessions (peer_id, role, token_hash, status, created_at, expires_at, last_seen_at)
           VALUES (?, 'guest', ?, 'pending', ?, ?, ?)`,
          peerId,
          tokenHash,
          now,
          state.expires_at,
          now
        );
        this.ctx.storage.sql.exec(
          `DELETE FROM ws_tickets WHERE used = 1 OR expires_at <= ?`,
          now
        );
        this.ctx.storage.sql.exec(
          `INSERT INTO ws_tickets (ticket_hash, peer_id, expires_at, used) VALUES (?, ?, ?, 0)`,
          wsTicketHash,
          peerId,
          now + WS_TICKET_TTL_MS
        );

        // Notify connected host that a peer is requesting access
        for (const hostWs of this.findSocketsByPeerId(state.host_peer_id)) {
          this.sendJson(hostWs, {
            type: "room:joined",
            roomId: state.room_id,
            peerId,
            role: "guest",
            status: "pending",
            joinMethod: body.joinMethod,
          });
        }

        logEvent("info", "room.peer_join_pending", {
          roomId: state.room_id,
          peerId,
        });

        return Response.json(
          {
            ok: true,
            roomId: state.room_id,
            peerId,
            status: "pending",
            peerSessionToken,
            wsTicket,
          },
          { status: 202 }
        );
      }

      if (request.method === "POST" && url.pathname === "/approve") {
        const body = (await request.json()) as {
          token: string;
          peerId: string;
        };
        const state = this.assertActiveRoom();
        await this.verifyBearerSession(body.token, "host");

        const guest = this.ctx.storage.sql
          .exec<SessionRow>(
            `SELECT peer_id, role, token_hash, status, created_at, expires_at, last_seen_at
             FROM sessions WHERE peer_id = ? AND role = 'guest'`,
            body.peerId
          )
          .toArray()[0];

        if (!guest) {
          throw new AppError(404, "NOT_FOUND", "Pending peer not found");
        }
        if (guest.status === "declined") {
          throw new AppError(409, "FORBIDDEN", "Peer was already declined");
        }

        this.ctx.storage.sql.exec(
          `UPDATE sessions SET status = 'approved' WHERE peer_id = ?`,
          body.peerId
        );

        // Notify guest & host over WebSocket
        const guestSockets = this.findSocketsByPeerId(body.peerId);
        for (const gWs of guestSockets) {
          this.sendJson(gWs, {
            type: "room:approved",
            roomId: state.room_id,
            peerId: body.peerId,
          });
        }

        const hostSockets = this.findSocketsByPeerId(state.host_peer_id);
        if (guestSockets.length > 0 && hostSockets.length > 0) {
          for (const hWs of hostSockets) {
            this.sendJson(hWs, {
              type: "peer:connected",
              peerId: body.peerId,
              role: "guest",
            });
          }
          for (const gWs of guestSockets) {
            this.sendJson(gWs, {
              type: "peer:connected",
              peerId: state.host_peer_id,
              role: "host",
            });
          }
        }

        logEvent("info", "room.peer_approved", {
          roomId: state.room_id,
          peerId: body.peerId,
        });

        return Response.json({
          ok: true,
          roomId: state.room_id,
          peerId: body.peerId,
          status: "approved",
        });
      }

      if (request.method === "POST" && url.pathname === "/decline") {
        const body = (await request.json()) as {
          token: string;
          peerId: string;
        };
        const state = this.assertActiveRoom();
        await this.verifyBearerSession(body.token, "host");

        const guest = this.ctx.storage.sql
          .exec<SessionRow>(
            `SELECT peer_id, role FROM sessions WHERE peer_id = ? AND role = 'guest'`,
            body.peerId
          )
          .toArray()[0];

        if (!guest) {
          throw new AppError(404, "NOT_FOUND", "Peer not found");
        }

        this.ctx.storage.sql.exec(
          `UPDATE sessions SET status = 'declined' WHERE peer_id = ?`,
          body.peerId
        );

        for (const gWs of this.findSocketsByPeerId(body.peerId)) {
          this.sendJson(gWs, {
            type: "room:declined",
            roomId: state.room_id,
            peerId: body.peerId,
            reason: "Declined by host",
          });
          try {
            gWs.close(WS_CLOSE_CODES.DECLINED_BY_HOST, "Declined by host");
          } catch {
            // ignore
          }
        }

        logEvent("info", "room.peer_declined", {
          roomId: state.room_id,
          peerId: body.peerId,
        });

        return Response.json({
          ok: true,
          roomId: state.room_id,
          peerId: body.peerId,
          status: "declined",
        });
      }

      if (request.method === "POST" && url.pathname === "/verify-host") {
        const body = (await request.json()) as { token: string };
        const state = this.assertActiveRoom();
        await this.verifyBearerSession(body.token, "host");
        return Response.json({ ok: true, roomId: state.room_id });
      }

      if (request.method === "POST" && url.pathname === "/ws-ticket") {
        const body = (await request.json()) as { token: string };
        const state = this.assertActiveRoom();
        const session = await this.verifyBearerSession(body.token);
        const wsTicket = await this.issueWsTicket(session.peer_id);
        return Response.json({
          ok: true,
          roomId: state.room_id,
          peerId: session.peer_id,
          wsTicket,
        });
      }

      if (request.method === "DELETE" && url.pathname === "/terminate") {
        const body = (await request.json()) as { token: string };
        const state = this.assertActiveRoom();
        await this.verifyBearerSession(body.token, "host");
        await this.closeRoom("terminated");
        logEvent("info", "room.terminated", { roomId: state.room_id });
        return Response.json({ ok: true, roomId: state.room_id });
      }

      return new Response("Not Found", { status: 404 });
    } catch (err) {
      if (err instanceof AppError) {
        return Response.json(
          { ok: false, error: { code: err.code, message: err.message } },
          { status: err.status }
        );
      }
      logEvent("error", "room.internal_error");
      return Response.json(
        {
          ok: false,
          error: { code: "INTERNAL_ERROR", message: "Internal room error" },
        },
        { status: 500 }
      );
    }
  }

  override async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer
  ): Promise<void> {
    const now = Date.now();
    const att = ws.deserializeAttachment() as SocketAttachment | null;
    if (!att) {
      ws.close(WS_CLOSE_CODES.UNAUTHORIZED, "Missing socket state");
      return;
    }

    // Reject binary frames on signaling channel & enforce max message size
    if (typeof message !== "string") {
      this.sendJson(ws, {
        type: "error",
        code: "INVALID_MESSAGE",
        message: "Binary frames are not allowed on signaling channel",
      });
      ws.close(WS_CLOSE_CODES.INVALID_MESSAGE, "Binary not allowed");
      return;
    }

    if (new TextEncoder().encode(message).byteLength > MAX_SIGNALING_MESSAGE_BYTES) {
      this.sendJson(ws, {
        type: "error",
        code: "MESSAGE_TOO_LARGE",
        message: "Signaling message exceeds maximum size",
      });
      ws.close(WS_CLOSE_CODES.INVALID_MESSAGE, "Message too large");
      return;
    }

    // Per-socket rate limiting
    if (now - att.msgWindowStart >= WS_RATE_LIMIT_WINDOW_MS) {
      att.msgCount = 1;
      att.msgWindowStart = now;
    } else {
      att.msgCount += 1;
      if (att.msgCount > WS_RATE_LIMIT_MAX_MSGS) {
        ws.serializeAttachment(att);
        this.sendJson(ws, {
          type: "error",
          code: "RATE_LIMITED",
          message: "WebSocket message rate limit exceeded",
        });
        ws.close(WS_CLOSE_CODES.RATE_LIMITED, "Rate limited");
        return;
      }
    }
    ws.serializeAttachment(att);

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(message);
    } catch {
      this.sendJson(ws, {
        type: "error",
        code: "INVALID_JSON",
        message: "Malformed JSON payload",
      });
      return;
    }

    // Unauthenticated socket MUST complete auth:hello within handshake timeout
    if (!att.authenticated) {
      if (now > att.authDeadline) {
        ws.close(WS_CLOSE_CODES.AUTH_TIMEOUT, "Authentication timeout");
        return;
      }
      const authResult = AuthHelloMessageSchema.safeParse(parsedJson);
      if (!authResult.success) {
        this.sendJson(ws, {
          type: "error",
          code: "UNAUTHORIZED",
          message: "First message must be a valid auth:hello handshake",
        });
        ws.close(WS_CLOSE_CODES.UNAUTHORIZED, "Unauthorized");
        return;
      }

      const ticketHash = await sha256Hex(authResult.data.ticket);
      const ticketRow = this.ctx.storage.sql
        .exec<{
          ticket_hash: string;
          peer_id: string;
          expires_at: number;
          used: number;
        }>(
          `SELECT ticket_hash, peer_id, expires_at, used FROM ws_tickets WHERE ticket_hash = ?`,
          ticketHash
        )
        .toArray()[0];

      if (!ticketRow || ticketRow.used !== 0 || ticketRow.expires_at <= now) {
        this.sendJson(ws, {
          type: "error",
          code: "UNAUTHORIZED",
          message: "Invalid, expired, or already used WebSocket ticket",
        });
        ws.close(WS_CLOSE_CODES.UNAUTHORIZED, "Invalid ticket");
        return;
      }

      // Mark ticket used atomically (single-use prevents session replay)
      this.ctx.storage.sql.exec(
        `UPDATE ws_tickets SET used = 1 WHERE ticket_hash = ?`,
        ticketHash
      );

      const session = this.ctx.storage.sql
        .exec<SessionRow>(
          `SELECT peer_id, role, status, expires_at FROM sessions WHERE peer_id = ?`,
          ticketRow.peer_id
        )
        .toArray()[0];

      if (!session || session.expires_at <= now || session.status === "declined") {
        ws.close(WS_CLOSE_CODES.UNAUTHORIZED, "Session invalid");
        return;
      }

      // Close any stale/duplicate sockets for this peerId
      for (const existingWs of this.findSocketsByPeerId(session.peer_id)) {
        const existingAtt = existingWs.deserializeAttachment() as SocketAttachment | null;
        if (existingAtt && existingAtt.socketId !== att.socketId) {
          try {
            existingWs.close(
              WS_CLOSE_CODES.REPLACED_BY_NEW_CONNECTION,
              "Replaced by newer connection"
            );
          } catch {
            // ignore
          }
        }
      }

      att.authenticated = true;
      att.peerId = session.peer_id;
      att.role = session.role;
      ws.serializeAttachment(att);

      this.ctx.storage.sql.exec(
        `UPDATE sessions SET last_seen_at = ? WHERE peer_id = ?`,
        now,
        session.peer_id
      );

      const state = this.getRoomState();
      if (!state || state.status !== "active") {
        ws.close(WS_CLOSE_CODES.ROOM_EXPIRED, "Room inactive");
        return;
      }

      this.sendJson(ws, {
        type: "room:joined",
        roomId: state.room_id,
        peerId: session.peer_id,
        role: session.role,
        status: session.status,
      });

      // If this peer is approved, notify other approved peer(s)
      if (session.status === "approved") {
        for (const peer of this.getAuthenticatedSockets()) {
          if (peer.att.peerId !== session.peer_id) {
            const peerSession = this.ctx.storage.sql
              .exec<{ status: string }>(
                `SELECT status FROM sessions WHERE peer_id = ?`,
                peer.att.peerId
              )
              .toArray()[0];
            if (peerSession?.status === "approved") {
              this.sendJson(peer.ws, {
                type: "peer:connected",
                peerId: session.peer_id,
                role: session.role,
              });
              this.sendJson(ws, {
                type: "peer:connected",
                peerId: peer.att.peerId,
                role: peer.att.role,
              });
            }
          }
        }
      }

      return;
    }

    // Authenticated message handling
    const state = this.getRoomState();
    if (!state || state.status !== "active" || state.expires_at <= now) {
      ws.close(WS_CLOSE_CODES.ROOM_EXPIRED, "Room expired");
      return;
    }

    const msgResult = ClientSignalingMessageSchema.safeParse(parsedJson);
    if (!msgResult.success) {
      this.sendJson(ws, {
        type: "error",
        code: "INVALID_MESSAGE",
        message: "Malformed or unsupported signaling message",
      });
      return;
    }

    const msg = msgResult.data;

    if (msg.type === "connection:ping") {
      this.sendJson(ws, {
        type: "connection:pong",
        ts: msg.ts ?? now,
      });
      return;
    }

    // WebRTC signaling forwarding: only between approved peers in this room
    const senderSession = this.ctx.storage.sql
      .exec<{ status: string }>(
        `SELECT status FROM sessions WHERE peer_id = ?`,
        att.peerId
      )
      .toArray()[0];

    if (!senderSession || senderSession.status !== "approved") {
      this.sendJson(ws, {
        type: "error",
        code: "FORBIDDEN",
        message: "Peer is not approved to exchange WebRTC signaling",
      });
      return;
    }

    // Never trust client-supplied senderId; overwrite with authenticated att.peerId
    const forwardPayload = {
      ...msg,
      senderId: att.peerId!,
    };

    let forwarded = 0;
    for (const peer of this.getAuthenticatedSockets()) {
      if (peer.att.peerId === att.peerId) continue;
      const peerSession = this.ctx.storage.sql
        .exec<{ status: string }>(
          `SELECT status FROM sessions WHERE peer_id = ?`,
          peer.att.peerId
        )
        .toArray()[0];

      if (peerSession?.status === "approved") {
        this.sendJson(peer.ws, forwardPayload);
        forwarded += 1;
      }
    }

    if (forwarded === 0) {
      this.sendJson(ws, {
        type: "error",
        code: "PEER_UNAVAILABLE",
        message: "No approved peer is currently connected",
      });
    }
  }

  override async webSocketClose(
    ws: WebSocket,
    code: number,
    _reason: string,
    _wasClean: boolean
  ): Promise<void> {
    const att = ws.deserializeAttachment() as SocketAttachment | null;
    if (
      att?.authenticated &&
      att.peerId &&
      att.role &&
      code !== WS_CLOSE_CODES.REPLACED_BY_NEW_CONNECTION
    ) {
      const remainingSamePeer = this.findSocketsByPeerId(att.peerId).filter(
        (s) => {
          const sAtt = s.deserializeAttachment() as SocketAttachment | null;
          return sAtt?.socketId !== att.socketId;
        }
      );
      if (remainingSamePeer.length === 0) {
        for (const peer of this.getAuthenticatedSockets()) {
          if (peer.att.peerId !== att.peerId) {
            this.sendJson(peer.ws, {
              type: "peer:disconnected",
              peerId: att.peerId,
              role: att.role,
              reason: "Peer disconnected",
            });
          }
        }
      }
    }
    try {
      ws.close(code, "Closed");
    } catch {
      // ignore
    }
  }

  override async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    await this.webSocketClose(ws, 1011, "WebSocket error", false);
  }
}
