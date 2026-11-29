// Development-only WebRTC Diagnostics & FSM1 Binary Protocol Validation Harness.
// Not for production use.

const CHUNK_SIZE = 16 * 1024; // 16 KiB conservative default
const BUFFER_LOW_THRESHOLD = 64 * 1024;
const BUFFER_HIGH_WATER = 256 * 1024;
const BINARY_MAGIC = 0x46534d31; // "FSM1"

// Local Wi-Fi optimized: host candidates + optional STUN, no TURN by default
const RTC_CONFIG = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
};

const $ = (id) => document.getElementById(id);

function log(elId, msg) {
  const el = $(elId);
  const ts = new Date().toLocaleTimeString();
  el.textContent += `[${ts}] ${msg}\n`;
  el.scrollTop = el.scrollHeight;
}

function baseUrl() {
  return $("serverUrl").value.replace(/\/+$/, "");
}

function wsUrl(roomId) {
  return baseUrl().replace(/^http/, "ws") + `/ws?roomId=${encodeURIComponent(roomId)}`;
}

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

function generateDeterministicBytes(length) {
  const buf = new Uint8Array(length);
  let seed = 0x12345678;
  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    buf[i] = (seed >>> 24) & 0xff;
  }
  return buf;
}

function encodeFrame(streamId, chunkSeq, byteOffset, isLastChunk, payload) {
  const frame = new Uint8Array(24 + payload.byteLength);
  const view = new DataView(frame.buffer);
  view.setUint32(0, BINARY_MAGIC, false);
  view.setUint32(4, streamId >>> 0, false);
  view.setUint32(8, chunkSeq >>> 0, false);
  view.setBigUint64(12, BigInt(byteOffset), false);
  view.setUint16(20, payload.byteLength, false);
  view.setUint8(22, isLastChunk ? 1 : 0);
  view.setUint8(23, 0);
  frame.set(payload, 24);
  return frame;
}

function decodeFrame(arrayBuffer) {
  const frame = new Uint8Array(arrayBuffer);
  if (frame.byteLength < 24) throw new Error("Frame shorter than 24 bytes");
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const magic = view.getUint32(0, false);
  if (magic !== BINARY_MAGIC) throw new Error("Invalid FSM1 magic");
  const streamId = view.getUint32(4, false);
  const chunkSeq = view.getUint32(8, false);
  const byteOffset = Number(view.getBigUint64(12, false));
  const payloadLength = view.getUint16(20, false);
  const isLastChunk = (view.getUint8(22) & 1) === 1;
  if (frame.byteLength !== 24 + payloadLength) {
    throw new Error("Payload length mismatch");
  }
  return {
    streamId,
    chunkSeq,
    byteOffset,
    payloadLength,
    isLastChunk,
    payload: frame.subarray(24),
  };
}

async function pollRtcStats(pc, prefix) {
  if (!pc || pc.connectionState === "closed") return;
  try {
    const stats = await pc.getStats();
    let selectedPair = null;
    const localCandidates = new Map();

    stats.forEach((report) => {
      if (report.type === "local-candidate") {
        localCandidates.set(report.id, report);
      } else if (report.type === "candidate-pair" && report.selected) {
        selectedPair = report;
      } else if (
        report.type === "transport" &&
        report.selectedCandidatePairId
      ) {
        const pair = stats.get(report.selectedCandidatePairId);
        if (pair) selectedPair = pair;
      }
    });

    if (selectedPair) {
      const local = localCandidates.get(selectedPair.localCandidateId);
      if (local?.candidateType) {
        $(`${prefix}CandidateType`).textContent = local.candidateType;
      }
      if (typeof selectedPair.currentRoundTripTime === "number") {
        $(`${prefix}Rtt`).textContent = (
          selectedPair.currentRoundTripTime * 1000
        ).toFixed(2);
      }
    }
  } catch {
    // Ignore stats errors when closing
  }
}

const host = {
  room: null,
  ws: null,
  pc: null,
  controlDc: null,
  mediaDc: null,
  pendingPeerId: null,
  streamId: 1,
  cancelRequested: false,
  expectedSha256: null,
  statsTimer: null,
};

const guest = {
  session: null,
  ws: null,
  pc: null,
  controlDc: null,
  mediaDc: null,
  statsTimer: null,
  activeTransfer: null,
};

