// Liquid Glass 굴절. iyinchao/liquid-glass-studio 의 셰이더와 같은 원리(가장자리 곡면에서 스넬의 법칙으로 꺾이는 시선,
// 빨강·초록·파랑이 다르게 꺾이는 분산)를 SVG 변위 필터로 옮겼다. 크롬 계열 브라우저에서만 켜지고, 그 밖에서는 CSS 유리 그대로 보인다.
const NS = "http://www.w3.org/2000/svg";
const N = 1.5;           // 굴절률
const DISPERSION = 0.14; // 색 번짐 정도(프리즘)

type Entry = { id: string; filter: SVGFilterElement; feImage: SVGFEImageElement; disp: SVGFEDisplacementMapElement[]; last: string; timer?: number };
const entries = new WeakMap<HTMLElement, Entry>();
let svg: SVGSVGElement;
let seq = 0;

const supported = () => /Chrome\/|Chromium\/|Edg\//.test(navigator.userAgent) && CSS.supports("backdrop-filter", "url(#a)");

function sdfRound(px: number, py: number, hw: number, hh: number, r: number) {
  const qx = Math.abs(px) - (hw - r), qy = Math.abs(py) - (hh - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function buildMap(w: number, h: number, r: number, thick: number, maxD: number) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(w, h);
  const d = img.data, hw = w / 2, hh = h / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      d[i] = 128; d[i + 1] = 128; d[i + 2] = 128; d[i + 3] = 255;
      const px = x + 0.5 - hw, py = y + 0.5 - hh;
      const dist = -sdfRound(px, py, hw, hh, r);
      if (dist < 0 || dist >= thick) continue;
      const ratio = 1 - dist / thick;
      const ti = Math.asin(Math.min(1, ratio * ratio));
      const tt = Math.asin(Math.sin(ti) / N);
      const edge = -Math.tan(tt - ti);
      if (edge <= 0) continue;
      const e = 0.5;
      const gx = sdfRound(px + e, py, hw, hh, r) - sdfRound(px - e, py, hw, hh, r);
      const gy = sdfRound(px, py + e, hw, hh, r) - sdfRound(px, py - e, hw, hh, r);
      const gl = Math.hypot(gx, gy) || 1;
      // 바깥 방향의 반대(안쪽)로 샘플을 끌어와 가장자리가 안쪽 풍경을 확대해 비추게 한다.
      const dx = -(gx / gl) * edge * thick, dy = -(gy / gl) * edge * thick;
      d[i] = Math.max(0, Math.min(255, 128 + (dx / maxD) * 127));
      d[i + 1] = Math.max(0, Math.min(255, 128 + (dy / maxD) * 127));
    }
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL("image/png");
}

function matrix(ch: "r" | "g" | "b") {
  const row = (on: boolean) => (on ? "1 0 0 0 0" : "0 0 0 0 0");
  const rows = ch === "r" ? ["1 0 0 0 0", "0 0 0 0 0", "0 0 0 0 0"] : ch === "g" ? ["0 0 0 0 0", "0 1 0 0 0", "0 0 0 0 0"] : ["0 0 0 0 0", "0 0 0 0 0", "0 0 1 0 0"];
  void row;
  return `${rows.join(" ")} 0 0 0 1 0`;
}

