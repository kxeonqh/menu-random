import { useEffect, useMemo, useState } from "react";
import { GLASS_EVENT, readGlassLevel } from "../lib/theme";

/**
 * Generates an aspect-ratio-accurate Snell's-law refraction displacement map
 * matching iyinchao/liquid-glass-studio:
 *   x_R_ratio = 1 - d / refThickness
 *   thetaI    = asin(x_R_ratio^2)
 *   thetaT    = asin(sin(thetaI) / refFactor)
 *   edgeFactor = -tan(thetaT - thetaI)
 *
 * When used inside filterUnits/primitiveUnits="objectBoundingBox", dx and dy are
 * compensated by (minDim / width) and (minDim / height) so refraction stays
 * isotropic in CSS pixels and hugs only the actual rounded border—with zero
 * rectangular seams on any panel, popover, or card.
 */
function buildSnellDisplacementMap(
  width: number,
  height: number,
  cornerRadius: number,
  refThickness: number,
  refFactor = 1.75,
  compensateAspect = false,
): string {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  const img = ctx.createImageData(width, height);
  const data = img.data;
  const halfW = width * 0.5;
  const halfH = height * 0.5;
  const r = Math.min(cornerRadius, halfW, halfH);
  const bx = halfW - r;
  const by = halfH - r;

  const minDim = Math.min(width, height);
  const xComp = compensateAspect ? minDim / width : 1;
  const yComp = compensateAspect ? minDim / height : 1;

  const sdRoundBox = (px: number, py: number): number => {
    const qx = Math.abs(px) - bx;
    const qy = Math.abs(py) - by;
    const ox = Math.max(qx, 0);
    const oy = Math.max(qy, 0);
    return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
  };

  const maxThetaI = Math.asin(0.995);
  const maxThetaT = Math.asin(Math.sin(maxThetaI) / refFactor);
  const maxEdge = Math.max(Math.abs(-Math.tan(maxThetaT - maxThetaI)), 0.001);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x + 0.5 - halfW;
      const py = y + 0.5 - halfH;
      const d = sdRoundBox(px, py);
      const inside = -d;

      let dx = 0;
      let dy = 0;

      if (inside > 0 && inside < refThickness) {
        const eps = 0.75;
        const gx = sdRoundBox(px + eps, py) - sdRoundBox(px - eps, py);
        const gy = sdRoundBox(px, py + eps) - sdRoundBox(px, py - eps);
        const len = Math.hypot(gx, gy) || 1;
        const nx = gx / len;
        const ny = gy / len;

        // liquid-glass-studio Snell edge refraction curve
        const ratio = Math.min(0.995, Math.max(0, 1 - inside / refThickness));
        const thetaI = Math.asin(Math.pow(ratio, 1.35));
        const thetaT = Math.asin(Math.min(1, Math.sin(thetaI) / refFactor));
        const edgeFactor = Math.min(1, (-Math.tan(thetaT - thetaI)) / maxEdge);

        const edgeFade = Math.min(1, inside / 1.5);
        const mag = edgeFactor * edgeFade;
        dx = -nx * mag * xComp;
        dy = -ny * mag * yComp;
      }

      const idx = (y * width + x) * 4;
      data[idx] = Math.round(128 + dx * 127);
      data[idx + 1] = Math.round(128 + dy * 127);
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL("image/png");
}

/**
 * Generates an exact capsule/stadium convex dome lens displacement map matching
 * the real border-radius: 999px geometry of .lg-slider.active .lg-slider-thumb
 * (38×24px → 152×96 aspect ratio) so refraction hugs the exact pill boundary
 * around both the straight horizontal edges and semicircular caps.
 */
