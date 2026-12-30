import { useEffect, useState } from "react";

export type ThemeMode = "light" | "dark" | "system";
const read = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* 저장 불가 환경 */ } };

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

// 0 = 불투명, 100 = 가장 투명
export function useGlass() {
  const [glass, setGlassState] = useState(() => Number(read("menu-glass2", "30")));
  useEffect(() => { document.documentElement.style.setProperty("--glass-t", String(0.5 + glass / 200)); }, [glass]);
  return { glass, setGlass: (v: number) => { write("menu-glass2", String(v)); setGlassState(v); } };
}
