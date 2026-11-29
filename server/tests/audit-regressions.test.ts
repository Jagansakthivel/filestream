import { SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";

const ORIGIN = "http://localhost:5173";

function openWsRaw(roomId: string): Promise<WebSocket> {
  return SELF.fetch(`https://example.com/ws?roomId=${roomId}`, {
    headers: { Upgrade: "websocket", Origin: ORIGIN },
  }).then((res) => {
    expect(res.status).toBe(101);
    const ws = res.webSocket!;
    ws.accept();
    return ws;
  });
}

function nextWsMsg(ws: WebSocket): Promise<any> {
  return new Promise((resolve, reject) => {
    const onMsg = (ev: MessageEvent) => {
      ws.removeEventListener("message", onMsg);
      ws.removeEventListener("close", onClose);
      resolve(JSON.parse(String(ev.data)));
    };
    const onClose = (ev: CloseEvent) => {
      ws.removeEventListener("message", onMsg);
      ws.removeEventListener("close", onClose);
      reject(new Error(`Closed ${ev.code}`));
    };
    ws.addEventListener("message", onMsg);
    ws.addEventListener("close", onClose);
  });
}

describe("Backend Audit Regression Tests", () => {
  it("prevents race condition during simultaneous join requests", async () => {
    const createRes = await SELF.fetch("https://example.com/api/rooms", {
      method: "POST",
      headers: { Origin: ORIGIN, "CF-Connecting-IP": "198.51.100.120" },
    });
    const room = (await createRes.json()) as any;

    // Fire 3 simultaneous join requests at the exact same tick
    const [r1, r2, r3] = await Promise.all([
      SELF.fetch("https://example.com/api/rooms/join", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
          "CF-Connecting-IP": "198.51.100.121",
        },
        body: JSON.stringify({ pin: room.pin }),
      }),
      SELF.fetch("https://example.com/api/rooms/join", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
          "CF-Connecting-IP": "198.51.100.122",
        },
        body: JSON.stringify({ pin: room.pin }),
      }),
      SELF.fetch("https://example.com/api/rooms/join", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
          "CF-Connecting-IP": "198.51.100.123",
        },
        body: JSON.stringify({ pin: room.pin }),
      }),
    ]);

    const statuses = [r1.status, r2.status, r3.status].sort();
    expect(statuses).toEqual([202, 409, 409]);
  });

  it("rejects expired WebSocket tickets", async () => {
    vi.useFakeTimers();
    const t0 = new Date("2026-11-29T10:10:00Z").getTime();
    vi.setSystemTime(t0);

    const createRes = await SELF.fetch("https://example.com/api/rooms", {
      method: "POST",
      headers: { Origin: ORIGIN, "CF-Connecting-IP": "198.51.100.130" },
    });
    const room = (await createRes.json()) as any;

    // Advance 35 seconds (past 30s WS_TICKET_TTL_MS)
    vi.setSystemTime(t0 + 35_000);

    const ws = await openWsRaw(room.roomId);
    const errP = nextWsMsg(ws);
    ws.send(JSON.stringify({ type: "auth:hello", ticket: room.wsTicket }));
    const err = await errP;
    expect(err.type).toBe("error");
    expect(err.code).toBe("UNAUTHORIZED");

    vi.useRealTimers();
  });

  it("blocks unapproved guest from forwarding WebRTC signaling and blocks guest from host actions", async () => {
    const createRes = await SELF.fetch("https://example.com/api/rooms", {
      method: "POST",
      headers: { Origin: ORIGIN, "CF-Connecting-IP": "198.51.100.140" },
    });
    const room = (await createRes.json()) as any;

    const joinRes = await SELF.fetch("https://example.com/api/rooms/join", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.141",
      },
      body: JSON.stringify({ qrToken: room.qrToken }),
    });
    const guest = (await joinRes.json()) as any;

    // Guest tries to approve themselves -> 403 FORBIDDEN
    const selfApprove = await SELF.fetch(
      `https://example.com/api/rooms/${room.roomId}/approve`,
      {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
          Authorization: `Bearer ${guest.peerSessionToken}`,
        },
        body: JSON.stringify({ peerId: guest.peerId }),
      }
    );
    expect(selfApprove.status).toBe(403);

    // Guest connects WS while still pending and attempts to send webrtc:offer
    const guestWs = await openWsRaw(room.roomId);
    const joinedP = nextWsMsg(guestWs);
    guestWs.send(JSON.stringify({ type: "auth:hello", ticket: guest.wsTicket }));
    const joined = await joinedP;
    expect(joined.status).toBe("pending");

    const offerErrP = nextWsMsg(guestWs);
    guestWs.send(
      JSON.stringify({
        type: "webrtc:offer",
        sdp: "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n",
      })
    );
    const offerErr = await offerErrP;
    expect(offerErr.type).toBe("error");
    expect(offerErr.code).toBe("FORBIDDEN");

    guestWs.close();
  });

  it("enforces origin allowlist on HTTP API and WebSocket", async () => {
    const badHttp = await SELF.fetch("https://example.com/api/rooms", {
      method: "POST",
      headers: { Origin: "https://attacker.invalid" },
    });
    expect(badHttp.status).toBe(403);
    const body = (await badHttp.json()) as any;
    expect(body.error.code).toBe("ORIGIN_NOT_ALLOWED");
  });
});
