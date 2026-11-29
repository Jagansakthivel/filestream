import { useEffect, useState } from "react";
import { useUIStore, type ThemePreference } from "../stores/useUIStore.js";

function resolveTheme(pref: ThemePreference): "light" | "dark" {
  if (pref === "light" || pref === "dark") return pref;
  if (typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  return "dark";
}

export function useTheme(): {
  preference: ThemePreference;
  resolved: "light" | "dark";
  setPreference: (pref: ThemePreference) => void;
  toggleTheme: () => void;
} {
  const preference = useUIStore((s) => s.themePreference);
  const setPreference = useUIStore((s) => s.setThemePreference);
  const [resolved, setResolved] = useState<"light" | "dark">(() =>
    resolveTheme(preference)
  );

  useEffect(() => {
    const update = () => {
      const next = resolveTheme(preference);
      setResolved(next);
      if (typeof document !== "undefined") {
        document.documentElement.setAttribute("data-theme", next);
        document.documentElement.classList.toggle("dark", next === "dark");
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) {
          meta.setAttribute("content", next === "dark" ? "#111211" : "#F8F7F3");
        }
      }
    };

    update();

    if (preference !== "system" || typeof window === "undefined" || !window.matchMedia) {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [preference]);

  const toggleTheme = () => {
    setPreference(resolved === "dark" ? "light" : "dark");
  };

  return { preference, resolved, setPreference, toggleTheme };
}