function buildDomeLensMap(width: number, height: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  const img = ctx.createImageData(width, height);
  const data = img.data;
  const halfW = width * 0.5;
  const halfH = height * 0.5;
  const r = halfH; // exact stadium/capsule radius
  const bx = Math.max(0, halfW - r);

  const sdCapsule = (px: number, py: number): number => {
    const qx = Math.abs(px) - bx;
    const qy = Math.abs(py);
    return Math.hypot(Math.max(qx, 0), qy) + Math.min(qx, 0) - r;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x + 0.5 - halfW;
      const py = y + 0.5 - halfH;
      const d = sdCapsule(px, py); // negative inside capsule
      const inside = -d;
      let dx = 0;
      let dy = 0;
      if (inside > 0) {
        // Normalized depth from edge (0 at capsule rim -> 1 along inner spine)
        const depth = Math.min(1, inside / r);
        const eps = 1.0;
        const gx = sdCapsule(px + eps, py) - sdCapsule(px - eps, py);
        const gy = sdCapsule(px, py + eps) - sdCapsule(px, py - eps);
        const len = Math.hypot(gx, gy) || 1;
        const nx = gx / len;
        const ny = gy / len;
        // C1-smooth sine lens slope (0 at both outer rim and inner spine — no jagged/stepped fold)
        const mag = Math.sin(depth * Math.PI) * 0.72;
        dx = -nx * mag;
        dy = -ny * mag;
      }
      const idx = (y * width + x) * 4;
      data[idx] = Math.round(128 + dx * 127);
      data[idx + 1] = Math.round(128 + dy * 127);
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL("image/png");
}

function GlassFilter({
  id,
  mapUrl,
  scale,
  dispersion,
}: {
  id: string;
  mapUrl: string;
  scale: number;
  dispersion: number;
}) {
  // Matches liquid-glass-studio chromatic dispersion (N_R = 0.98, N_G = 1.0, N_B = 1.02)
  const scaleR = (scale * (1 + dispersion)).toFixed(4);
  const scaleG = scale.toFixed(4);
  const scaleB = (scale * (1 - dispersion)).toFixed(4);

  return (
    <filter
      id={id}
      filterUnits="objectBoundingBox"
      primitiveUnits="objectBoundingBox"
      x="0%"
      y="0%"
      width="100%"
      height="100%"
      colorInterpolationFilters="sRGB"
    >
      <feImage href={mapUrl} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="dispMap" />

      <feDisplacementMap in="SourceGraphic" in2="dispMap" scale={scaleR} xChannelSelector="R" yChannelSelector="G" result="dispR" />
      <feColorMatrix in="dispR" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="chanR" />

      <feDisplacementMap in="SourceGraphic" in2="dispMap" scale={scaleG} xChannelSelector="R" yChannelSelector="G" result="dispG" />
      <feColorMatrix in="dispG" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="chanG" />

      <feDisplacementMap in="SourceGraphic" in2="dispMap" scale={scaleB} xChannelSelector="R" yChannelSelector="G" result="dispB" />
      <feColorMatrix in="dispB" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="chanB" />

      <feBlend in="chanR" in2="chanG" mode="screen" result="chanRG" />
      <feBlend in="chanRG" in2="chanB" mode="screen" />
    </filter>
  );
}

type BoxSpec = { width: number; height: number; radius: number };

function useElementSpec(selector: string): BoxSpec | null {
  const [spec, setSpec] = useState<BoxSpec | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let raf = 0;
    let observed: Element | null = null;

    const measure = (el: Element) => {
      const rect = el.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 20) return;
      const w = Math.round(rect.width);
      const h = Math.round(rect.height);
      const cs = getComputedStyle(el);
      const radius = Math.max(0, Math.round((parseFloat(cs.borderTopLeftRadius) || 24) - (parseFloat(cs.borderTopWidth) || 0)));
      setSpec(prev =>
        prev &&
        Math.abs(prev.width - w) <= 2 &&
        Math.abs(prev.height - h) <= 2 &&
        prev.radius === radius
          ? prev
          : { width: w, height: h, radius },
      );
    };

    const ro = new ResizeObserver(entries => {
      const target = entries[0]?.target;
      if (!target) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => measure(target));
    });

    const sync = () => {
      const el = document.querySelector(selector);
      if (el && el !== observed) {
        if (observed) ro.unobserve(observed);
        observed = el;
        ro.observe(el);
        measure(el);
      } else if (!el && observed) {
        ro.unobserve(observed);
        observed = null;
      }
    };

    sync();
    const mo = new MutationObserver(sync);
    mo.observe(document.body, { childList: true, subtree: true });

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
    };
  }, [selector]);

  return spec;
}

