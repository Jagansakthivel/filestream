import { createFile, MP4BoxBuffer, type ISOFile, type Movie } from "mp4box";
import type {
  DemuxedTrackInfo,
  WorkerInMessage,
  WorkerOutMessage,
} from "./workerProtocol.js";

const DEFAULT_PREFETCH_SIZE = 256 * 1024; // 256 KiB

let currentGeneration = 0;
let currentSeekGeneration = 0;
let fileSize = 0;
let maxMetadataBytes = 32 * 1024 * 1024;
let demandPaused = false;
let isoFile: ISOFile<unknown, unknown> | null = null;
let metadataReady = false;
let lastAppendProcessingStart = 0;
let pendingFlush = false;
let startOnNextRange = false;
let configuredTracks: Array<{ id: number; nbSamples: number }> = [];
let cachedMetadataChunks: Array<{ fileStart: number; buffer: ArrayBuffer }> = [];
let cachedVideoTrackId: number | null = null;
let cachedVideoTimescale = 1;

const workerSelf = self as unknown as {
  postMessage: (msg: unknown, transfer?: Transferable[]) => void;
};

function post(msg: WorkerOutMessage, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    workerSelf.postMessage(msg, transfer);
  } else {
    workerSelf.postMessage(msg);
  }
}

function validateTopLevelBoxHeader(buf: ArrayBuffer, fileStart: number): void {
  if (fileStart === 0 && buf.byteLength >= 8) {
    const view = new DataView(buf);
    const size32 = view.getUint32(0, false);
    const type = String.fromCharCode(
      view.getUint8(4),
      view.getUint8(5),
      view.getUint8(6),
      view.getUint8(7)
    );
    if (type !== "ftyp" && type !== "styp" && type !== "moov" && type !== "free") {
      throw new Error(`Invalid ISO BMFF header box: "${type}"`);
    }
    if (size32 === 1 && buf.byteLength >= 16) {
      const size64 = Number(view.getBigUint64(8, false));
      if (!Number.isSafeInteger(size64) || size64 < 16 || size64 > fileSize) {
        throw new Error("Invalid 64-bit extended box size");
      }
    } else if (size32 !== 0 && (size32 < 8 || size32 > fileSize)) {
      throw new Error(`Invalid top-level box size: ${size32}`);
    }
  }
}

