import { DurableObject } from "cloudflare:workers";
import { PIN_TTL_MS, ROOM_TTL_MS } from "@filestream/protocol/constants";
import type { Env } from "../env.js";
import {
  checkRateLimit,
  pruneExpiredRateLimits,
  resetRateLimit,
} from "../security/rate-limit.js";
import {
  constantTimeEqual,
  generateFourDigitPin,
  generatePeerId,
  generateRandomToken,
  generateRoomId,
  sha256Hex,
} from "../security/tokens.js";
import { AppError } from "../utils/errors.js";
import { logEvent } from "../utils/logger.js";

const MAX_ACTIVE_ROOMS = 5000;
const PIN_ALLOCATION_MAX_ATTEMPTS = 25;

export interface RegistryCreateRoomResult {
  roomId: string;
  pin: string;
  pinExpiresAt: number;
  qrToken: string;
  roomExpiresAt: number;
  hostPeerId: string;
  hostSessionToken: string;
  wsTicket: string;
}

export interface RegistryLookupResult {
  roomId: string;
  joinMethod: "pin" | "qr";
}

export class RoomRegistry extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.initSchema();
    });
  }

  private initSchema(): void {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS rooms (
        room_id TEXT PRIMARY KEY,
        pin TEXT UNIQUE,
        pin_expires_at INTEGER,
        qr_token_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )
    `);
    this.ctx.storage.sql.exec(`
      CREATE INDEX IF NOT EXISTS idx_rooms_expires_at ON rooms(expires_at)
    `);
  }

  private pruneExpiredRooms(now: number): void {
    this.ctx.storage.sql.exec(
      `DELETE FROM rooms WHERE expires_at <= ?`,
      now
    );
    // Clear expired PINs so they can be reused cleanly
    this.ctx.storage.sql.exec(
      `UPDATE rooms SET pin = NULL, pin_expires_at = NULL WHERE pin_expires_at IS NOT NULL AND pin_expires_at <= ?`,
      now
    );
  }

  private allocateUniquePin(now: number): string {
    for (let attempt = 0; attempt < PIN_ALLOCATION_MAX_ATTEMPTS; attempt++) {
      const candidate = generateFourDigitPin();
      const existing = this.ctx.storage.sql
        .exec<{ room_id: string }>(
          `SELECT room_id FROM rooms WHERE pin = ? AND pin_expires_at > ?`,
          candidate,
          now
        )
        .toArray();
      if (existing.length === 0) {
        return candidate;
      }
    }
    throw new AppError(
      503,
      "RATE_LIMITED",
      "Unable to allocate unique PIN, please retry"
    );
  }

  private async scheduleCleanupAlarm(now: number): Promise<void> {
    const nextExpiry = this.ctx.storage.sql
      .exec<{ next_exp: number | null }>(
        `SELECT MIN(expires_at) AS next_exp FROM rooms WHERE expires_at > ?`,
        now
      )
      .toArray()[0]?.next_exp;

    if (nextExpiry) {
      await this.ctx.storage.setAlarm(nextExpiry);
    }
  }

  async createRoom(clientIp: string): Promise<RegistryCreateRoomResult> {
    const now = Date.now();
    this.pruneExpiredRooms(now);

    const createLimit = checkRateLimit(
      this.ctx.storage.sql,
      `create:${clientIp}`,
      {
        limit: 20,
        windowMs: 60 * 60 * 1000, // 20 rooms per hour per IP
      },
      now
    );
    if (!createLimit.allowed) {
      throw new AppError(
        429,
        "RATE_LIMITED",
        "Too many rooms created from this IP",
        { "Retry-After": String(createLimit.retryAfterSeconds) }
      );
    }

    const activeCount =
      this.ctx.storage.sql
        .exec<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM rooms`)
        .toArray()[0]?.cnt ?? 0;

    if (activeCount >= MAX_ACTIVE_ROOMS) {
      throw new AppError(
        503,
        "RATE_LIMITED",
        "Server room capacity reached, please try again later"
      );
    }

    const roomId = generateRoomId();
    const pin = this.allocateUniquePin(now);
    const pinExpiresAt = now + PIN_TTL_MS;
    const roomExpiresAt = now + ROOM_TTL_MS;
    const qrToken = generateRandomToken(32);
    const qrTokenHash = await sha256Hex(qrToken);
    const hostPeerId = generatePeerId();
    const hostSessionToken = generateRandomToken(32);
    const wsTicket = generateRandomToken(32);

    this.ctx.storage.sql.exec(
      `INSERT INTO rooms (room_id, pin, pin_expires_at, qr_token_hash, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      roomId,
      pin,
      pinExpiresAt,
      qrTokenHash,
      now,
      roomExpiresAt
    );

    // Initialize the Room DO; roll back registry entry if initialization fails
    const roomStub = this.env.ROOM.get(this.env.ROOM.idFromName(roomId));
    try {
      const initRes = await roomStub.fetch("https://internal/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomId,
          hostPeerId,
          hostSessionToken,
          wsTicket,
          roomExpiresAt,
          pinExpiresAt,
        }),
      });
      if (!initRes.ok) {
        throw new Error(`Room init failed with status ${initRes.status}`);
      }
    } catch (err) {
      this.ctx.storage.sql.exec(`DELETE FROM rooms WHERE room_id = ?`, roomId);
      throw err;
    }

    await this.scheduleCleanupAlarm(now);
    logEvent("info", "room.created", { roomId });

    return {
      roomId,
      pin,
      pinExpiresAt,
      qrToken,
      roomExpiresAt,
      hostPeerId,
      hostSessionToken,
      wsTicket,
    };
  }

  async lookupForJoin(
    clientIp: string,
    params: { pin?: string; qrToken?: string; roomId?: string }
  ): Promise<RegistryLookupResult> {
    const now = Date.now();
    this.pruneExpiredRooms(now);

    // Rate-limit join attempts per IP (strict for PIN brute-force prevention)
    const joinLimit = checkRateLimit(
      this.ctx.storage.sql,
      `join:${clientIp}`,
      {
        limit: 10,
        windowMs: 5 * 60 * 1000, // 10 attempts per 5 minutes
        blockDurationMs: 15 * 60 * 1000, // 15-minute lockout on abuse
      },
      now
    );
    if (!joinLimit.allowed) {
      logEvent("warn", "room.join.rate_limited", { clientIp });
      throw new AppError(
        429,
        "RATE_LIMITED",
        "Too many join attempts, please try again later",
        { "Retry-After": String(joinLimit.retryAfterSeconds) }
      );
    }

    if (params.pin) {
      const rows = this.ctx.storage.sql
        .exec<{ room_id: string; pin_expires_at: number | null; expires_at: number }>(
          `SELECT room_id, pin_expires_at, expires_at FROM rooms WHERE pin = ?`,
          params.pin
        )
        .toArray();

      const row = rows[0];
      if (!row || row.expires_at <= now) {
        throw new AppError(404, "INVALID_PIN", "Invalid or expired PIN");
      }
      if (!row.pin_expires_at || row.pin_expires_at <= now) {
        throw new AppError(410, "PIN_EXPIRED", "Pairing PIN has expired");
      }

      // Reset failed-join rate limit on successful PIN lookup
      resetRateLimit(this.ctx.storage.sql, `join:${clientIp}`);
      return { roomId: row.room_id, joinMethod: "pin" };
    }

    if (params.qrToken) {
      const providedHash = await sha256Hex(params.qrToken);
      const query = params.roomId
        ? this.ctx.storage.sql.exec<{
            room_id: string;
            qr_token_hash: string;
            expires_at: number;
          }>(
            `SELECT room_id, qr_token_hash, expires_at FROM rooms WHERE room_id = ?`,
            params.roomId
          )
        : this.ctx.storage.sql.exec<{
            room_id: string;
            qr_token_hash: string;
            expires_at: number;
          }>(
            `SELECT room_id, qr_token_hash, expires_at FROM rooms WHERE qr_token_hash = ?`,
            providedHash
          );

      const rows = query.toArray();
      const row = rows[0];
      if (
        !row ||
        row.expires_at <= now ||
        !constantTimeEqual(row.qr_token_hash, providedHash)
      ) {
        throw new AppError(
          401,
          "INVALID_QR_TOKEN",
          "Invalid or expired QR invitation token"
        );
      }

      resetRateLimit(this.ctx.storage.sql, `join:${clientIp}`);
      return { roomId: row.room_id, joinMethod: "qr" };
    }

    throw new AppError(400, "BAD_REQUEST", "PIN or QR token is required");
  }

  async regeneratePin(
    roomId: string
  ): Promise<{ pin: string; pinExpiresAt: number }> {
    const now = Date.now();
    this.pruneExpiredRooms(now);

    const existing = this.ctx.storage.sql
      .exec<{ room_id: string; expires_at: number }>(
        `SELECT room_id, expires_at FROM rooms WHERE room_id = ?`,
        roomId
      )
      .toArray()[0];

    if (!existing || existing.expires_at <= now) {
      throw new AppError(404, "ROOM_NOT_FOUND", "Room not found or expired");
    }

    const pin = this.allocateUniquePin(now);
    const pinExpiresAt = now + PIN_TTL_MS;

    this.ctx.storage.sql.exec(
      `UPDATE rooms SET pin = ?, pin_expires_at = ? WHERE room_id = ?`,
      pin,
      pinExpiresAt,
      roomId
    );

    logEvent("info", "room.pin_regenerated", { roomId });
    return { pin, pinExpiresAt };
  }

  async deleteRoom(roomId: string): Promise<void> {
    this.ctx.storage.sql.exec(`DELETE FROM rooms WHERE room_id = ?`, roomId);
    logEvent("info", "room.deleted_from_registry", { roomId });
  }

  override async alarm(): Promise<void> {
    const now = Date.now();
    this.pruneExpiredRooms(now);
    pruneExpiredRateLimits(this.ctx.storage.sql, 24 * 60 * 60 * 1000, now);
    await this.scheduleCleanupAlarm(now);
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (request.method === "POST" && url.pathname === "/create") {
        const body = (await request.json()) as { clientIp: string };
        const result = await this.createRoom(body.clientIp);
        return Response.json(result, { status: 201 });
      }

      if (request.method === "POST" && url.pathname === "/lookup") {
        const body = (await request.json()) as {
          clientIp: string;
          pin?: string;
          qrToken?: string;
          roomId?: string;
        };
        const result = await this.lookupForJoin(body.clientIp, {
          pin: body.pin,
          qrToken: body.qrToken,
          roomId: body.roomId,
        });
        return Response.json(result);
      }

      if (request.method === "POST" && url.pathname === "/regenerate-pin") {
        const body = (await request.json()) as { roomId: string };
        const result = await this.regeneratePin(body.roomId);
        return Response.json(result);
      }

      if (request.method === "DELETE" && url.pathname === "/room") {
        const body = (await request.json()) as { roomId: string };
        await this.deleteRoom(body.roomId);
        return Response.json({ ok: true });
      }

      return new Response("Not Found", { status: 404 });
    } catch (err) {
      if (err instanceof AppError) {
        return Response.json(
          {
            ok: false,
            error: { code: err.code, message: err.message },
            headers: err.headers,
          },
          { status: err.status }
        );
      }
      logEvent("error", "registry.internal_error");
      return Response.json(
        {
          ok: false,
          error: { code: "INTERNAL_ERROR", message: "Internal registry error" },
        },
        { status: 500 }
      );
    }
  }
}
