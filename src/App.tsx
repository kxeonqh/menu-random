import { Outlet, ScrollRestoration } from "react-router";
import { useRevealFallback } from "./lib/reveal";
import LiquidGlassDefs from "./components/LiquidGlassDefs";

export default function App() {
  // IntersectionObserver fallback for .reveal when the browser has no scroll-driven animations.
  useRevealFallback();
  return (
    <>
      <LiquidGlassDefs />
      <Outlet />
      <ScrollRestoration />
    </>
  );
}