function setHostError(msg) {
  $("hostError").textContent = msg;
  log("hostLog", `ERROR: ${msg}`);
}

function setGuestError(msg) {
  $("guestError").textContent = msg;
  log("guestLog", `ERROR: ${msg}`);
}

// --- HOST FLOW ---

$("btnCreateRoom").addEventListener("click", async () => {
  const res = await fetch(`${baseUrl()}/api/rooms`, { method: "POST" });
  const data = await res.json();
  if (!res.ok) {
    setHostError(data.error?.message || "Create failed");
    return;
  }
  host.room = data;
  $("hostInfo").textContent = `Room: ${data.roomId} | PIN: ${data.pin} | QR: ${data.qrToken}`;
  $("joinPin").value = data.pin;
  $("joinQrToken").value = data.qrToken;
  $("btnHostConnect").disabled = false;
  log("hostLog", `Room created. PIN=${data.pin}`);
});

function connectHostWs(ticket) {
  const ws = new WebSocket(wsUrl(host.room.roomId));
  host.ws = ws;
  $("hostWsState").textContent = "connecting";

  ws.addEventListener("open", () => {
    $("hostWsState").textContent = "connected";
    ws.send(JSON.stringify({ type: "auth:hello", ticket }));
    log("hostLog", "WS open, sent auth:hello");
  });

  ws.addEventListener("close", (ev) => {
    $("hostWsState").textContent = `closed(${ev.code})`;
    log("hostLog", `WS closed (${ev.code})`);
  });

  ws.addEventListener("error", () => setHostError("WebSocket error"));

  ws.addEventListener("message", async (ev) => {
    const msg = JSON.parse(ev.data);
    log("hostLog", `WS <- ${msg.type}`);

    if (msg.type === "error") {
      setHostError(`${msg.code}: ${msg.message}`);
      return;
    }

    if (msg.type === "room:joined" && msg.role === "host") {
      $("btnHostReconnect").disabled = false;
    }

    if (
      msg.type === "room:joined" &&
      msg.role === "guest" &&
      msg.status === "pending"
    ) {
      host.pendingPeerId = msg.peerId;
      $("btnApproveGuest").disabled = false;
      log("hostLog", `Guest ${msg.peerId} pending approval (${msg.joinMethod})`);
    }

    if (msg.type === "peer:connected" && !host.pc) {
      await startHostWebRTC();
    }

    if (msg.type === "webrtc:answer" && host.pc) {
      await host.pc.setRemoteDescription({ type: "answer", sdp: msg.sdp });
      log("hostLog", "Applied remote SDP answer");
    }

    if (msg.type === "webrtc:ice-candidate" && host.pc) {
      await host.pc.addIceCandidate(msg.candidate);
    }
  });
}

$("btnHostConnect").addEventListener("click", () => {
  connectHostWs(host.room.wsTicket);
});

$("btnHostReconnect").addEventListener("click", async () => {
  const res = await fetch(`${baseUrl()}/api/rooms/${host.room.roomId}/ws-ticket`, {
    method: "POST",
    headers: { Authorization: `Bearer ${host.room.hostSessionToken}` },
  });
  const data = await res.json();
  if (!res.ok) {
    setHostError(data.error?.message || "Failed to get ws-ticket");
    return;
  }
  connectHostWs(data.wsTicket);
});

