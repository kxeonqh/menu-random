import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import { routes } from "./routes";
import "./styles.css";
import { installLiquidGlass } from "./lib/liquidGlass";

const router = createBrowserRouter(routes);
// The BAZE preview reads the app's pages from here. Keep this line; add pages in routes.tsx.
(window as any).__baze = { ...(window as any).__baze, routes: router.routes };

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
document.addEventListener("pointermove", e => {
  const el = (e.target as Element | null)?.closest?.(".glass") as HTMLElement | null;
  if (!el) return;
  const r = el.getBoundingClientRect();
  el.style.setProperty("--px", ((e.clientX - r.left) / r.width * 100).toFixed(1) + "%");
  el.style.setProperty("--py", ((e.clientY - r.top) / r.height * 100).toFixed(1) + "%");
});

requestAnimationFrame(() => installLiquidGlass());
