// 식당 검색·이동시간·경로 프록시. 공개 서버 여러 곳에 순서대로(느리면 겹쳐서) 물어 보고, 결과는 캐시한다.
import type { Hono } from "hono";

const UA = "menu-random/2.0 (+https://baze.cloud)";
const OVERPASS = [
  "https://overpass.openstreetmap.fr/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];
const OSRM = ["https://router.project-osrm.org", "https://routing.openstreetmap.de/routed-car"];
// Nominatim 이용 규칙(초당 1건)을 지키려고 주소·좌표 조회는 줄을 세워 1.1초 간격으로 보낸다.
let nomChain: Promise<unknown> = Promise.resolve();
function nominatimQueued<T>(job: () => Promise<T>): Promise<T> {
  const run = nomChain.then(job, job);
  nomChain = run.then(() => new Promise(r => setTimeout(r, 1100)), () => new Promise(r => setTimeout(r, 1100)));
  return run;
}
const mem = new Map<string, { at: number; body: string }>();

// 실패하면 바로, 응답이 늦으면 staggerMs 뒤에 다음 서버도 동시에 시작한다. 먼저 성공한 것을 쓴다.
async function hedged<T>(urls: string[], staggerMs: number, timeoutMs: number, call: (url: string, signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctrl = new AbortController();
  const errors: string[] = [];
  return new Promise<T>((resolve, reject) => {
    let started = 0, failed = 0, done = false, timer: any = null;
    const next = () => {
      if (done || started >= urls.length) return;
      const url = urls[started++];
      const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(timeoutMs)]);
      clearTimeout(timer);
      if (started < urls.length) timer = setTimeout(next, staggerMs);
      call(url, signal).then(v => {
        if (done) return;
        done = true; clearTimeout(timer); ctrl.abort(); resolve(v);
      }, e => {
        errors.push(`${new URL(url).hostname}: ${(e as Error).message}`);
        if (done) return;
        if (++failed === urls.length) { clearTimeout(timer); reject(new Error(errors.join(" / "))); } else next();
      });
    };
    next();
  });
}

async function cached(key: string, ttlSec: number, build: () => Promise<string>): Promise<{ body: string; stale: boolean }> {
  const m = mem.get(key);
  if (m && Date.now() - m.at < ttlSec * 1000) return { body: m.body, stale: false };
  const req = new Request("https://cache.local/" + encodeURIComponent(key));
  const hit = await caches.default.match(req).catch(() => undefined);
  if (hit) { const body = await hit.text(); mem.set(key, { at: Date.now(), body }); return { body, stale: false }; }
  try {
    const body = await build();
    mem.set(key, { at: Date.now(), body });
    await caches.default.put(req, new Response(body, { headers: { "cache-control": `public, max-age=${ttlSec}` } })).catch(() => {});
    return { body, stale: false };
  } catch (e) {
    if (m) return { body: m.body, stale: true };
    throw e;
  }
}

const num = (v: string | undefined, lo: number, hi: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
};

type Place = { type: string; id: number; lat: number; lng: number; tags: Record<string, string> };

