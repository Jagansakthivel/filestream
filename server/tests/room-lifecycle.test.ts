import { env, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";

const ORIGIN = "http://localhost:5173";

async function createRoom(ip = "198.51.100.1") {
  const res = await SELF.fetch("https://example.com/api/rooms", {
    method: "POST",
    headers: {
      Origin: ORIGIN,
      "CF-Connecting-IP": ip,
    },
  });
  return { res, body: (await res.json()) as Record<string, any> };
}

describe("Room Lifecycle & HTTP API", () => {
  it("returns healthy status and version metadata", async () => {
    const healthRes = await SELF.fetch("https://example.com/health");
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as any;
    expect(health.ok).toBe(true);
    expect(health.status).toBe("healthy");

    const verRes = await SELF.fetch("https://example.com/api/version");
    expect(verRes.status).toBe(200);
    const ver = (await verRes.json()) as any;
    expect(ver.ok).toBe(true);
    expect(ver.protocolVersion).toBe("1.0.0");
  });

  it("creates a room with random roomId, 4-digit PIN, QR token, and host credentials", async () => {
    const { res, body } = await createRoom("198.51.100.2");
    expect(res.status).toBe(201);
    expect(body.ok).toBe(true);
    expect(body.roomId).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(body.pin).toMatch(/^\d{4}$/);
    expect(body.qrToken).toMatch(/^[A-Za-z0-9_-]{32,128}$/);
    expect(body.hostSessionToken).toMatch(/^[A-Za-z0-9_-]{32,128}$/);
    expect(body.wsTicket).toMatch(/^[A-Za-z0-9_-]{32,128}$/);
    expect(body.pinExpiresAt).toBeGreaterThan(Date.now());
    expect(body.roomExpiresAt).toBeGreaterThan(body.pinExpiresAt);
  });

  it("prevents PIN collisions across concurrently created rooms", async () => {
    const pins = new Set<string>();
    for (let i = 0; i < 15; i++) {
      const { res, body } = await createRoom(`198.51.100.${10 + i}`);
      expect(res.status).toBe(201);
      expect(pins.has(body.pin)).toBe(false);
      pins.add(body.pin);
    }
    expect(pins.size).toBe(15);
  });

  it("supports joining with valid PIN and rejects invalid PIN", async () => {
    const { body: created } = await createRoom("198.51.100.30");

    const badJoin = await SELF.fetch("https://example.com/api/rooms/join", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.31",
      },
      body: JSON.stringify({ pin: "9999" === created.pin ? "0000" : "9999" }),
    });
    expect(badJoin.status).toBe(404);
    const badBody = (await badJoin.json()) as any;
    expect(badBody.ok).toBe(false);
    expect(badBody.error.code).toBe("INVALID_PIN");

    const goodJoin = await SELF.fetch("https://example.com/api/rooms/join", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.32",
      },
      body: JSON.stringify({ pin: created.pin }),
    });
    expect(goodJoin.status).toBe(202);
    const goodBody = (await goodJoin.json()) as any;
    expect(goodBody.ok).toBe(true);
    expect(goodBody.roomId).toBe(created.roomId);
    expect(goodBody.status).toBe("pending");
    expect(goodBody.peerSessionToken).toBeTruthy();
    expect(goodBody.wsTicket).toBeTruthy();
  });

  it("rejects expired PIN and allows PIN regeneration", async () => {
    vi.useFakeTimers();
    const baseTime = new Date("2026-11-29T10:00:00Z").getTime();
    vi.setSystemTime(baseTime);

    const { body: created } = await createRoom("198.51.100.40");

    // Advance 6 minutes (past 5-minute PIN TTL)
    vi.setSystemTime(baseTime + 6 * 60 * 1000);

    const expiredJoin = await SELF.fetch("https://example.com/api/rooms/join", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.41",
      },
      body: JSON.stringify({ pin: created.pin }),
    });
    expect([404, 410]).toContain(expiredJoin.status);

    // Host regenerates PIN
    const regenRes = await SELF.fetch(
      `https://example.com/api/rooms/${created.roomId}/regenerate-pin`,
      {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          Authorization: `Bearer ${created.hostSessionToken}`,
        },
      }
    );
    expect(regenRes.status).toBe(200);
    const regenBody = (await regenRes.json()) as any;
    expect(regenBody.pin).toMatch(/^\d{4}$/);

    // Join with regenerated PIN works
    const joinRes = await SELF.fetch("https://example.com/api/rooms/join", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.42",
      },
      body: JSON.stringify({ pin: regenBody.pin }),
    });
    expect(joinRes.status).toBe(202);

    vi.useRealTimers();
  });

  it("enforces host approval, rejection, and third-device rejection", async () => {
    const { body: created } = await createRoom("198.51.100.50");

    // Guest 1 joins via QR token
    const join1Res = await SELF.fetch("https://example.com/api/rooms/join", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.51",
      },
      body: JSON.stringify({ qrToken: created.qrToken }),
    });
    expect(join1Res.status).toBe(202);
    const guest1 = (await join1Res.json()) as any;

    // Third device is rejected while Guest 1 is pending
    const join2Res = await SELF.fetch("https://example.com/api/rooms/join", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.52",
      },
      body: JSON.stringify({ pin: created.pin }),
    });
    expect(join2Res.status).toBe(409);
    const join2Body = (await join2Res.json()) as any;
    expect(join2Body.error.code).toBe("ROOM_FULL");

    // Host declines Guest 1
    const declineRes = await SELF.fetch(
      `https://example.com/api/rooms/${created.roomId}/decline`,
      {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
          Authorization: `Bearer ${created.hostSessionToken}`,
        },
        body: JSON.stringify({ peerId: guest1.peerId }),
      }
    );
    expect(declineRes.status).toBe(200);

    // Now another guest can join and be approved
    const join3Res = await SELF.fetch("https://example.com/api/rooms/join", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.53",
      },
      body: JSON.stringify({ pin: created.pin }),
    });
    expect(join3Res.status).toBe(202);
    const guest2 = (await join3Res.json()) as any;

    const approveRes = await SELF.fetch(
      `https://example.com/api/rooms/${created.roomId}/approve`,
      {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
          Authorization: `Bearer ${created.hostSessionToken}`,
        },
        body: JSON.stringify({ peerId: guest2.peerId }),
      }
    );
    expect(approveRes.status).toBe(200);
    const approveBody = (await approveRes.json()) as any;
    expect(approveBody.status).toBe("approved");
  });

  it("enforces rate limiting on repeated invalid PIN attempts", async () => {
    const attackerIp = "203.0.113.99";
    for (let i = 0; i < 10; i++) {
      const res = await SELF.fetch("https://example.com/api/rooms/join", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
          "CF-Connecting-IP": attackerIp,
        },
        body: JSON.stringify({ pin: "0000" }),
      });
      expect(res.status).toBe(404);
    }

    const blockedRes = await SELF.fetch("https://example.com/api/rooms/join", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
        "CF-Connecting-IP": attackerIp,
      },
      body: JSON.stringify({ pin: "0000" }),
    });
    expect(blockedRes.status).toBe(429);
    const blockedBody = (await blockedRes.json()) as any;
    expect(blockedBody.error.code).toBe("RATE_LIMITED");
  });

  it("terminates room and cleans up registry", async () => {
    const { body: created } = await createRoom("198.51.100.60");

    const delRes = await SELF.fetch(
      `https://example.com/api/rooms/${created.roomId}`,
      {
        method: "DELETE",
        headers: {
          Origin: ORIGIN,
          Authorization: `Bearer ${created.hostSessionToken}`,
        },
      }
    );
    expect(delRes.status).toBe(200);

    // Joining terminated room fails
    const joinRes = await SELF.fetch("https://example.com/api/rooms/join", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.61",
      },
      body: JSON.stringify({ pin: created.pin }),
    });
    expect(joinRes.status).toBe(404);
  });
});
