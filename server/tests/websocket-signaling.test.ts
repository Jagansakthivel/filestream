import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const ORIGIN = "http://localhost:5173";

interface WsClient {
  ws: WebSocket;
  nextMessage: () => Promise<any>;
  close: () => void;
}

function wrapWs(ws: WebSocket): WsClient {
  const queue: any[] = [];
  const waiters: Array<{
    resolve: (v: any) => void;
    reject: (e: Error) => void;
  }> = [];
  let closedError: Error | null = null;

  ws.addEventListener("message", (ev: MessageEvent) => {
    const parsed = JSON.parse(String(ev.data));
    const waiter = waiters.shift();
    if (waiter) {
      waiter.resolve(parsed);
    } else {
      queue.push(parsed);
    }
  });

  ws.addEventListener("close", (ev: CloseEvent) => {
    closedError = new Error(`WebSocket closed (${ev.code}): ${ev.reason}`);
    while (waiters.length > 0) {
      waiters.shift()!.reject(closedError);
    }
  });

  return {
    ws,
    nextMessage() {
      if (queue.length > 0) {
        return Promise.resolve(queue.shift()!);
      }
      if (closedError) {
        return Promise.reject(closedError);
      }
      return new Promise((resolve, reject) => {
        waiters.push({ resolve, reject });
      });
    },
    close() {
      ws.close();
    },
  };
}

async function openWs(roomId: string, origin = ORIGIN): Promise<WsClient> {
  const res = await SELF.fetch(`https://example.com/ws?roomId=${roomId}`, {
    headers: {
      Upgrade: "websocket",
      Origin: origin,
    },
  });
  expect(res.status).toBe(101);
  const ws = res.webSocket;
  expect(ws).toBeTruthy();
  ws!.accept();
  return wrapWs(ws!);
}

async function setupApprovedPair(ipBase: string) {
  const createRes = await SELF.fetch("https://example.com/api/rooms", {
    method: "POST",
    headers: { Origin: ORIGIN, "CF-Connecting-IP": `${ipBase}.1` },
  });
  const room = (await createRes.json()) as any;

  const host = await openWs(room.roomId);
  host.ws.send(JSON.stringify({ type: "auth:hello", ticket: room.wsTicket }));
  const hostJoined = await host.nextMessage();
  expect(hostJoined.type).toBe("room:joined");
  expect(hostJoined.role).toBe("host");

  const joinRes = await SELF.fetch("https://example.com/api/rooms/join", {
    method: "POST",
    headers: {
      Origin: ORIGIN,
      "Content-Type": "application/json",
      "CF-Connecting-IP": `${ipBase}.2`,
    },
    body: JSON.stringify({ pin: room.pin }),
  });
  const guestInfo = (await joinRes.json()) as any;

  // Host receives pending join notification
  const hostNotice = await host.nextMessage();
  expect(hostNotice.type).toBe("room:joined");
  expect(hostNotice.status).toBe("pending");

  const guest = await openWs(room.roomId);
  guest.ws.send(
    JSON.stringify({ type: "auth:hello", ticket: guestInfo.wsTicket })
  );
  const guestJoined = await guest.nextMessage();
  expect(guestJoined.type).toBe("room:joined");
  expect(guestJoined.status).toBe("pending");

  // Approve guest
  const approveRes = await SELF.fetch(
    `https://example.com/api/rooms/${room.roomId}/approve`,
    {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
        Authorization: `Bearer ${room.hostSessionToken}`,
      },
      body: JSON.stringify({ peerId: guestInfo.peerId }),
    }
  );
  expect(approveRes.status).toBe(200);

  const guestApproved = await guest.nextMessage();
  expect(guestApproved.type).toBe("room:approved");
  const hostConnected = await host.nextMessage();
  expect(hostConnected.type).toBe("peer:connected");
  const guestConnected = await guest.nextMessage();
  expect(guestConnected.type).toBe("peer:connected");

  return { room, guest: guestInfo, hostWs: host, guestWs: guest };
}