function resetIsoFile(gen: number): void {
  if (isoFile) {
    try {
      isoFile.stop();
    } catch {
      // ignore
    }
  }
  metadataReady = false;
  demandPaused = false;
  pendingFlush = false;
  // Keep mdat bytes until configure-tracks + start() runs; releaseUsedSamples() frees them after each segment.
  isoFile = createFile(true);

  isoFile.onError = (mod, message) => {
    post({
      type: "error",
      generation: gen,
      code: "MP4_PARSE_ERROR",
      message: `${mod}: ${message}`,
    });
  };

  isoFile.onReady = (info: Movie) => {
    if (gen !== currentGeneration) return;
    metadataReady = true;

    // Trim cachedMetadataChunks[0] to just ftyp (+ moov if at start) + mdat box header (exclude mdat payload bytes)
    const mdatBox = isoFile?.getBox("mdat");
    if (
      mdatBox &&
      typeof mdatBox.start === "number" &&
      typeof mdatBox.hdr_size === "number" &&
      cachedMetadataChunks.length >= 1 &&
      cachedMetadataChunks[0]!.fileStart === 0
    ) {
      const mdatHdrEnd = mdatBox.start + mdatBox.hdr_size;
      if (mdatHdrEnd < cachedMetadataChunks[0]!.buffer.byteLength) {
        cachedMetadataChunks[0] = {
          fileStart: 0,
          buffer: cachedMetadataChunks[0]!.buffer.slice(0, mdatHdrEnd),
        };
      }
    }

    const moov = isoFile?.getBox("moov");
    if (moov && moov.size > maxMetadataBytes) {
      post({
        type: "error",
        generation: gen,
        code: "METADATA_TOO_LARGE",
        message: `moov box (${moov.size} bytes) exceeds limit (${maxMetadataBytes} bytes)`,
      });
      return;
    }

    const tracks: DemuxedTrackInfo[] = [];
    if (info.videoTracks.length > 0) {
      cachedVideoTrackId = info.videoTracks[0]!.id;
      cachedVideoTimescale = info.videoTracks[0]!.timescale || 1;
    }
    for (const vt of info.videoTracks) {
      tracks.push({
        id: vt.id,
        kind: "video",
        codec: vt.codec,
        mimeType: `video/mp4; codecs="${vt.codec}"`,
        timescale: vt.timescale,
        duration: vt.duration,
        width: vt.video?.width,
        height: vt.video?.height,
        nbSamples: vt.nb_samples,
      });
    }
    for (const at of info.audioTracks) {
      tracks.push({
        id: at.id,
        kind: "audio",
        codec: at.codec,
        mimeType: `audio/mp4; codecs="${at.codec}"`,
        timescale: at.timescale,
        duration: at.duration,
        sampleRate: at.audio?.sample_rate,
        channelCount: at.audio?.channel_count,
        nbSamples: at.nb_samples,
      });
    }

    let durationSec =
      info.timescale > 0 ? info.duration / info.timescale : 0;
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
      for (const tr of info.tracks) {
        const rawDur = tr.duration > 0 ? tr.duration : tr.samples_duration;
        if (tr.timescale > 0 && rawDur > 0) {
          durationSec = Math.max(durationSec, rawDur / tr.timescale);
        }
      }
    }
    if ((!Number.isFinite(durationSec) || durationSec <= 0) && moov && isoFile) {
      for (const trak of moov.traks) {
        const td = isoFile.getTrackDuration(trak);
        if (Number.isFinite(td) && td > 0) {
          durationSec = Math.max(durationSec, td);
        }
      }
    }

    post({
      type: "metadata-ready",
      generation: gen,
      durationSec,
      timescale: info.timescale,
      isFragmented: info.isFragmented,
      hasFtyp: (isoFile?.ftyps?.length ?? 0) > 0,
      tracks,
    });
  };

  isoFile.onSegment = (id, user, buffer, nextSample, last) => {
    if (gen !== currentGeneration) return;
    const processingMs = Math.max(
      0,
      performance.now() - lastAppendProcessingStart
    );
    const copy = buffer.slice(0);
    post(
      {
        type: "media-segment",
        generation: gen,
        seekGeneration: currentSeekGeneration,
        trackId: id,
        buffer: copy,
        nextSample,
        isLast: last,
        processingMs,
      },
      [copy]
    );
    // Release processed sample references in MP4Box to bound worker memory
    try {
      isoFile?.releaseUsedSamples(id, nextSample);
    } catch {
      // ignore
    }
    void user;
  };
}

