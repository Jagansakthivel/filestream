import { useEffect, useState } from "react";
import { useUIStore } from "../stores/useUIStore.js";

export function useReducedMotion(): boolean {
  const pref = useUIStore((s) => s.reducedMotion);
  const [systemReduced, setSystemReduced] = useState<boolean>(() => {
    if (typeof window === "undefined" || !window.matchMedia) return false;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setSystemReduced(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const effective = pref === "on" ? true : pref === "off" ? false : systemReduced;

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.dataset.reducedMotion = effective ? "true" : "false";
    }
  }, [effective]);

  return effective;
}