function buildBoxMap(spec: BoxSpec | null, maxThickPx: number, refFactor: number): string {
  if (typeof document === "undefined" || !spec) return "";
  const maxEdge = Math.max(spec.width, spec.height);
  const k = maxEdge > 360 ? 360 / maxEdge : 1;
  const mw = Math.max(48, Math.round(spec.width * k));
  const mh = Math.max(48, Math.round(spec.height * k));
  const mr = Math.round(spec.radius * k);
  const thickPx = Math.min(maxThickPx, Math.min(spec.width, spec.height) * 0.28);
  const mThick = Math.max(8, Math.round(thickPx * k));
  return buildSnellDisplacementMap(mw, mh, mr, mThick, refFactor, true);
}

function computeBoxScale(spec: BoxSpec | null, maxPx: number, fallback: number): number {
  if (!spec) return fallback;
  const minDim = Math.min(spec.width, spec.height);
  return Math.min(0.28, maxPx / Math.max(60, minDim));
}

export default function LiquidGlassDefs() {
  const [level, setLevel] = useState<number>(readGlassLevel);
  const sheetSpec = useElementSpec(".panel");
  const popSpec = useElementSpec(".pop");
  const resultSpec = useElementSpec(".result");

  useEffect(() => {
    const onChange = (e: Event) => {
      const next = (e as CustomEvent<number>).detail;
      if (typeof next === "number") setLevel(next);
    };
    window.addEventListener(GLASS_EVENT, onChange);
    return () => window.removeEventListener(GLASS_EVENT, onChange);
  }, []);

  const maps = useMemo(() => {
    if (typeof document === "undefined") return { panel: "", pill: "", lens: "", thumb: "" };
    return {
      panel: buildSnellDisplacementMap(256, 256, 30, 32, 1.7),
      pill: buildSnellDisplacementMap(256, 96, 46, 28, 1.8),
      lens: buildSnellDisplacementMap(256, 112, 54, 38, 1.9),
      thumb: buildDomeLensMap(228, 144),
    };
  }, []);

  const sheetMap = useMemo(() => buildBoxMap(sheetSpec, 34, 1.78), [sheetSpec]);
  const popMap = useMemo(() => buildBoxMap(popSpec, 48, 1.78), [popSpec]);
  const resultMap = useMemo(() => buildBoxMap(resultSpec, 32, 1.75), [resultSpec]);

  if (!maps.panel || !maps.pill || !maps.lens || !maps.thumb) return null;

  const t = level / 100;
  // 0% Solid = pure frosted blur (0 refraction); 100% Liquid = crisp light blur + full Snell refraction
  const panelScale = t * 0.14;
  const pillScale = t * 0.24;
  const lensScale = t === 0 ? 0.12 : Math.max(0.14, t * 0.28);
  const dispersion = 0.08 * t;
  const lensDispersion = t === 0 ? 0.04 : Math.max(0.06, 0.10 * t);

  const sheetScale = computeBoxScale(sheetSpec, t * 38, panelScale * 0.75);
  const popScale = computeBoxScale(popSpec, t * 44, panelScale * 0.85);
  const resultScale = computeBoxScale(resultSpec, t * 34, panelScale * 0.75);

  return (
    <svg
      aria-hidden="true"
      width="0"
      height="0"
      style={{ position: "fixed", width: 0, height: 0, pointerEvents: "none", overflow: "hidden" }}
    >
      <defs>
        <GlassFilter id="lg-panel" mapUrl={maps.panel} scale={panelScale} dispersion={dispersion} />
        <GlassFilter id="lg-sheet" mapUrl={sheetMap || maps.panel} scale={sheetScale} dispersion={dispersion * 0.85} />
        <GlassFilter id="lg-pop" mapUrl={popMap || maps.panel} scale={popScale} dispersion={dispersion * 0.85} />
        <GlassFilter id="lg-result" mapUrl={resultMap || maps.panel} scale={resultScale} dispersion={dispersion * 0.85} />
        <GlassFilter id="lg-pill" mapUrl={maps.pill} scale={pillScale} dispersion={dispersion} />
        <GlassFilter id="lg-lens" mapUrl={maps.lens} scale={lensScale} dispersion={lensDispersion} />
        <GlassFilter id="lg-thumb" mapUrl={maps.thumb} scale={0.14} dispersion={0.04} />
      </defs>
    </svg>
  );
}