function create(el: HTMLElement): Entry {
  const id = `lg-${++seq}`;
  const f = document.createElementNS(NS, "filter");
  f.setAttribute("id", id);
  f.setAttribute("filterUnits", "userSpaceOnUse");
  f.setAttribute("primitiveUnits", "userSpaceOnUse");
  f.setAttribute("color-interpolation-filters", "sRGB");
  const feImage = document.createElementNS(NS, "feImage");
  feImage.setAttribute("result", "img");
  feImage.setAttribute("preserveAspectRatio", "none");
  const flood = document.createElementNS(NS, "feFlood");
  flood.setAttribute("flood-color", "rgb(128,128,128)"); flood.setAttribute("flood-opacity", "1"); flood.setAttribute("result", "neutral");
  const mapMerge = document.createElementNS(NS, "feMerge");
  mapMerge.setAttribute("result", "map");
  for (const i of ["neutral", "img"]) { const n = document.createElementNS(NS, "feMergeNode"); n.setAttribute("in", i); mapMerge.append(n); }
  f.append(flood, feImage, mapMerge);
  const disp: SVGFEDisplacementMapElement[] = [];
  (["r", "g", "b"] as const).forEach(ch => {
    const dm = document.createElementNS(NS, "feDisplacementMap");
    dm.setAttribute("in", "SourceGraphic"); dm.setAttribute("in2", "map");
    dm.setAttribute("xChannelSelector", "R"); dm.setAttribute("yChannelSelector", "G");
    dm.setAttribute("result", "d" + ch);
    const cm = document.createElementNS(NS, "feColorMatrix");
    cm.setAttribute("in", "d" + ch); cm.setAttribute("type", "matrix"); cm.setAttribute("values", matrix(ch)); cm.setAttribute("result", "c" + ch);
    f.append(dm, cm);
    disp.push(dm);
  });
  const add1 = document.createElementNS(NS, "feComposite");
  add1.setAttribute("in", "cr"); add1.setAttribute("in2", "cg"); add1.setAttribute("operator", "arithmetic");
  add1.setAttribute("k2", "1"); add1.setAttribute("k3", "1"); add1.setAttribute("result", "rg");
  const add2 = document.createElementNS(NS, "feComposite");
  add2.setAttribute("in", "rg"); add2.setAttribute("in2", "cb"); add2.setAttribute("operator", "arithmetic");
  add2.setAttribute("k2", "1"); add2.setAttribute("k3", "1");
  f.append(add1, add2);
  svg.append(f);
  el.style.setProperty("--bf", `url(#${id}) blur(var(--blur, 10px)) saturate(1.7) brightness(1.05)`);
  el.classList.add("refract");
  return { id, filter: f, feImage, disp, last: "" };
}

function update(el: HTMLElement) {
  const e = entries.get(el);
  if (!e) return;
  const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
  if (w < 40 || h < 40) return;
  const cs = getComputedStyle(el);
  const r = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, w / 2, h / 2);
  const key = `${w}x${h}x${r}`;
  if (key === e.last) return;
  e.last = key;
  const k = Math.max(1, Math.ceil(Math.max(w, h) / 700)); // 큰 요소는 낮은 해상도로 만든다
  const thick = Math.min(26, Math.min(w, h) / 2 - 1);
  const maxD = thick * 1.2;
  const url = buildMap(Math.ceil(w / k), Math.ceil(h / k), r / k, thick / k, maxD / k);
  const pad = 400;
  e.filter.setAttribute("x", String(-pad)); e.filter.setAttribute("y", String(-pad));
  e.filter.setAttribute("width", String(w + pad * 2)); e.filter.setAttribute("height", String(h + pad * 2));
  e.feImage.setAttribute("x", "0"); e.feImage.setAttribute("y", "0");
  e.feImage.setAttribute("width", String(w)); e.feImage.setAttribute("height", String(h));
  e.feImage.setAttribute("href", url);
  const scale = maxD * 2;
  [1 + DISPERSION, 1, 1 - DISPERSION].forEach((m, i) => e.disp[i].setAttribute("scale", (scale * m).toFixed(2)));
}

export function installLiquidGlass() {
  if (!supported()) return;
  svg = document.createElementNS(NS, "svg");
  svg.setAttribute("width", "0"); svg.setAttribute("height", "0");
  svg.setAttribute("aria-hidden", "true");
  svg.style.cssText = "position:absolute;width:0;height:0;pointer-events:none";
  document.body.append(svg);

  const ro = new ResizeObserver(list => {
    for (const it of list) {
      const el = it.target as HTMLElement, e = entries.get(el);
      if (!e) continue;
      cancelAnimationFrame(e.timer ?? 0);
      e.timer = requestAnimationFrame(() => update(el));
    }
  });
  const attach = (el: HTMLElement) => {
    if (entries.has(el) || el.hasAttribute("data-flat")) return;
    entries.set(el, create(el));
    ro.observe(el);
  };
  const scan = (root: ParentNode) => root.querySelectorAll<HTMLElement>(".glass").forEach(attach);
  scan(document);
  new MutationObserver(ms => {
    for (const m of ms) m.addedNodes.forEach(n => {
      if (n instanceof HTMLElement) { if (n.classList.contains("glass")) attach(n); scan(n); }
    });
    // 떨어져 나간 요소의 필터를 치운다
    svg.querySelectorAll("filter").forEach(f => {
      if (!document.querySelector(`[style*="#${f.id})"]`)) f.remove();
    });
  }).observe(document.body, { childList: true, subtree: true });
}