async function fromOverpass(lat: string, lng: string, r: number): Promise<Place[]> {
  const parts = ["restaurant", "fast_food", "cafe", "ice_cream", "food_court", "bar", "pub"].map(a => `nwr["amenity"="${a}"][name](around:${r},${lat},${lng});`).join("")
    + `nwr["shop"="bakery"][name](around:${r},${lat},${lng});`;
  const q = `[out:json][timeout:22];(${parts});out center tags 1500;`;
  return hedged(OVERPASS, 2500, 25000, async (url, signal) => {
    const res = await fetch(url, { method: "POST", signal, headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": UA, accept: "application/json" }, body: "data=" + encodeURIComponent(q) });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json() as { elements?: any[]; remark?: string };
    if (!Array.isArray(data.elements) || data.remark) throw new Error("불완전한 응답");
    return data.elements.map(e => ({ type: e.type, id: e.id, lat: e.lat ?? e.center?.lat, lng: e.lon ?? e.center?.lon, tags: e.tags ?? {} }));
  });
}

// Overpass 가 막힐 때의 빠른 대체. 주소는 건물 번호와 도로명이 모두 있을 때만 "확인된 주소"로 옮긴다.
async function fromNominatim(lat: number, lng: number, r: number): Promise<Place[]> {
  const dLat = r / 111000, dLng = r / (111000 * Math.cos(lat * Math.PI / 180));
  const box = `${(lng - dLng).toFixed(5)},${(lat + dLat).toFixed(5)},${(lng + dLng).toFixed(5)},${(lat - dLat).toFixed(5)}`;
  const mkBox = (x0: number, x1: number, y0: number, y1: number) => `${x0.toFixed(5)},${y1.toFixed(5)},${x1.toFixed(5)},${y0.toFixed(5)}`;
  const qs: [string, string][] = [["cafe", box], ["fast_food", box]];
  // 한 번에 40곳까지만 주므로 식당은 좌우 두 구역으로 나눠 묻는다(요청 수를 줄여 차단을 피한다).
  for (const [x0, x1] of [[lng - dLng, lng], [lng, lng + dLng]]) qs.push(["restaurant", mkBox(x0, x1, lat - dLat, lat + dLat)]);
  const settled = await Promise.allSettled(qs.map(async ([k, bx]) => {
    const res = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=40&bounded=1&viewbox=${bx}&addressdetails=1&extratags=1&namedetails=1&accept-language=ko&q=${encodeURIComponent(`[${k}]`)}`, { signal: AbortSignal.timeout(6000), headers: { "user-agent": UA } });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json() as any[];
  }));
  const lists = settled.flatMap(x => x.status === "fulfilled" ? [x.value] : []);
  const seen = new Set<number>(), out: Place[] = [];
  for (const x of lists.flat()) {
    if (seen.has(x.place_id) || !x.name) continue;
    seen.add(x.place_id);
    const tags: Record<string, string> = { ...(x.extratags ?? {}), amenity: x.type, name: x.name };
    if (x.namedetails?.["name:ko"]) tags["name:ko"] = x.namedetails["name:ko"];
    if (x.address?.house_number && x.address?.road) {
      tags["addr:housenumber"] = x.address.house_number;
      tags["addr:street"] = x.address.road;
      const gu = x.address.borough ?? x.address.city_district, city = x.address.city ?? x.address.province;
      if (city) tags["addr:city"] = city;
      if (gu) tags["addr:district"] = gu;
    }
    out.push({ type: x.osm_type, id: x.osm_id, lat: Number(x.lat), lng: Number(x.lon), tags });
  }
  if (!out.length) throw new Error("결과 없음");
  return out;
}

export function mountPlaces(app: Hono<any>) {
  app.get("/places", async c => {
    const lat = num(c.req.query("lat"), 33, 39), lng = num(c.req.query("lng"), 124, 132);
    const radius = num(c.req.query("radius"), 500, 30000);
    if (lat === null || lng === null || radius === null) return c.json({ error: "위치나 반경이 올바르지 않아요" }, 400);
    // 약 100m 격자로 묶어 같은 동네의 요청이 캐시를 함께 쓰게 한다.
    const gl = lat.toFixed(3), gn = lng.toFixed(3), r = Math.round(radius / 500) * 500;
    const key = `p3:${gl},${gn},${r}`;
    const pack = (elements: Place[], source: string) => JSON.stringify({ elements, source, radius: r, lat: Number(gl), lng: Number(gn) });
    const send = (body: string, extra = "") => c.body(body, 200, { "content-type": "application/json", "x-cache": extra });
    const m = mem.get(key);
    if (m && Date.now() - m.at < 6 * 3600 * 1000) return send(m.body, "hit");
    const hit = await caches.default.match(new Request("https://cache.local/" + encodeURIComponent(key))).catch(() => undefined);
    if (hit) { const body = await hit.text(); mem.set(key, { at: Date.now(), body }); return send(body, "hit"); }

    const store = async (body: string, ttl: number, k = key) => {
      mem.set(k, { at: Date.now() - (6 * 3600 - ttl) * 1000, body });
      await caches.default.put(new Request("https://cache.local/" + encodeURIComponent(k)), new Response(body, { headers: { "cache-control": `public, max-age=${ttl}` } })).catch(() => {});
    };
    const full = fromOverpass(gl, gn, r).then(async els => { const body = pack(els, "overpass"); await store(body, 6 * 3600); return body; });
    full.catch(e => console.error("[overpass]", (e as Error).message));
    const qk = "q:" + key, qm = mem.get(qk);
    const quick = (qm && Date.now() - qm.at < 15 * 60 * 1000 ? Promise.resolve(qm.body) : fromNominatim(Number(gl), Number(gn), r).then(els => { const body = pack(els, "nominatim"); mem.set(qk, { at: Date.now(), body }); return body; }));
    quick.catch(e => console.error("[nominatim]", (e as Error).message));
    try {
      // 정식 데이터가 짧게(2.5초) 안 오면 빠른 대체 결과를 먼저 보내고, 정식 데이터는 뒤에서 계속 받아 캐시에 둔다.
      const first = await Promise.race([full, new Promise<null>(res => setTimeout(() => res(null), 2500))]);
      if (first) return send(first, "overpass");
      const fb = await quick.catch(() => null);
      if (fb) { c.executionCtx.waitUntil(full.catch(() => {})); return send(fb, "fallback"); }
      const late = await Promise.race([full, new Promise<null>(res => setTimeout(() => res(null), 14000))]);
      if (late) return send(late, "overpass");
      throw new Error("timeout");
    } catch (e) {
      return c.json({ error: "지도 데이터 서버가 모두 바빠요. 잠시 뒤 다시 시도해 주세요." }, 503);
    }
  });

  app.get("/geocode", async c => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 120);
    if (q.length < 2) return c.json({ error: "주소를 두 글자 이상 입력해 주세요" }, 400);
    try {
      const { body } = await cached(`g2:${q}`, 7 * 86400, async () => {
        const seen = new Set<string>();
        const dedupe = (rs: { label: string; lat: number; lng: number }[]) => rs.filter(r => Number.isFinite(r.lat) && Number.isFinite(r.lng) && !seen.has(r.label) && seen.add(r.label));
        const viaNominatim = async () => {
          const res = await (() => fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=kr&accept-language=ko&addressdetails=1&q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(8000), headers: { "user-agent": UA } }))();
          if (!res.ok) throw new Error("HTTP " + res.status);
          return dedupe(((await res.json()) as any[]).map(x => {
            const a = x.address ?? {};
            const label = a.house_number && a.road ? [a.city ?? a.province, a.borough ?? a.city_district, a.road, a.house_number].filter(Boolean).join(" ") : String(x.display_name);
            return { label, lat: Number(x.lat), lng: Number(x.lon) };
          }));
        };
        const viaPhoton = async () => {
          const res = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&bbox=124,33,132,39`, { signal: AbortSignal.timeout(9000), headers: { "user-agent": UA } });
          if (!res.ok) throw new Error("HTTP " + res.status);
          return dedupe(((await res.json()) as { features: any[] }).features.map(f => {
            const p = f.properties ?? {};
            const label = p.street && p.housenumber ? [p.city ?? p.state, p.district, p.street, p.housenumber].filter(Boolean).join(" ") : [p.city ?? p.state, p.district, p.street, p.name].filter(Boolean).join(" ");
            return { label, lat: Number(f.geometry?.coordinates?.[1]), lng: Number(f.geometry?.coordinates?.[0]) };
          }));
        };
        const results = await hedged(["https://nominatim", "https://photon"], 1500, 9000, async k => { const r = k.includes("photon") ? await viaPhoton() : await viaNominatim(); if (!r.length) throw new Error("결과 없음"); return r; });
        return JSON.stringify({ results });
      });
      return c.body(body, 200, { "content-type": "application/json" });
    } catch (e) {
      console.error("[geocode]", (e as Error).message);
      return c.json({ error: "주소를 찾는 서버가 바빠요. 잠시 뒤 다시 시도해 주세요." }, 503);
    }
  });

  // 매장 자신의 OpenStreetMap 항목에 등록된 건물번호·도로명만 돌려준다.
  app.get("/address", async c => {
    const m = /^(node|way|relation)\/(\d{1,12})$/.exec(c.req.query("osm") ?? "");
    if (!m) return c.json({ error: "잘못된 요청이에요" }, 400);
    try {
      const { body } = await cached(`a:${m[0]}`, 7 * 86400, async () => {
        const res = await nominatimQueued(() => fetch(`https://nominatim.openstreetmap.org/lookup?format=jsonv2&addressdetails=1&accept-language=ko&osm_ids=${m[1][0].toUpperCase()}${m[2]}`, { signal: AbortSignal.timeout(8000), headers: { "user-agent": UA } }));
        if (!res.ok) throw new Error("HTTP " + res.status);
        const a = ((await res.json()) as any[])[0]?.address ?? {};
        const ok = a.house_number && a.road;
        const parts = ok ? [a.city ?? a.province, a.borough ?? a.city_district, a.road, a.house_number] : [];
        return JSON.stringify({ address: parts.filter(Boolean).join(" ") });
      });
      return c.body(body, 200, { "content-type": "application/json" });
    } catch (e) {
      console.error("[address]", (e as Error).message);
      return c.json({ address: "" });
    }
  });

  // 출발지에서 여러 후보까지의 자동차 이동시간을 한 번에 구한다. 후보는 "lat,lng;lat,lng" 로 최대 60곳.
  app.post("/eta", async c => {
    const body = await c.req.json().catch(() => null) as { from?: unknown; to?: unknown } | null;
    const ok = (p: unknown): p is [number, number] => Array.isArray(p) && p.length === 2 && p.every(v => typeof v === "number" && Number.isFinite(v));
    const from = body?.from, to = Array.isArray(body?.to) ? (body!.to as unknown[]).slice(0, 60) : [];
    if (!ok(from) || !to.length || !to.every(ok)) return c.json({ error: "출발지나 후보 위치를 읽지 못했어요. 다시 시도해 주세요." }, 400);
    const coords = [[from[1], from[0]], ...to.map(p => [p[1], p[0]])].map(p => p[0].toFixed(5) + "," + p[1].toFixed(5)).join(";");
    try {
      const durations = await hedged(OSRM, 2500, 10000, async (base, signal) => {
        const res = await fetch(`${base}/table/v1/driving/${coords}?sources=0&annotations=duration,distance`, { signal, headers: { "user-agent": UA } });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const d = await res.json() as { code: string; durations?: (number | null)[][]; distances?: (number | null)[][] };
        if (d.code !== "Ok" || !d.durations) throw new Error(d.code);
        return { duration: d.durations[0].slice(1), distance: d.distances?.[0].slice(1) ?? [] };
      });
      return c.json(durations);
    } catch (e) {
      console.error("[eta]", (e as Error).message);
      return c.json({ error: "이동시간을 계산하지 못했어요" }, 503);
    }
  });

  app.get("/route", async c => {
    const from = (c.req.query("from") ?? "").split(",").map(Number), to = (c.req.query("to") ?? "").split(",").map(Number);
    if ([from, to].some(p => p.length !== 2 || !p.every(Number.isFinite))) return c.json({ error: "좌표가 올바르지 않아요" }, 400);
    const path = `${from[1].toFixed(5)},${from[0].toFixed(5)};${to[1].toFixed(5)},${to[0].toFixed(5)}`;
    try {
      const { body } = await cached(`r:${path}`, 3600, () =>
        hedged(OSRM, 2500, 10000, async (base, signal) => {
          const res = await fetch(`${base}/route/v1/driving/${path}?overview=full&geometries=geojson`, { signal, headers: { "user-agent": UA } });
          if (!res.ok) throw new Error("HTTP " + res.status);
          const d = await res.json() as { code: string; routes?: { duration: number; distance: number; geometry: unknown }[] };
          if (d.code !== "Ok" || !d.routes?.[0]) throw new Error(d.code);
          const r = d.routes[0];
          return JSON.stringify({ duration: r.duration, distance: r.distance, geometry: r.geometry });
        }));
      return c.body(body, 200, { "content-type": "application/json" });
    } catch (e) {
      console.error("[route]", (e as Error).message);
      return c.json({ error: "경로를 불러오지 못했어요" }, 503);
    }
  });
}
