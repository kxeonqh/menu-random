import { useEffect, useState } from "react";

export type ThemeMode = "light" | "dark" | "system";
const read = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* 저장 불가 환경 */ } };

export const GLASS_EVENT = "liquid-glass-change";

export function readGlassLevel(): number {
  const raw = read("menu-glass", "55");
  const n = Number(raw);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : 55;
}

export function applyGlassLevel(level: number) {
  const clamped = Math.min(100, Math.max(0, Math.round(level)));
  const t = clamped / 100;
  const root = document.documentElement;
  root.style.setProperty("--glass-t", t.toFixed(3));
  root.dataset.glass = clamped === 0 ? "solid" : "liquid";
  window.dispatchEvent(new CustomEvent<number>(GLASS_EVENT, { detail: clamped }));
}

export function useTheme() {
  const [mode, setModeState] = useState<ThemeMode>(() => {
    const v = read("menu-theme", "system");
    return v === "light" || v === "dark" ? v : "system";
  });
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => { document.documentElement.dataset.theme = mode === "system" ? (mq.matches ? "dark" : "light") : mode; };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [mode]);
  return { mode, setMode: (m: ThemeMode) => { write("menu-theme", m); setModeState(m); } };
}

// 0 = Solid(불투명), 100 = Liquid(가장 투명하고 굴절·광택이 강한 유리)
export function useGlass() {
  const [glass, setGlassState] = useState<number>(readGlassLevel);
  useEffect(() => { applyGlassLevel(glass); }, [glass]);
  return {
    glass,
    setGlass: (v: number) => {
      const clamped = Math.min(100, Math.max(0, Math.round(v)));
      write("menu-glass", String(clamped));
      setGlassState(clamped);
    },
  };
}
