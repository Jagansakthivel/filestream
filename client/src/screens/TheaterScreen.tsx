import type { MediaItem } from "@filestream/protocol/media";
import { motion } from "motion/react";
import { AlertCircle, ArrowLeft, Cast, Maximize, Minimize, Pause, Play, RotateCcw, RotateCw, Volume2, VolumeX } from "lucide-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { isImageMime } from "../core/media/MediaMetadata.js";
import { usePlayback } from "../hooks/usePlayback.js";
import { useReducedMotion } from "../hooks/useReducedMotion.js";
import { formatDuration } from "../utils/format.js";
import { Button } from "../components/ui/Primitives.js";
import { LoadingPulse } from "../components/ui/UiverseControls.js";

interface TheaterScreenProps {
  item: MediaItem;
  sourceLabel: string;
  receiverSessionId?: string | null;
  castMode: "available" | "receiving" | "sending" | "unavailable";
  onStopCast: () => void;
  onClose: () => void;
  onCast: (item: MediaItem, time: number, playing: boolean, rate: number) => void;
}
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

export const TheaterScreen: React.FC<TheaterScreenProps> = ({item, sourceLabel, receiverSessionId, castMode, onStopCast, onClose, onCast}) => {
  const reduced = useReducedMotion();
  const root = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const pointer = useRef<number | null>(null);
  const tap = useRef<{side: string; at: number} | null>(null);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [draft, setDraft] = useState<number | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [notice, setNotice] = useState("");
  const [feedback, setFeedback] = useState("");
  const {videoRef, bindVideoRef, state, togglePlay, commitSeek, skipBy, setVolume, toggleMute, setPlaybackRate, retry} = usePlayback(item, receiverSessionId);
  const image = isImageMime(item.mimeType);
  const ready = !state.error && !["idle", "loading"].includes(state.status);
  const canSeek = ready && Number.isFinite(state.duration) && state.duration > 0;
  const position = Math.max(0, Math.min(state.duration || 0, draft ?? state.currentTime));
  const progress = canSeek ? position / state.duration * 100 : 0;
  const activeCast = castMode === "receiving" || castMode === "sending";
  const canFullscreen = typeof document !== "undefined" && !!document.fullscreenEnabled;
  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement === root.current) await document.exitFullscreen();
      else if (root.current && document.fullscreenEnabled) await root.current.requestFullscreen();
      else { setNotice("Fullscreen is unavailable in this browser."); return; }
      setNotice("");
    } catch { setNotice("Fullscreen could not be opened."); }
  }, []);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({preventScroll:true});
    const sync = () => setFullscreen(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
      if (previous?.isConnected) previous.focus({preventScroll:true});
    };
  }, []);
  const close = useCallback(() => {
    if (document.fullscreenElement === root.current) void document.exitFullscreen().catch(() => {});
    onClose();
  }, [onClose]);
  const seekRelative = (delta: number) => {
    if (!canSeek) return;
    skipBy(delta);
    setFeedback(delta < 0 ? "−10 s" : "+10 s");
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    feedbackTimer.current = setTimeout(() => setFeedback(""), 650);
  };
  const stageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (image || !ready || e.target instanceof Element && e.target.closest("button")) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const fraction = (e.clientX - rect.left) / rect.width;
    if (fraction > .35 && fraction < .65) { tap.current = null; void togglePlay(); return; }
    const side = fraction <= .35 ? "left" : "right";
    const now = Date.now();
    if (tap.current?.side === side && now - tap.current.at < 300) {
      tap.current = null; seekRelative(side === "left" ? -10 : 10);
    } else tap.current = {side, at: now};
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target && !root.current?.contains(target) && target !== document.body) return;
      if (target?.closest("input,select,textarea,[contenteditable=true]")) return;
      if (e.key === "Escape") {
        if (document.fullscreenElement === root.current) void document.exitFullscreen().catch(() => {});
        else close();
        e.preventDefault(); return;
      }
      if (e.key.toLowerCase() === "f" && canFullscreen) { e.preventDefault(); void toggleFullscreen(); return; }
      if (image || !ready || target?.closest("button") && e.code === "Space") return;
      if (e.code === "Space" || e.key.toLowerCase() === "k") {e.preventDefault(); void togglePlay();}
      else if (e.key === "ArrowLeft" && canSeek) {e.preventDefault(); skipBy(-10);}
      else if (e.key === "ArrowRight" && canSeek) {e.preventDefault(); skipBy(10);}
      else if (e.key === "ArrowUp" || e.key === "ArrowDown") {e.preventDefault(); setVolume((state.muted ? 0 : state.volume) + (e.key === "ArrowUp" ? .05 : -.05));}
      else if (e.key.toLowerCase() === "m") {e.preventDefault(); toggleMute();}
      else if ((e.key === "Home" || e.key === "End") && canSeek) {e.preventDefault(); commitSeek(e.key === "Home" ? 0 : state.duration);}
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [close, image, ready, canSeek, canFullscreen, toggleFullscreen, togglePlay, skipBy, setVolume, toggleMute, commitSeek, state.volume, state.muted, state.duration]);
  const clearScrub = () => {pointer.current = null; setDraft(null);};
  const fullscreenButton = <button type="button" className="studio-player-icon" disabled={!canFullscreen} onClick={() => void toggleFullscreen()} aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"} title={fullscreen ? "Exit fullscreen (F)" : "Fullscreen (F)"} data-testid="btn-fullscreen">{fullscreen ? <Minimize size={19}/> : <Maximize size={19}/>}</button>;
  return (
    <motion.div ref={root} initial={reduced ? false : {opacity:0}} animate={{opacity:1}} exit={reduced ? undefined : {opacity:0}} transition={{duration:.16}} className="studio-player" data-image={image} role="dialog" aria-modal="true" aria-label={`Viewing ${item.filename}`} data-testid="theater-screen">
      <header className="studio-player-header">
        <button ref={closeRef} type="button" onClick={close} className="studio-player-icon" aria-label="Back to library" title="Back to library" data-testid="btn-exit-theater"><ArrowLeft size={20}/></button>
        <div className="studio-player-title">
          <h2 title={item.filename}>{item.filename}</h2>
          <p>{activeCast ? <><span className="studio-cast-dot"/>{castMode === "receiving" ? "Casting from connected device" : "Casting to connected device"}</> : sourceLabel}</p>
        </div>
        <div className="studio-player-header-actions">
          {image && fullscreenButton}
          {castMode === "available" && <button type="button" className="studio-player-cast" disabled={!ready} onClick={() => onCast(item, videoRef.current?.currentTime ?? state.currentTime, state.isPlaying, state.playbackRate)} data-testid="btn-theater-cast"><Cast size={17}/><span>Cast</span></button>}
          {activeCast && <button type="button" className="studio-player-cast is-active" onClick={onStopCast} aria-label="Stop casting" data-testid="btn-theater-stop-cast"><Cast size={17}/><span>Stop cast</span></button>}
        </div>
      </header>
      <div className="studio-player-stage" onClick={stageClick}>
        {image ? state.imageUrl && !state.error && <img src={state.imageUrl} alt={item.filename} data-testid="theater-image"/> : <video ref={bindVideoRef} playsInline preload="metadata" data-testid="theater-video"/>}
        {!state.error && !state.autoplayBlocked && (["idle","loading","buffering","seeking"].includes(state.status) || image && !state.imageUrl) && <div className="studio-player-stage-status" role="status" data-testid="theater-buffering"><LoadingPulse/><span>{state.status === "seeking" ? "Seeking…" : state.status === "buffering" ? "Buffering…" : image ? "Loading photo…" : "Loading video…"}</span></div>}
        {!image && state.autoplayBlocked && !state.error && <div className="studio-player-stage-overlay"><button type="button" className="studio-player-play" aria-label="Tap to play" onClick={() => void togglePlay()}><Play fill="currentColor" size={24}/></button><span>Tap to play</span></div>}
        {state.error && <div className="studio-player-stage-overlay" data-testid="theater-error" role="alert"><AlertCircle size={28}/><strong>{image ? "Unable to open photo" : "Unable to play video"}</strong><p>{state.error}</p><Button variant="primary" onClick={receiverSessionId ? onStopCast : retry}>{receiverSessionId ? "Stop cast" : "Try again"}</Button></div>}
        {feedback && <span className="studio-player-feedback" aria-live="polite">{feedback}</span>}
      </div>
      {notice && <div className="studio-player-notice" role="status">{notice}<button onClick={() => setNotice("")}>Dismiss</button></div>}
      {!image && <footer className="studio-player-deck" data-testid="theater-hud">
        <div className="studio-player-timeline">
          <span className="studio-player-time">{formatDuration(draft ?? state.currentTime)}</span>
          <div className="studio-player-track">
            <div className="studio-track-rail">
              {canSeek && state.bufferedRanges.map((r,i) => {
                const left = Math.max(0,Math.min(100,r.start/state.duration*100));
                return <span key={i} className="studio-track-buffer" style={{left:`${left}%`,width:`${Math.max(0,Math.min(100-left,(r.end-r.start)/state.duration*100))}%`}} data-testid="buffered-segment"/>;
              })}
              <span className="studio-track-progress" style={{width:`${progress}%`}} data-testid="playback-progress-bar"/>
            </div>
            <input className="studio-track-input" type="range" min={0} max={canSeek ? state.duration : 1} step="any" value={position} disabled={!canSeek} aria-label="Seek timeline" aria-valuetext={formatDuration(position)} data-testid="theater-timeline" onPointerDown={e => {pointer.current=e.pointerId; e.currentTarget.setPointerCapture(e.pointerId);}} onChange={e => {const value=Number(e.currentTarget.value); if(pointer.current!==null) setDraft(value); else commitSeek(value);}} onPointerUp={e => {if(pointer.current===e.pointerId){const value=Number(e.currentTarget.value); clearScrub(); commitSeek(value);}}} onPointerCancel={clearScrub} onLostPointerCapture={clearScrub} onBlur={clearScrub}/>
          </div>
          <span className="studio-player-time is-duration">{state.duration > 0 ? formatDuration(state.duration) : "—:—"}</span>
        </div>
        <div className="studio-player-transport">
          <div className="studio-player-volume">
            <button type="button" className="studio-player-icon" disabled={!ready} onClick={toggleMute} aria-label={state.muted || state.volume === 0 ? "Unmute" : "Mute"} data-testid="btn-mute">{state.muted || state.volume===0 ? <VolumeX size={20}/> : <Volume2 size={20}/>}</button>
            <input type="range" min={0} max={1} step={.05} value={state.muted ? 0 : state.volume} onChange={e => setVolume(Number(e.currentTarget.value))} aria-label="Volume" disabled={!ready}/>
          </div>
          <div className="studio-player-primary">
            <button type="button" className="studio-player-icon studio-player-skip" disabled={!canSeek} onClick={() => seekRelative(-10)} aria-label="Skip backward 10 seconds" title="Back 10 seconds" data-testid="btn-skip-back"><RotateCcw size={24}/><span>10</span></button>
            <button type="button" className="studio-player-play" disabled={!ready} onClick={() => void togglePlay()} aria-label={state.isPlaying ? "Pause" : state.status==="ended" ? "Replay" : "Play"} data-testid="btn-play-pause">{state.isPlaying ? <Pause size={25} fill="currentColor"/> : state.status==="ended" ? <RotateCcw size={24}/> : <Play size={25} fill="currentColor"/>}</button>
            <button type="button" className="studio-player-icon studio-player-skip" disabled={!canSeek} onClick={() => seekRelative(10)} aria-label="Skip forward 10 seconds" title="Forward 10 seconds" data-testid="btn-skip-forward"><RotateCw size={24}/><span>10</span></button>
          </div>
          <div className="studio-player-extra">
            <select value={state.playbackRate} disabled={!ready} onChange={e => setPlaybackRate(Number(e.target.value))} aria-label="Playback speed" data-testid="select-playback-speed">{SPEEDS.map(r => <option key={r} value={r}>{r}×</option>)}</select>
            {fullscreenButton}
          </div>
        </div>
      </footer>}
    </motion.div>
  );
};
