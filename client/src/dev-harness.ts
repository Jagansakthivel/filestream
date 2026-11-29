import { FileStreamEngine } from "./core/FileStreamEngine.js";
import { hasDirectoryPickerSupport } from "./core/media/MediaIndexer.js";
import { isImageMime } from "./core/media/MediaMetadata.js";

const $ = <T extends HTMLElement>(id: string): T =>
  document.getElementById(id) as T;

const logEl = $<HTMLPreElement>("eventLog");
function log(msg: string): void {
  const ts = new Date().toLocaleTimeString();
  logEl.textContent += `[${ts}] ${msg}\n`;
  logEl.scrollTop = logEl.scrollHeight;
}

const engine = new FileStreamEngine({
  serverUrl: $<HTMLInputElement>("serverUrl").value,
});
(window as unknown as { __FILESTREAM_ENGINE__: FileStreamEngine }).__FILESTREAM_ENGINE__ = engine;

engine.playback.bindVideoElement($<HTMLVideoElement>("videoPlayer"));

engine.session.on("snapshot", (snap) => {
  $("dSignaling").textContent = snap.signalingState;
  $("dIce").textContent = snap.iceState;
  $("dRtc").textContent = snap.rtcState;
  $("dCtrl").textContent = snap.controlChannelState;
  $("dMedia").textContent = snap.mediaChannelState;
  $<HTMLButtonElement>("btnRefreshRemote").disabled =
    snap.controlChannelState !== "open";
  $<HTMLButtonElement>("btnDisconnect").disabled =
    snap.signalingState === "disconnected" && snap.rtcState === "new";
});

engine.session.on("pendingGuest", ({ peerId, joinMethod }) => {
  $<HTMLButtonElement>("btnApprove").disabled = false;
  log(`Guest ${peerId} requesting access (${joinMethod ?? "unknown"})`);
});

engine.session.on("approved", () => log("Host approved access!"));
engine.session.on("error", (err) => log(`ERROR: ${err.message}`));

engine.localRegistry.on("changed", () => renderLocalList());
engine.remoteLibrary.on("updated", () => renderRemoteList());
engine.remoteLibrary.on("invalidated", () => renderRemoteList());

function renderLocalList(): void {
  const list = $("localList");
  list.innerHTML = "";
  for (const item of engine.localRegistry.listAll()) {
    const row = document.createElement("div");
    row.className = "media-item";
    row.dataset.mediaId = item.id;
    row.innerHTML = `<span>${item.filename} (${item.mimeType}, ${item.size} B)</span>`;
    const actions = document.createElement("div");
    actions.className = "row";
    actions.style.marginTop = "0";

    const btnCast = document.createElement("button");
    btnCast.textContent = "Cast";
    btnCast.onclick = () => {
      void engine.casting.castMedia(item.id).catch((err) => {
        log(`Cast failed: ${err instanceof Error ? err.message : String(err)}`);
      });
    };

    const btn = document.createElement("button");
    btn.className = "danger";
    btn.textContent = "Unshare";
    btn.onclick = () => engine.unshareMedia([item.id]);
    actions.append(btnCast, btn);
    row.appendChild(actions);
    list.appendChild(row);
  }
}