self.addEventListener("message", (ev: MessageEvent<WorkerInMessage>) => {
  const msg = ev.data;

  switch (msg.type) {
    case "init": {
      currentGeneration = msg.generation;
      currentSeekGeneration = 0;
      startOnNextRange = false;
      fileSize = msg.fileSize;
      maxMetadataBytes = msg.maxMetadataBytes;
      configuredTracks = [];
      cachedMetadataChunks = [];
      cachedVideoTrackId = null;
      cachedVideoTimescale = 1;
      resetIsoFile(msg.generation);
      break;
    }

    case "append-range": {
      if (msg.generation !== currentGeneration || !isoFile) return;
      try {
        validateTopLevelBoxHeader(msg.buffer, msg.fileStart);
        if (!metadataReady) {
          cachedMetadataChunks.push({
            fileStart: msg.fileStart,
            buffer: msg.buffer.slice(0),
          });
        }
        lastAppendProcessingStart = performance.now();
        const mp4Buf = MP4BoxBuffer.fromArrayBuffer(msg.buffer, msg.fileStart);
        const nextOffset = isoFile.appendBuffer(mp4Buf, msg.isLast);
        if (startOnNextRange) {
          startOnNextRange = false;
          isoFile.start();
          isoFile.processSamples(false);
        }

        if (msg.isLast) {
          isoFile.flush();
          post({
            type: "end-of-stream",
            generation: msg.generation,
            seekGeneration: currentSeekGeneration,
          });
          return;
        }

        if (
          !metadataReady &&
          typeof nextOffset === "number" &&
          nextOffset < fileSize
        ) {
          const reqLen = Math.min(DEFAULT_PREFETCH_SIZE, fileSize - nextOffset);
          post({
            type: "need-range",
            generation: msg.generation,
            offset: nextOffset,
            length: reqLen,
          });
        }
      } catch (err) {
        post({
          type: "error",
          generation: msg.generation,
          code: "MP4_PARSE_ERROR",
          message: err instanceof Error ? err.message : String(err),
        });
      }
      break;
    }

    case "configure-tracks": {
      if (msg.generation !== currentGeneration || !isoFile) return;
      try {
        configuredTracks = msg.tracks;
        for (const t of msg.tracks) {
          isoFile.setSegmentOptions(t.id, null, {
            nbSamples: t.nbSamples,
          });
        }
        const info = isoFile.getInfo();
        const trackById = new Map(info.tracks.map((tr) => [tr.id, tr]));
        const inits = isoFile.initializeSegmentation("per-track");
        const segments: Array<{
          trackId: number;
          codec: string;
          mimeType: string;
          buffer: ArrayBuffer;
        }> = [];
        const transfers: Transferable[] = [];

        for (const seg of inits) {
          const tr = trackById.get(seg.id);
          const codec = tr?.codec ?? "";
          const isAudio = tr?.type === "audio";
          const mimeType = `${isAudio ? "audio" : "video"}/mp4; codecs="${codec}"`;
          const copy = seg.buffer.slice(0);
          segments.push({ trackId: seg.id, codec, mimeType, buffer: copy });
          transfers.push(copy);
        }

        post(
          {
            type: "init-segments",
            generation: msg.generation,
            segments,
          },
          transfers
        );

        isoFile.start();
        isoFile.processSamples(false);
        if (pendingFlush) {
          isoFile.flush();
          pendingFlush = false;
        }
      } catch (err) {
        post({
          type: "error",
          generation: msg.generation,
          code: "MP4_PARSE_ERROR",
          message: err instanceof Error ? `${err.message}\n${err.stack ?? ""}` : String(err),
        });
      }
      break;
    }

    case "seek": {
      if (msg.generation !== currentGeneration || !isoFile) return;
      currentSeekGeneration = msg.seekGeneration;
      pendingFlush = false;
      demandPaused = false;
      try {
        isoFile.stop();

        // 1. Resolve video RAP timestamp & raw sample offset from the existing parsed ISOFile
        //    Use isoFile.moov directly (avoid getInfo()/getBox() after initializeSegmentation,
        //    because mp4box@2.6.0 resetTables leaves undefined slots in stbl.boxes).
        let alignedTimeSec = msg.timeSec;
        const moov = isoFile.moov;

        if (msg.useRap && cachedVideoTrackId !== null && moov) {
          const videoTrak = moov.traks.find(
            (t) => t.tkhd.track_id === cachedVideoTrackId
          );
          if (videoTrak && videoTrak.samples.length > 0) {
            const vScale =
              videoTrak.mdia?.mdhd?.timescale || cachedVideoTimescale || 1;
            let rapPts = 0;
            for (let j = 0; j < videoTrak.samples.length; j++) {
              const s = videoTrak.samples[j]!;
              const ptsSec = s.cts / vScale;
              if (ptsSec > msg.timeSec + 1e-4) break;
              if (s.is_sync) rapPts = ptsSec;
            }
            alignedTimeSec = rapPts;
          }
        }

        // 2. For non-fragmented MP4s (no mvex), re-create a clean ISOFile from cached metadata
        //    chunks (ftyp + moov + mdat header only) so all trak.samples from stbl are intact
        //    even after releaseUsedSamples(). For fragmented MP4s (mvex present), keep the
        //    existing ISOFile when possible because moof sample tables are not in moov.
        const isFragmentedMp4 = Boolean(moov?.mvex);
        if (
          !isFragmentedMp4 &&
          metadataReady &&
          cachedMetadataChunks.length > 0 &&
          configuredTracks.length > 0
        ) {
          resetIsoFile(msg.generation);
          isoFile.onReady = undefined;
          for (const chunk of cachedMetadataChunks) {
            const buf = MP4BoxBuffer.fromArrayBuffer(chunk.buffer.slice(0), chunk.fileStart);
            isoFile.appendBuffer(buf);
          }
          metadataReady = true;
          for (const t of configuredTracks) {
            isoFile.setSegmentOptions(t.id, null, { nbSamples: t.nbSamples });
          }
          isoFile.initializeSegmentation("per-track");
        }

        // 3. Compute exact raw sample byte offset across all tracks
        //    For fragmented MP4s seeking past parsed moof samples, consult sidx if present.
        const freshMoov = isoFile.moov;
        let rawMinOffset = Infinity;

        if (isFragmentedMp4 && freshMoov) {
          const vTrak = cachedVideoTrackId !== null
            ? freshMoov.traks.find((t) => t.tkhd.track_id === cachedVideoTrackId)
            : freshMoov.traks[0];
          const vScale = vTrak?.mdia?.mdhd?.timescale || cachedVideoTimescale || 1;
          const lastParsedPts =
            vTrak && vTrak.samples.length > 0
              ? vTrak.samples[vTrak.samples.length - 1]!.cts / vScale
              : 0;
          const sidx = (isoFile as unknown as {
            sidx?: {
              start: number;
              size: number;
              timescale: number;
              earliest_presentation_time: number;
              first_offset: number;
              references: Array<{
                reference_type: number;
                referenced_size: number;
                subsegment_duration: number;
              }>;
            };
          }).sidx;

          if (msg.timeSec > lastParsedPts + 0.5 && sidx && sidx.references?.length) {
            const scale = sidx.timescale || 1;
            let curTime = (sidx.earliest_presentation_time || 0) / scale;
            let curOffset = (sidx.start || 0) + (sidx.size || 0) + (sidx.first_offset || 0);
            let chosenOffset = curOffset;
            let chosenTime = curTime;
            for (const ref of sidx.references) {
              if (curTime > msg.timeSec + 1e-4) break;
              if (ref.reference_type === 0) {
                chosenOffset = curOffset;
                chosenTime = curTime;
              }
              curOffset += ref.referenced_size;
              curTime += ref.subsegment_duration / scale;
            }
            alignedTimeSec = chosenTime;
            rawMinOffset = chosenOffset;
          }
        }

        if (!Number.isFinite(rawMinOffset) && freshMoov) {
          for (const trak of freshMoov.traks) {
            const infoRes = isoFile.seekTrack(alignedTimeSec, msg.useRap, trak);
            if (infoRes.offset < rawMinOffset) {
              rawMinOffset = infoRes.offset;
            }
          }
        }
        if (!Number.isFinite(rawMinOffset)) {
          rawMinOffset = isoFile.seek(alignedTimeSec, msg.useRap).offset;
        }
        // Wait until the receiver clears old SourceBuffers and supplies new bytes.
        startOnNextRange = true;

        post({
          type: "seek-ready",
          generation: msg.generation,
          seekGeneration: msg.seekGeneration,
          targetTimeSec: msg.timeSec,
          actualTimeSec: alignedTimeSec,
          offset: rawMinOffset,
        });
      } catch (err) {
        post({
          type: "error",
          generation: msg.generation,
          code: "SEEK_FAILED",
          message: err instanceof Error ? err.message : String(err),
        });
      }
      break;
    }

    case "buffer-demand": {
      if (msg.generation !== currentGeneration) return;
      demandPaused = msg.paused;
      if (!demandPaused && isoFile && metadataReady) {
        isoFile.start();
      }
      break;
    }

    case "release-samples": {
      if (!isoFile) return;
      try {
        isoFile.releaseUsedSamples(msg.trackId, msg.sampleNum);
      } catch {
        // ignore
      }
      break;
    }

    case "cancel": {
      if (msg.generation === currentGeneration) {
        currentGeneration += 1;
        resetIsoFile(currentGeneration);
      }
      break;
    }
  }
});
