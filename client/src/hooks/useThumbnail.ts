import { useEffect, useRef, useState } from "react";
import { useEngine } from "../app/providers/EngineProvider.js";

export type ThumbnailStatus = "idle" | "loading" | "ready" | "error";

export function useThumbnail(
  mediaId: string,
  source: "local" | "remote",
  isControlOpen: boolean
) {
  const engine = useEngine();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [url, setUrl] = useState<string | null>(
    () => engine.thumbnailCache.get(mediaId)?.objectUrl ?? null
  );
  const [status, setStatus] = useState<ThumbnailStatus>(() =>
    engine.thumbnailCache.get(mediaId) ? "ready" : "idle"
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setIsVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          setIsVisible(entry.isIntersecting);
        }
      },
      { rootMargin: "200px 0px", threshold: 0.01 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const cached = engine.thumbnailCache.get(mediaId);
    if (cached) {
      setUrl(cached.objectUrl);
      setStatus("ready");
      return;
    }

    if (!isVisible) return;
    if (source === "remote" && !isControlOpen) return;

    let cancelled = false;
    setStatus("loading");

    if (source === "local") {
      engine.thumbnailScheduler
        .requestLocal(mediaId, "high")
        .then((gen) => {
          if (cancelled) return;
          const entry = engine.thumbnailCache.set(mediaId, gen.mimeType, gen.bytes);
          setUrl(entry.objectUrl);
          setStatus("ready");
        })
        .catch(() => {
          if (!cancelled) setStatus("error");
        });
    } else {
      engine.thumbnailScheduler
        .requestRemote(mediaId, engine.controlChannel, "high")
        .then((cachedThumb) => {
          if (cancelled) return;
          setUrl(cachedThumb.objectUrl);
          setStatus("ready");
        })
        .catch(() => {
          if (!cancelled) setStatus("error");
        });
    }

    return () => {
      cancelled = true;
      if (!engine.thumbnailCache.get(mediaId)) {
        engine.thumbnailScheduler.cancel(mediaId);
      }
    };
  }, [engine, mediaId, source, isVisible, isControlOpen]);

  return { containerRef, url, status };
}