$("btnApproveGuest").addEventListener("click", async () => {
  const res = await fetch(`${baseUrl()}/api/rooms/${host.room.roomId}/approve`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${host.room.hostSessionToken}`,
    },
    body: JSON.stringify({ peerId: host.pendingPeerId }),
  });
  const data = await res.json();
  log("hostLog", `Approve response: ${JSON.stringify(data)}`);
  $("btnApproveGuest").disabled = true;
});

async function startHostWebRTC() {
  const pc = new RTCPeerConnection(RTC_CONFIG);
  host.pc = pc;

  pc.addEventListener("icecandidate", (ev) => {
    if (ev.candidate && host.ws?.readyState === WebSocket.OPEN) {
      host.ws.send(
        JSON.stringify({
          type: "webrtc:ice-candidate",
          candidate: ev.candidate.toJSON(),
        })
      );
    }
  });

  pc.addEventListener("iceconnectionstatechange", () => {
    $("hostIceState").textContent = pc.iceConnectionState;
  });

  pc.addEventListener("connectionstatechange", () => {
    $("hostRtcState").textContent = pc.connectionState;
    log("hostLog", `RTC connectionState=${pc.connectionState}`);
    if (pc.connectionState === "connected") {
      pollRtcStats(pc, "host");
    }
  });

  host.statsTimer = setInterval(() => pollRtcStats(pc, "host"), 1000);

  const controlDc = pc.createDataChannel("filestream-control", { ordered: true });
  const mediaDc = pc.createDataChannel("filestream-media", { ordered: true });
  mediaDc.binaryType = "arraybuffer";
  mediaDc.bufferedAmountLowThreshold = BUFFER_LOW_THRESHOLD;

  host.controlDc = controlDc;
  host.mediaDc = mediaDc;

  controlDc.addEventListener("open", () => {
    $("hostCtrlDcState").textContent = "open";
    log("hostLog", "Control DataChannel OPEN");
  });
  controlDc.addEventListener("close", () => {
    $("hostCtrlDcState").textContent = "closed";
  });

  mediaDc.addEventListener("open", () => {
    $("hostMediaDcState").textContent = "open";
    $("btnSendDeterministic").disabled = false;
    log("hostLog", "Media DataChannel OPEN");
  });
  mediaDc.addEventListener("close", () => {
    $("hostMediaDcState").textContent = "closed";
  });

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  host.ws.send(JSON.stringify({ type: "webrtc:offer", sdp: offer.sdp }));
  log("hostLog", "Sent webrtc:offer");
}

$("btnCancelTransfer").addEventListener("click", () => {
  host.cancelRequested = true;
  if (host.controlDc?.readyState === "open") {
    host.controlDc.send(
      JSON.stringify({
        v: 1,
        type: "media:cancel",
        streamId: host.streamId,
        reason: "User cancelled",
      })
    );
  }
  log("hostLog", `Requested cancel for streamId=${host.streamId}`);
});

$("btnSendDeterministic").addEventListener("click", async () => {
  const totalBytes = Number($("payloadSizeSelect").value);
  const streamId = ++host.streamId;
  host.cancelRequested = false;
  $("btnCancelTransfer").disabled = false;
  $("btnSendDeterministic").disabled = true;

  const bytes = generateDeterministicBytes(totalBytes);
  const hash = await sha256Hex(bytes);
  host.expectedSha256 = hash;
  $("hostSha256").textContent = hash.slice(0, 16) + "...";

  const dc = host.mediaDc;
  const maxMsg = host.pc?.sctp?.maxMessageSize || 65536;
  const chunkSize = Math.min(CHUNK_SIZE, Math.max(1024, maxMsg - 24));

  host.controlDc.send(
    JSON.stringify({
      v: 1,
      type: "media:range-response",
      streamId,
      mediaId: `det_${totalBytes}`,
      offset: 0,
      totalLength: totalBytes,
      chunkSize,
      expectedSha256: hash,
    })
  );

  const t0 = performance.now();
  let seq = 0;
  let sentPayloadBytes = 0;

  for (let offset = 0; offset < totalBytes; offset += chunkSize) {
    if (host.cancelRequested) {
      log("hostLog", `Transfer ${streamId} cancelled at ${offset} bytes`);
      $("btnCancelTransfer").disabled = true;
      $("btnSendDeterministic").disabled = false;
      return;
    }

    while (dc.bufferedAmount > BUFFER_HIGH_WATER) {
      $("hostBuffered").textContent = String(dc.bufferedAmount);
      await new Promise((r) => {
        dc.addEventListener("bufferedamountlow", r, { once: true });
      });
    }

    const end = Math.min(offset + chunkSize, totalBytes);
    const slice = bytes.subarray(offset, end);
    const isLast = end === totalBytes;
    const frame = encodeFrame(streamId, seq++, offset, isLast, slice);
    dc.send(frame);
    sentPayloadBytes += slice.byteLength;

    if (seq % 64 === 0 || isLast) {
      $("hostBytesSent").textContent = String(sentPayloadBytes);
      $("hostBuffered").textContent = String(dc.bufferedAmount);
    }
  }

  const elapsedMs = Math.max(1, performance.now() - t0);
  const mbps = (sentPayloadBytes / (1024 * 1024)) / (elapsedMs / 1000);
  $("hostThroughput").textContent = `${mbps.toFixed(2)} MiB/s`;

  host.controlDc.send(
    JSON.stringify({
      v: 1,
      type: "media:complete",
      streamId,
      bytesTransferred: sentPayloadBytes,
    })
  );

  log(
    "hostLog",
    `Sent ${sentPayloadBytes} bytes (${seq} chunks) in ${elapsedMs.toFixed(1)}ms (${mbps.toFixed(2)} MiB/s)`
  );
  $("btnCancelTransfer").disabled = true;
  $("btnSendDeterministic").disabled = false;
});

// --- GUEST FLOW ---

async function joinRoomWithPayload(payload) {
  const res = await fetch(`${baseUrl()}/api/rooms/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    setGuestError(data.error?.message || "Join failed");
    return;
  }
  guest.session = data;
  $("guestInfo").textContent = `Room: ${data.roomId} | Peer: ${data.peerId} | Status: ${data.status}`;
  $("btnGuestConnect").disabled = false;
  log("guestLog", `Joined room (status=${data.status})`);
}

$("btnJoinRoom").addEventListener("click", () => {
  joinRoomWithPayload({ pin: $("joinPin").value.trim() });
});

$("btnJoinQr").addEventListener("click", () => {
  joinRoomWithPayload({ qrToken: $("joinQrToken").value.trim() });
});

function connectGuestWs(ticket) {
  const ws = new WebSocket(wsUrl(guest.session.roomId));
  guest.ws = ws;
  $("guestWsState").textContent = "connecting";

  ws.addEventListener("open", () => {
    $("guestWsState").textContent = "connected";
    ws.send(JSON.stringify({ type: "auth:hello", ticket }));
    log("guestLog", "WS open, sent auth:hello");
  });

  ws.addEventListener("close", (ev) => {
    $("guestWsState").textContent = `closed(${ev.code})`;
    log("guestLog", `WS closed (${ev.code})`);
  });

  ws.addEventListener("error", () => setGuestError("WebSocket error"));

  ws.addEventListener("message", async (ev) => {
    const msg = JSON.parse(ev.data);
    log("guestLog", `WS <- ${msg.type}`);

    if (msg.type === "error") {
      setGuestError(`${msg.code}: ${msg.message}`);
      return;
    }

    if (msg.type === "room:joined") {
      $("btnGuestReconnect").disabled = false;
    }

    if (msg.type === "room:approved") {
      $("guestInfo").textContent = `Room: ${guest.session.roomId} | Peer: ${guest.session.peerId} | Status: approved`;
    }

    if (msg.type === "webrtc:offer") {
      await startGuestWebRTC(msg.sdp);
    }

    if (msg.type === "webrtc:ice-candidate" && guest.pc) {
      await guest.pc.addIceCandidate(msg.candidate);
    }
  });
}

$("btnGuestConnect").addEventListener("click", () => {
  connectGuestWs(guest.session.wsTicket);
});

$("btnGuestReconnect").addEventListener("click", async () => {
  const res = await fetch(`${baseUrl()}/api/rooms/${guest.session.roomId}/ws-ticket`, {
    method: "POST",
    headers: { Authorization: `Bearer ${guest.session.peerSessionToken}` },
  });
  const data = await res.json();
  if (!res.ok) {
    setGuestError(data.error?.message || "Failed to get ws-ticket");
    return;
  }
  connectGuestWs(data.wsTicket);
});

async function startGuestWebRTC(offerSdp) {
  if (guest.pc) {
    guest.pc.close();
  }
  const pc = new RTCPeerConnection(RTC_CONFIG);
  guest.pc = pc;

  pc.addEventListener("icecandidate", (ev) => {
    if (ev.candidate && guest.ws?.readyState === WebSocket.OPEN) {
      guest.ws.send(
        JSON.stringify({
          type: "webrtc:ice-candidate",
          candidate: ev.candidate.toJSON(),
        })
      );
    }
  });

  pc.addEventListener("iceconnectionstatechange", () => {
    $("guestIceState").textContent = pc.iceConnectionState;
  });

  pc.addEventListener("connectionstatechange", () => {
    $("guestRtcState").textContent = pc.connectionState;
    log("guestLog", `RTC connectionState=${pc.connectionState}`);
    if (pc.connectionState === "connected") {
      pollRtcStats(pc, "guest");
    }
  });

  guest.statsTimer = setInterval(() => pollRtcStats(pc, "guest"), 1000);

  pc.addEventListener("datachannel", (ev) => {
    const dc = ev.channel;
    log("guestLog", `DataChannel received: ${dc.label}`);

    if (dc.label === "filestream-control") {
      guest.controlDc = dc;
      dc.addEventListener("open", () => {
        $("guestCtrlDcState").textContent = "open";
      });
      dc.addEventListener("close", () => {
        $("guestCtrlDcState").textContent = "closed";
      });
      dc.addEventListener("message", (m) => {
        const msg = JSON.parse(m.data);
        if (msg.type === "media:range-response") {
          guest.activeTransfer = {
            streamId: msg.streamId,
            totalLength: msg.totalLength,
            expectedSha256: msg.expectedSha256 || null,
            buffer: new Uint8Array(msg.totalLength),
            expectedSeq: 0,
            expectedOffset: 0,
            receivedBytes: 0,
            startTime: performance.now(),
            cancelled: false,
          };
          $("guestIntegrity").textContent = "receiving";
          $("guestBytesRecv").textContent = "0";
          $("guestSha256").textContent = "pending";
        } else if (msg.type === "media:cancel") {
          if (guest.activeTransfer && guest.activeTransfer.streamId === msg.streamId) {
            guest.activeTransfer.cancelled = true;
            guest.activeTransfer.buffer = null; // Free memory immediately
            $("guestIntegrity").textContent = "cancelled";
            log("guestLog", `Transfer ${msg.streamId} cancelled`);
          }
        }
      });
    }

    if (dc.label === "filestream-media") {
      guest.mediaDc = dc;
      dc.binaryType = "arraybuffer";
      dc.addEventListener("open", () => {
        $("guestMediaDcState").textContent = "open";
      });
      dc.addEventListener("close", () => {
        $("guestMediaDcState").textContent = "closed";
      });
      dc.addEventListener("message", async (m) => {
        const t = guest.activeTransfer;
        if (!t || t.cancelled) return;

        const frame = decodeFrame(m.data);
        if (frame.streamId !== t.streamId) return;
        if (frame.chunkSeq !== t.expectedSeq || frame.byteOffset !== t.expectedOffset) {
          setGuestError(
            `Sequence/offset mismatch: got seq=${frame.chunkSeq} off=${frame.byteOffset}, expected seq=${t.expectedSeq} off=${t.expectedOffset}`
          );
          t.cancelled = true;
          t.buffer = null;
          return;
        }

        t.buffer.set(frame.payload, frame.byteOffset);
        t.expectedSeq += 1;
        t.expectedOffset += frame.payloadLength;
        t.receivedBytes += frame.payloadLength;

        if (t.expectedSeq % 64 === 0 || frame.isLastChunk) {
          $("guestBytesRecv").textContent = String(t.receivedBytes);
        }

        if (frame.isLastChunk) {
          const elapsedMs = Math.max(1, performance.now() - t.startTime);
          const mbps = (t.receivedBytes / (1024 * 1024)) / (elapsedMs / 1000);
          $("guestDuration").textContent = elapsedMs.toFixed(1);
          $("guestThroughput").textContent = `${mbps.toFixed(2)} MiB/s`;

          const actualHash = await sha256Hex(t.buffer);
          $("guestSha256").textContent = actualHash.slice(0, 16) + "...";
          const ok = t.expectedSha256 ? actualHash === t.expectedSha256 : true;
          $("guestIntegrity").textContent = ok ? "MATCH" : "MISMATCH";
          log(
            "guestLog",
            `Stream complete! bytes=${t.receivedBytes} elapsed=${elapsedMs.toFixed(1)}ms rate=${mbps.toFixed(2)} MiB/s integrity=${ok ? "MATCH" : "MISMATCH"}`
          );
          // Release buffer after verification
          t.buffer = null;
        }
      });
    }
  });

  await pc.setRemoteDescription({ type: "offer", sdp: offerSdp });
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  guest.ws.send(JSON.stringify({ type: "webrtc:answer", sdp: answer.sdp }));
  log("guestLog", "Sent webrtc:answer");
}

// Expose state for automated Playwright verification
window.__FILESTREAM_HARNESS__ = { host, guest };