function renderRemoteList(): void {
  const list = $("remoteList");
  list.innerHTML = "";
  const items = engine.remoteLibrary.query({
    search: $<HTMLInputElement>("searchInput").value,
    filter: $<HTMLSelectElement>("filterSelect").value as "all" | "image" | "video",
  });

  for (const item of items) {
    const row = document.createElement("div");
    row.className = "media-item";
    row.dataset.mediaId = item.id;

    const thumbImg = document.createElement("img");
    thumbImg.className = "thumb";
    const cached = engine.thumbnailCache.get(item.id);
    if (cached) thumbImg.src = cached.objectUrl;

    const label = document.createElement("span");
    label.textContent = `${item.filename} (${item.size} B)`;

    const actions = document.createElement("div");
    actions.className = "row";
    actions.style.marginTop = "0";

    const btnThumb = document.createElement("button");
    btnThumb.className = "secondary";
    btnThumb.textContent = "Thumb";
    btnThumb.onclick = async () => {
      try {
        const t = await engine.thumbnailScheduler.requestRemote(
          item.id,
          engine.controlChannel,
          "high"
        );
        thumbImg.src = t.objectUrl;
      } catch (err) {
        log(`Thumb failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    };

    const btnOpen = document.createElement("button");
    btnOpen.textContent = isImageMime(item.mimeType) ? "View" : "Play";
    btnOpen.onclick = async () => {
      const imgEl = $<HTMLImageElement>("imageViewer");
      const vidEl = $<HTMLVideoElement>("videoPlayer");
      try {
        $("playbackStatus").textContent = `Loading ${item.filename}...`;
        const preferProg = $<HTMLInputElement>("chkProgressive").checked;
        const res = await engine.playback.openMedia(
          item,
          engine.controlChannel,
          preferProg
        );
        if (res.kind === "image") {
          vidEl.style.display = "none";
          imgEl.style.display = "inline-block";
          imgEl.src = res.image.objectUrl;
          $("playbackStatus").textContent = `Image loaded (${res.image.byteLength} B, SHA-256 ${res.image.sha256.slice(0, 12)}...)`;
        } else if (res.kind === "video-progressive") {
          imgEl.style.display = "none";
          vidEl.style.display = "inline-block";
          $("playbackStatus").textContent = `Progressive MSE streaming (${item.filename})`;
        } else {
          imgEl.style.display = "none";
          vidEl.style.display = "inline-block";
          $("playbackStatus").textContent = `Blob fallback ready (${res.snapshot.status})`;
        }
      } catch (err) {
        $("playbackStatus").textContent = `Error: ${err instanceof Error ? err.message : String(err)}`;
      }
    };

    const btnCastRemote = document.createElement("button");
    btnCastRemote.className = "secondary";
    btnCastRemote.textContent = "Cast";
    btnCastRemote.onclick = () => {
      void engine.casting.castMedia(item.id).catch((err) => {
        log(`Cast failed: ${err instanceof Error ? err.message : String(err)}`);
      });
    };

    actions.append(btnThumb, btnOpen, btnCastRemote);
    row.append(thumbImg, label, actions);
    list.appendChild(row);
  }
}

$("btnCreate").addEventListener("click", async () => {
  const s = await engine.session.createRoom();
  $("sessionInfo").textContent = `Host | Room: ${s.roomId} | PIN: ${s.pin} | QR: ${s.qrToken}`;
  $<HTMLButtonElement>("btnReconnect").disabled = false;
  log(`Room created PIN=${s.pin}`);
});

$("btnJoinPin").addEventListener("click", async () => {
  const pin = $<HTMLInputElement>("pinInput").value.trim();
  const s = await engine.session.joinRoom({ pin });
  $("sessionInfo").textContent = `Guest | Room: ${s.roomId} | Peer: ${s.peerId}`;
  $<HTMLButtonElement>("btnReconnect").disabled = false;
  log(`Joined room via PIN`);
});

$("btnJoinQr").addEventListener("click", async () => {
  const qrToken = $<HTMLInputElement>("qrInput").value.trim();
  const s = await engine.session.joinRoom({ qrToken });
  $("sessionInfo").textContent = `Guest | Room: ${s.roomId} | Peer: ${s.peerId}`;
  $<HTMLButtonElement>("btnReconnect").disabled = false;
  log(`Joined room via QR`);
});

$("btnApprove").addEventListener("click", async () => {
  await engine.session.approveGuest();
  $<HTMLButtonElement>("btnApprove").disabled = true;
  log("Approved guest");
});

$("btnReconnect").addEventListener("click", async () => {
  await engine.session.reconnectSignaling();
  log("Reconnected signaling WS");
});

$("btnDisconnect").addEventListener("click", async () => {
  await engine.destroy();
  log("Disconnected and cleaned up");
});

$<HTMLInputElement>("fileInput").addEventListener("change", async (ev) => {
  const files = (ev.target as HTMLInputElement).files;
  if (!files) return;
  const res = await engine.addLocalFiles(Array.from(files));
  log(`Indexed ${res.added.length} files in ${res.durationMs.toFixed(1)}ms`);
});

$("btnPickFolder").addEventListener("click", async () => {
  if (hasDirectoryPickerSupport()) {
    try {
      const dir = await (
        window as unknown as {
          showDirectoryPicker: () => Promise<FileSystemDirectoryHandle>;
        }
      ).showDirectoryPicker();
      const res = await engine.addLocalDirectory(dir);
      log(`Indexed folder: ${res.added.length} files in ${res.durationMs.toFixed(1)}ms`);
      return;
    } catch {
      // User cancelled or fallback
    }
  }
  $<HTMLInputElement>("folderInput").click();
});

$<HTMLInputElement>("folderInput").addEventListener("change", async (ev) => {
  const files = (ev.target as HTMLInputElement).files;
  if (!files) return;
  const res = await engine.addLocalFiles(Array.from(files));
  log(`Indexed folder fallback: ${res.added.length} files`);
});

$("btnClearLocal").addEventListener("click", () => {
  engine.localRegistry.clear(engine.controlChannel);
  log("Cleared all local shared media");
});

$("btnRefreshRemote").addEventListener("click", async () => {
  const items = await engine.remoteLibrary.refresh(
    engine.controlChannel,
    engine.config.manifestPageSize
  );
  log(`Refreshed remote library (${items.length} items)`);
});

$("searchInput").addEventListener("input", () => renderRemoteList());
$("filterSelect").addEventListener("change", () => renderRemoteList());

$("btnCancelActive").addEventListener("click", () => {
  engine.rangeManager.cancelAll();
  log("Cancelled active transfers");
});

$("btnCancelPlayback").addEventListener("click", () => {
  engine.playback.progressivePlayback.cancel();
  engine.playback.videoPlayback.cancelPending();
  $("playbackStatus").textContent = "Playback cancelled";
  log("Cancelled active playback");
});

$<HTMLInputElement>("chkCastAutoAccept").addEventListener("change", (ev) => {
  engine.casting.setAutoAcceptForSession((ev.target as HTMLInputElement).checked);
});
$("btnCastAccept").addEventListener("click", () => {
  void engine.casting.acceptIncomingCast().catch((err) => {
    log(`Accept cast error: ${err instanceof Error ? err.message : String(err)}`);
  });
});
$("btnCastDecline").addEventListener("click", () => {
  engine.casting.declineIncomingCast();
});
$("btnCastPlay").addEventListener("click", () => engine.casting.remotePlay());
$("btnCastPause").addEventListener("click", () => engine.casting.remotePause());
$("btnCastSeekForward").addEventListener("click", () => {
  const cur = engine.casting.getSnapshot().remotePlayback?.positionSec ?? 0;
  engine.casting.remoteSeek(cur + 15);
});
$("castRateSelect").addEventListener("change", (ev) => {
  const rate = Number((ev.target as HTMLSelectElement).value);
  engine.casting.remoteSetPlaybackRate(rate);
});
$("btnCastMute").addEventListener("click", () => {
  const muted = engine.casting.getSnapshot().remotePlayback?.muted ?? false;
  engine.casting.remoteSetMuted(!muted);
});
$("btnCastPrevPhoto").addEventListener("click", () => {
  void engine.casting.prevPhoto();
});
$("btnCastNextPhoto").addEventListener("click", () => {
  void engine.casting.nextPhoto();
});
$("btnCastCancel").addEventListener("click", () => engine.casting.cancelHandoff());
$("btnCastStop").addEventListener("click", () => engine.casting.stopCasting());

engine.casting.on("photoLoaded", (img) => {
  const imgEl = $<HTMLImageElement>("imageViewer");
  const vidEl = $<HTMLVideoElement>("videoPlayer");
  vidEl.style.display = "none";
  imgEl.style.display = "inline-block";
  imgEl.src = img.objectUrl;
  $("playbackStatus").textContent = `Cast photo loaded (${img.byteLength} B)`;
});

engine.casting.on("stateChange", (cs) => {
  const banner = $("incomingCastBanner");
  if (cs.pendingIncoming) {
    banner.style.display = "block";
    $("incomingCastText").textContent = `Incoming cast: ${cs.pendingIncoming.filename} (${cs.pendingIncoming.mediaKind}, start ${cs.pendingIncoming.startPositionSec.toFixed(1)}s, route ${cs.pendingIncoming.ownershipRoute})`;
  } else {
    banner.style.display = "none";
  }

  if (cs.role === "receiver" && cs.media && !isImageMime(cs.media.mimeType)) {
    $("imageViewer").style.display = "none";
    $("videoPlayer").style.display = "inline-block";
  }

  const isCtrlActive =
    cs.role === "controller" &&
    (cs.state === "active" ||
      cs.state === "paused" ||
      cs.state === "buffering" ||
      cs.state === "ready");
  const isImageCtrl = isCtrlActive && cs.media && isImageMime(cs.media.mimeType);
  $<HTMLButtonElement>("btnCastPlay").disabled = !isCtrlActive;
  $<HTMLButtonElement>("btnCastPause").disabled = !isCtrlActive;
  $<HTMLButtonElement>("btnCastSeekForward").disabled = !isCtrlActive;
  $<HTMLSelectElement>("castRateSelect").disabled = !isCtrlActive;
  $<HTMLButtonElement>("btnCastMute").disabled = !isCtrlActive;
  $<HTMLButtonElement>("btnCastPrevPhoto").disabled = !isImageCtrl;
  $<HTMLButtonElement>("btnCastNextPhoto").disabled = !isImageCtrl;
  $<HTMLButtonElement>("btnCastCancel").disabled = !(
    cs.state === "awaiting-approval" ||
    cs.state === "preparing" ||
    cs.state === "ready" ||
    cs.state === "committing"
  );
  $<HTMLButtonElement>("btnCastStop").disabled = !(
    cs.state === "active" ||
    cs.state === "paused" ||
    cs.state === "buffering" ||
    cs.state === "ready" ||
    cs.state === "recovering"
  );
});

setInterval(async () => {
  const d = await engine.getDiagnostics();
  $("dCandidate").textContent = d.selectedCandidateType ?? "n/a";
  $("dRtt").textContent = d.rttMs !== null ? d.rttMs.toFixed(2) : "n/a";
  $("dBytes").textContent = `${d.bytesSent} / ${d.bytesReceived}`;
  $("dBuf").textContent = `${d.bufferedAmount} / ${d.peakBufferedAmount}`;
  $("dThumb").textContent = `${d.thumbnailCacheEntries} (${d.thumbnailCacheBytes} B)`;
  $("dReq").textContent = `${d.activeInboundRequests} / ${d.activeOutboundRequests}`;
  $("dErr").textContent = `${d.errorCount} / ${d.cancelCount}`;

  const sd = engine.playback.progressivePlayback.getDiagnostics();
  const snap = engine.playback.progressivePlayback.getSnapshot();
  const mode =
    sd.playbackMode !== "none"
      ? `${sd.playbackMode} / ${sd.state}`
      : `blob / ${engine.playback.videoPlayback.getSnapshot().status}`;
  $("dPlayMode").textContent = mode;
  $("dCodecs").textContent = sd.codecs.length > 0 ? sd.codecs.join(", ") : "n/a";
  $("dPlayTime").textContent = `${snap.currentTimeSec.toFixed(1)}s / ${(snap.durationSec ?? 0).toFixed(1)}s`;
  $("dSourceBytes").textContent = `${sd.sourceBytesReceived} / ${sd.sourceFileSize} B`;
  $("dStartupMs").textContent = `${sd.timeToMetadataMs?.toFixed(0) ?? "n/a"}ms / ${sd.timeToFirstPlaybackMs?.toFixed(0) ?? "n/a"}ms`;
  $("dBufferAhead").textContent = `${sd.bufferAheadSec.toFixed(1)}s`;
  $("dPendingSeg").textContent = `${sd.pendingSegmentBytes} B`;
  $("dRebuffers").textContent = `${sd.rebufferCount} / ${sd.droppedVideoFrames ?? 0}`;
  $("dBufRanges").textContent = JSON.stringify(
    sd.bufferedRanges.map((r) => [Number(r.start.toFixed(1)), Number(r.end.toFixed(1))])
  );

  const seekD = engine.playback.progressivePlayback.getSeekDiagnostics();
  $("dSeekInfo").textContent =
    seekD.requestedSeekTimeSec !== null
      ? `${seekD.requestedSeekTimeSec.toFixed(1)}s / ${seekD.chosenRapTimeSec?.toFixed(1) ?? "?"}s / ${seekD.actualResumedTimeSec?.toFixed(1) ?? "?"}s`
      : "n/a";
  $("dByteAcct").textContent = `${seekD.uniqueSourceBytes} / ${seekD.duplicateSourceBytes}`;
  $("dSeekPerf").textContent = `${seekD.seekLatencyMs?.toFixed(0) ?? "n/a"}ms / ${seekD.cancelledRequests}`;

  const bar = $("bufferedBar");
  bar.innerHTML = "";
  const dur = snap.durationSec ?? 0;
  if (dur > 0) {
    for (const r of sd.bufferedRanges) {
      const seg = document.createElement("div");
      seg.style.position = "absolute";
      seg.style.top = "0";
      seg.style.bottom = "0";
      seg.style.left = `${(r.start / dur) * 100}%`;
      seg.style.width = `${Math.max(1, ((r.end - r.start) / dur) * 100)}%`;
      seg.style.background = "#22c55e";
      bar.appendChild(seg);
    }
  }
  const cd = engine.casting.getDiagnostics();
  const cs = engine.casting.getSnapshot();
  $("dCastState").textContent = `${cs.state} / ${cs.role}`;
  $("dCastRoute").textContent = cs.ownershipRoute ?? "n/a";
  $("dCastRemoteState").textContent = cs.remotePlayback
    ? `${cs.remotePlayback.state}${cs.remotePlayback.autoplayBlocked ? " (autoplay blocked)" : ""} @ ${cs.remotePlayback.positionSec.toFixed(1)}s`
    : "n/a";
  $("dCastPos").textContent =
    cd.requestedPositionSec !== null
      ? `${cd.requestedPositionSec.toFixed(1)}s / ${cd.actualDestinationPositionSec?.toFixed(1) ?? "?"}s`
      : "n/a";
  $("dCastLatency").textContent = `${cd.destinationPreparationMs?.toFixed(0) ?? "n/a"}ms / ${cd.handoffCompletionLatencyMs?.toFixed(0) ?? "n/a"}ms`;
  $("dCastBytes").textContent = `${cd.bytesTransferredDuringPrep} B / ${cd.failedCommands}`;
}, 500);
