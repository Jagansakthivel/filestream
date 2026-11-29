import { create } from "zustand";
import type { MediaFilter, MediaSort } from "../core/media/RemoteLibrary.js";

export type LibraryTab = "local" | "remote";
export type ReducedMotionPreference = "system" | "on" | "off";
export type ThemePreference = "light" | "dark" | "system";

function getDefaultDeviceName(): string {
  if (typeof navigator === "undefined") return "This Device";
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return "Android";
  if (/Macintosh/i.test(ua)) return "Mac";
  if (/Windows/i.test(ua)) return "Windows PC";
  if (/Linux/i.test(ua)) return "Linux";
  return "This Device";
}

function loadSavedString(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function loadSavedMotion(): ReducedMotionPreference {
  try {
    const v = localStorage.getItem("filestream:reduced-motion");
    if (v === "on" || v === "off" || v === "system") return v;
  } catch {
    // ignore
  }
  return "system";
}

function loadSavedTheme(): ThemePreference {
  try {
    const v = localStorage.getItem("filestream:theme");
    if (v === "light" || v === "dark" || v === "system") return v;
  } catch {
    // ignore
  }
  return "system";
}

interface UIState {
  deviceName: string;
  serverUrl: string;
  activeTab: LibraryTab;
  filter: MediaFilter;
  searchQuery: string;
  sort: MediaSort;
  selectedMediaId: string | null;
  theaterMediaId: string | null;
  theaterSource: LibraryTab | null;
  settingsOpen: boolean;
  diagnosticsExpanded: boolean;
  joinModalOpen: boolean;
  reducedMotion: ReducedMotionPreference;
  themePreference: ThemePreference;
  announcement: string;

  setDeviceName: (name: string) => void;
  setActiveTab: (tab: LibraryTab) => void;
  setFilter: (filter: MediaFilter) => void;
  setSearchQuery: (q: string) => void;
  setSort: (sort: MediaSort) => void;
  setSelectedMediaId: (id: string | null) => void;
  openTheater: (mediaId: string, source: LibraryTab) => void;
  closeTheater: () => void;
  setSettingsOpen: (open: boolean) => void;
  setDiagnosticsExpanded: (expanded: boolean) => void;
  setJoinModalOpen: (open: boolean) => void;
  setReducedMotion: (pref: ReducedMotionPreference) => void;
  setThemePreference: (pref: ThemePreference) => void;
  announce: (message: string) => void;
}

const viteEnv = (import.meta as unknown as {
  env?: { VITE_SIGNALING_URL?: string; DEV?: boolean };
}).env;

const DEFAULT_SERVER_URL =
  viteEnv?.VITE_SIGNALING_URL?.trim() ||
  (viteEnv?.DEV
    ? "http://localhost:8787"
    : "https://filestream-signaling.jagansakthi979.workers.dev");

export const useUIStore = create<UIState>((set) => ({
  deviceName: loadSavedString("filestream:device-name", getDefaultDeviceName()),
  serverUrl: DEFAULT_SERVER_URL,
  activeTab: "remote",
  filter: "all",
  searchQuery: "",
  sort: "name-asc",
  selectedMediaId: null,
  theaterMediaId: null,
  theaterSource: null,
  settingsOpen: false,
  diagnosticsExpanded: false,
  joinModalOpen: false,
  reducedMotion: loadSavedMotion(),
  themePreference: loadSavedTheme(),
  announcement: "",

  setDeviceName: (name) => {
    const trimmed = name.trim() || "This Device";
    try {
      localStorage.setItem("filestream:device-name", trimmed);
    } catch {
      // ignore
    }
    set({ deviceName: trimmed });
  },
  setActiveTab: (activeTab) => set({ activeTab }),
  setFilter: (filter) => set({ filter }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setSort: (sort) => set({ sort }),
  setSelectedMediaId: (selectedMediaId) => set({ selectedMediaId }),
  openTheater: (theaterMediaId, theaterSource) =>
    set({ theaterMediaId, theaterSource, selectedMediaId: theaterMediaId }),
  closeTheater: () => set({ theaterMediaId: null, theaterSource: null }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setDiagnosticsExpanded: (diagnosticsExpanded) => set({ diagnosticsExpanded }),
  setJoinModalOpen: (joinModalOpen) => set({ joinModalOpen }),
  setReducedMotion: (reducedMotion) => {
    try {
      localStorage.setItem("filestream:reduced-motion", reducedMotion);
    } catch {
      // ignore
    }
    set({ reducedMotion });
  },
  setThemePreference: (themePreference) => {
    try {
      localStorage.setItem("filestream:theme", themePreference);
    } catch {
      // ignore
    }
    set({ themePreference });
  },
  announce: (announcement) => set({ announcement }),
}));