describe("WebSocket Signaling & Security", () => {
  it("rejects unauthorized WebSocket access and ticket replay", async () => {
    const createRes = await SELF.fetch("https://example.com/api/rooms", {
      method: "POST",
      headers: { Origin: ORIGIN, "CF-Connecting-IP": "198.51.100.70" },
    });
    const room = (await createRes.json()) as any;

    // 1. Disallowed origin
    const badOriginRes = await SELF.fetch(
      `https://example.com/ws?roomId=${room.roomId}`,
      {
        headers: {
          Upgrade: "websocket",
          Origin: "https://evil.example.com",
        },
      }
    );
    expect(badOriginRes.status).toBe(403);

    // 2. Sending non-auth message first closes socket
    const wsBadAuth = await openWs(room.roomId);
    wsBadAuth.ws.send(JSON.stringify({ type: "connection:ping" }));
    const errMsg = await wsBadAuth.nextMessage();
    expect(errMsg.type).toBe("error");
    expect(errMsg.code).toBe("UNAUTHORIZED");

    // 3. Valid ticket works once, replay is rejected
    const ws1 = await openWs(room.roomId);
    ws1.ws.send(JSON.stringify({ type: "auth:hello", ticket: room.wsTicket }));
    const joined = await ws1.nextMessage();
    expect(joined.type).toBe("room:joined");

    const wsReplay = await openWs(room.roomId);
    wsReplay.ws.send(
      JSON.stringify({ type: "auth:hello", ticket: room.wsTicket })
    );
    const replayErr = await wsReplay.nextMessage();
    expect(replayErr.type).toBe("error");
    expect(replayErr.code).toBe("UNAUTHORIZED");
    ws1.close();
  });

  it("forwards SDP offers/answers and ICE candidates with server-verified senderId", async () => {
    const { room, hostWs, guestWs } = await setupApprovedPair("198.51.100.80");

    // Host sends SDP offer with a spoofed senderId — server must overwrite it
    hostWs.ws.send(
      JSON.stringify({
        type: "webrtc:offer",
        sdp: "v=0\r\no=- 123 2 IN IP4 127.0.0.1\r\n",
        senderId: "p_spoofed_attacker",
      })
    );
    const offer = await guestWs.nextMessage();
    expect(offer.type).toBe("webrtc:offer");
    expect(offer.senderId).toBe(room.hostPeerId);

    // Guest sends SDP answer
    guestWs.ws.send(
      JSON.stringify({
        type: "webrtc:answer",
        sdp: "v=0\r\no=- 456 2 IN IP4 127.0.0.1\r\n",
      })
    );
    const answer = await hostWs.nextMessage();
    expect(answer.type).toBe("webrtc:answer");

    // Host sends ICE candidate
    hostWs.ws.send(
      JSON.stringify({
        type: "webrtc:ice-candidate",
        candidate: {
          candidate: "candidate:1 1 UDP 2122252543 192.168.1.10 50000 typ host",
          sdpMid: "0",
          sdpMLineIndex: 0,
        },
      })
    );
    const ice = await guestWs.nextMessage();
    expect(ice.type).toBe("webrtc:ice-candidate");
    expect(ice.senderId).toBe(room.hostPeerId);

    // Ping/pong works
    hostWs.ws.send(JSON.stringify({ type: "connection:ping", ts: 12345 }));
    const pong = await hostWs.nextMessage();
    expect(pong.type).toBe("connection:pong");
    expect(pong.ts).toBe(12345);

    hostWs.close();
    guestWs.close();
  });

  it("prevents cross-room message injection and rejects malformed messages", async () => {
    const pairA = await setupApprovedPair("198.51.100.90");
    const pairB = await setupApprovedPair("198.51.100.95");

    // Send malformed JSON on pairA host
    pairA.hostWs.ws.send("{not-valid-json");
    const err = await pairA.hostWs.nextMessage();
    expect(err.type).toBe("error");
    expect(err.code).toBe("INVALID_JSON");

    // Send media protocol message over signaling (must be rejected!)
    pairA.hostWs.ws.send(
      JSON.stringify({
        v: 1,
        type: "media:manifest-request",
      })
    );
    const mediaErr = await pairA.hostWs.nextMessage();
    expect(mediaErr.type).toBe("error");
    expect(mediaErr.code).toBe("INVALID_MESSAGE");

    // PairA offer only reaches PairA guest, never PairB
    let pairBReceived = false;
    pairB.guestWs.ws.addEventListener("message", () => {
      pairBReceived = true;
    });
    pairA.hostWs.ws.send(
      JSON.stringify({
        type: "webrtc:offer",
        sdp: "v=0\r\no=- 789 2 IN IP4 127.0.0.1\r\n",
      })
    );
    await pairA.guestWs.nextMessage();
    expect(pairBReceived).toBe(false);

    pairA.hostWs.close();
    pairA.guestWs.close();
    pairB.hostWs.close();
    pairB.guestWs.close();
  });

  it("supports temporary authenticated reconnection via /ws-ticket", async () => {
    const { room, guest, hostWs, guestWs } = await setupApprovedPair(
      "198.51.100.100"
    );

    // Guest disconnects
    guestWs.ws.close(1000, "Network switch");
    const discMsg = await hostWs.nextMessage();
    expect(discMsg.type).toBe("peer:disconnected");
    expect(discMsg.peerId).toBe(guest.peerId);

    // Guest requests a fresh single-use wsTicket using peerSessionToken
    const ticketRes = await SELF.fetch(
      `https://example.com/api/rooms/${room.roomId}/ws-ticket`,
      {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          Authorization: `Bearer ${guest.peerSessionToken}`,
        },
      }
    );
    expect(ticketRes.status).toBe(200);
    const ticketBody = (await ticketRes.json()) as any;
    expect(ticketBody.wsTicket).toBeTruthy();

    // Guest reconnects
    const guestWs2 = await openWs(room.roomId);
    guestWs2.ws.send(
      JSON.stringify({ type: "auth:hello", ticket: ticketBody.wsTicket })
    );

    const rejoined = await guestWs2.nextMessage();
    expect(rejoined.type).toBe("room:joined");
    expect(rejoined.status).toBe("approved");

    const reconn = await hostWs.nextMessage();
    expect(reconn.type).toBe("peer:connected");
    expect(reconn.peerId).toBe(guest.peerId);

    hostWs.close();
    guestWs2.close();
  });
});
