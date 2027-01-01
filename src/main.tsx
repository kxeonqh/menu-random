import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import { routes } from "./routes";
import "./styles.css";

const router = createBrowserRouter(routes);
// The BAZE preview reads the app's pages from here. Keep this line; add pages in routes.tsx.
(window as any).__baze = { ...(window as any).__baze, routes: router.routes };

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
document.addEventListener("pointermove", e => {
  const el = (e.target as Element | null)?.closest?.(".glass, .btn, .chip, .seg") as HTMLElement | null;
  if (!el) return;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const px = (e.clientX - r.left) / r.width;
  const py = (e.clientY - r.top) / r.height;
  el.style.setProperty("--px", (px * 100).toFixed(1) + "%");
  el.style.setProperty("--py", (py * 100).toFixed(1) + "%");
  const angle = Math.atan2(py - 0.5, px - 0.5) * (180 / Math.PI) + 90;
  el.style.setProperty("--glare-angle", angle.toFixed(1) + "deg");
});
