import React, { createContext, useContext, useEffect, useState } from "react";
import { FileStreamEngine } from "../../core/FileStreamEngine.js";
import { useUIStore } from "../../stores/useUIStore.js";

const EngineContext = createContext<FileStreamEngine | null>(null);

let singletonEngine: FileStreamEngine | null = null;
let consumedInitialQr = false;

function getOrCreateEngine(serverUrl: string): FileStreamEngine {
  if (!singletonEngine) {
    singletonEngine = new FileStreamEngine({ serverUrl });
    if (typeof window !== "undefined") {
      (
        window as unknown as { __FILESTREAM_ENGINE__?: FileStreamEngine }
      ).__FILESTREAM_ENGINE__ = singletonEngine;
    }
  }
  return singletonEngine;
}

export const EngineProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const serverUrl = useUIStore((s) => s.serverUrl);
  const [engine] = useState<FileStreamEngine>(() =>
    getOrCreateEngine(serverUrl)
  );

  // Consume QR invitation token from URL once and strip it from browser history
  useEffect(() => {
    if (consumedInitialQr || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const qrToken = params.get("qr");
    if (qrToken) {
      consumedInitialQr = true;
      params.delete("qr");
      const nextSearch = params.toString();
      const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
      window.history.replaceState(null, "", cleanUrl);
      void engine.session.joinRoom({ qrToken }).catch(() => {
        // Error surfaced via SessionManager snapshot/error listeners
      });
    }
  }, [engine]);

  // Clean up on actual page unload (not StrictMode synthetic unmount)
  useEffect(() => {
    const onBeforeUnload = () => {
      void engine.destroy();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [engine]);

  return (
    <EngineContext.Provider value={engine}>{children}</EngineContext.Provider>
  );
};

export function useEngine(): FileStreamEngine {
  const ctx = useContext(EngineContext);
  if (!ctx) {
    throw new Error("useEngine must be used inside EngineProvider");
  }
  return ctx;
}
