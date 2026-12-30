import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Settings } from "lucide-react";
import MapView, { type RouteInfo } from "../components/MapView";
import {
  CATEGORIES, DEFAULT_POS, naverUrl, type Place, type Pos,
  directNaver, getJson, haversine, hasBranch, isChain, matchesCategory, placeKey, shuffle, storeAddress, storeName,
} from "../lib/places";
import { useGlass, useTheme, type ThemeMode } from "../lib/theme";

type PlacesRes = { elements: Place[]; source: string };
type Result = { place: Place; minutes: number; km: number; route: RouteInfo | null };

const CUISINE_KO: Record<string, string> = {
  korean: "한식", japanese: "일식", chinese: "중식", italian: "이탈리안", pizza: "피자", burger: "버거", chicken: "치킨", sushi: "초밥", ramen: "라멘",
  vietnamese: "베트남", thai: "태국", mexican: "멕시코", indian: "인도", american: "미국식", french: "프랑스식", steak_house: "스테이크", noodle: "면 요리",
  coffee_shop: "커피", ice_cream: "아이스크림", dessert: "디저트", sandwich: "샌드위치", seafood: "해산물", barbecue: "바비큐", bunsik: "분식", regional: "향토 음식",
};
// 공개 경로 서버는 신호·정체 없이 계산해 실제보다 짧다. 도심 주행 기준으로 1.7배 + 2분을 더하고 5분 단위로 올림해 예상한다.
const realistic = (sec: number) => Math.ceil((sec * 1.7 + 120) / 300) * 300;
const QUICK_RADIUS = 6000;
const radiusFor = (min: number) => Math.min(30000, Math.max(2500, min * 500));

export default function Home() {
  const { mode, setMode } = useTheme();
  const { glass, setGlass } = useGlass();
  const [pos, setPosState] = useState<Pos>(() => {
    try { const v = JSON.parse(localStorage.getItem("menu-start") || "null"); if (v && Number.isFinite(v.lat) && Number.isFinite(v.lng) && v.label) return { ...v, isDefault: false } as Pos; } catch { /* 저장값 없음 */ }
    return DEFAULT_POS;
  });
  const setPos = (p: Pos) => {
    try { if (p.isDefault || p.label.startsWith("현재 위치")) localStorage.removeItem("menu-start"); else localStorage.setItem("menu-start", JSON.stringify(p)); } catch { /* 저장 불가 */ }
    setPosState(p);
  };
  const [minutes, setMinutes] = useState(30);
  const [category, setCategory] = useState<string[]>([]);
  const [noChain, setNoChain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [settings, setSettings] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(true);
  const [uiOn, setUiOn] = useState(true);
  const idle = useRef<number>(0);
  const fine = useRef(typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches);
  const hideUi = useCallback((zoom: boolean) => {
    setUiOn(false);
    clearTimeout(idle.current);
    idle.current = window.setTimeout(() => setUiOn(true), zoom ? 700 : 300);
  }, []);
  const wake = useCallback(() => { clearTimeout(idle.current); setUiOn(true); }, []);
  useEffect(() => {
    if (!fine.current) return;
    const move = (e: PointerEvent) => {
      const t = e.target as Element | null;
      const edge = 36, edgeX = 108;
      const onUi = !!t?.closest?.(".top, .ui-fade, .pop");
      if (onUi || e.clientX < edgeX || e.clientY < edge || e.clientX > innerWidth - edgeX || e.clientY > innerHeight - edge) wake();
    };
    document.addEventListener("pointermove", move);
    return () => { document.removeEventListener("pointermove", move); clearTimeout(idle.current); };
  }, [wake]);
  const [locating, setLocating] = useState(false);
  const [addrText, setAddrText] = useState("");
  const [cands, setCands] = useState<{ label: string; lat: number; lng: number }[]>([]);
  const [addrMsg, setAddrMsg] = useState("");
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!settings) return;
    const down = (e: PointerEvent) => { const t = e.target as Element; if (!popRef.current?.contains(t) && !t.closest?.(".iconbtn")) setSettings(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setSettings(false); };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("keydown", key); };
  }, [settings]);

  async function findAddress(e: { preventDefault(): void }) {
    e.preventDefault();
    if (addrText.trim().length < 2) { setAddrMsg("주소를 두 글자 이상 입력해 주세요."); return; }
    setSearching(true); setAddrMsg(""); setCands([]);
    try {
      const r = await getJson<{ results: { label: string; lat: number; lng: number }[] }>(`/api/geocode?q=${encodeURIComponent(addrText.trim())}`, undefined, 3);
      if (!r.results.length) setAddrMsg("그 주소를 찾지 못했어요. 도로명과 번호를 함께 적어 보세요.");
      setCands(r.results);
    } catch (err) { setAddrMsg((err as Error).message); }
    setSearching(false);
  }

  const places = useRef(new Map<string, Promise<PlacesRes>>());
  const pool = useRef<{ sig: string; list: { place: Place; seconds: number; meters: number }[] }>({ sig: "", list: [] });
  const recent = useRef<string[]>([]);
  const run = useRef(0);
  const abort = useRef<AbortController | null>(null);

  const loadPlaces = useCallback((p: Pos, radius: number) => {
    const key = `${p.lat.toFixed(3)},${p.lng.toFixed(3)},${Math.round(radius / 500)}`;
    let hit = places.current.get(key);
    if (!hit) {
      hit = getJson<PlacesRes>(`/api/places?lat=${p.lat}&lng=${p.lng}&radius=${radius}`, undefined, 3);
      hit.catch(() => places.current.delete(key));
      places.current.set(key, hit);
    }
    return hit;
  }, []);

  // 위치가 정해지면 바로 주변 식당을 미리 받아 두어 첫 추천이 기다리지 않게 한다.
  useEffect(() => {
    const t = setTimeout(() => { loadPlaces(pos, Math.min(radiusFor(minutes), QUICK_RADIUS)).catch(() => {}); }, 400);
    return () => clearTimeout(t);
  }, [pos, minutes, loadPlaces]);

  // 이미 위치 권한을 허용해 둔 브라우저라면 조용히 현재 위치로 시작한다.
  useEffect(() => {
    navigator.permissions?.query({ name: "geolocation" as PermissionName }).then(s => { if (s.state === "granted") locate(true); }).catch(() => {});
  }, []);

  const reset = useCallback(() => {
    run.current++;
    abort.current?.abort();
    setBusy(false);
    setResult(null);
    setStatus("");
  }, []);

  function locate(silent = false) {
    if (!navigator.geolocation) { setStatus("이 브라우저는 위치 확인을 지원하지 않아요. 기본 주소로 검색해요."); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      p => {
        setLocating(false);
        setPos({ lat: p.coords.latitude, lng: p.coords.longitude, label: `현재 위치 (정확도 약 ${Math.round(p.coords.accuracy)}m)`, isDefault: false });
        pool.current = { sig: "", list: [] };
        if (!silent) reset();
      },
      () => {
        setLocating(false);
        if (!silent) setStatus("위치를 확인하지 못했어요. 기본 주소로 검색해요.");
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 },
    );
  }

  async function recommend() {
    if (busy) return;
    const token = ++run.current;
    const ctrl = new AbortController();
    abort.current = ctrl;
    const alive = () => token === run.current;
    setBusy(true);
    const maxSec = minutes * 60;
    const sig = [pos.lat, pos.lng, minutes, [...category].sort().join(","), noChain].join("|");
    try {
      let pick: { place: Place; seconds: number; meters: number } | undefined;
      if (pool.current.sig === sig) pick = pool.current.list.shift();

      if (!pick) {
        const full = radiusFor(minutes);
        const radii = full > QUICK_RADIUS ? [QUICK_RADIUS, full] : [full];
        for (const radius of radii) {
          setStatus(radius === full && radii.length > 1 ? `조금 더 넓게 찾는 중… 반경 ${(radius / 1000).toFixed(1)}km` : "주변 식당을 찾는 중…");
          const data = await loadPlaces(pos, radius);
          if (!alive()) return;
          const all = shuffle(data.elements.filter(p =>
            Number.isFinite(p.lat) && Number.isFinite(p.lng) &&
            haversine(pos, p) <= Math.min(radius, full) &&
            matchesCategory(p.tags, category) &&
            (!noChain || !isChain(p.tags)) &&
            (!isChain(p.tags) || hasBranch(p.tags)),
          ));
          // 후보가 10곳도 안 되면 반경을 넓혀 다시 찾고, 많으면 최대 100곳까지 이동시간을 확인한다.
          if (all.length < 10 && radius !== radii[radii.length - 1]) continue;
          const cands = all.slice(0, 100);
          if (!cands.length) continue;
          setStatus(`${category.length ? "고른 종류" : "주변"}에서 후보 ${cands.length}곳의 이동시간을 확인하는 중…`);
          const chunks: Place[][] = [];
          for (let i = 0; i < cands.length; i += 50) chunks.push(cands.slice(i, i + 50));
          const parts = await Promise.all(chunks.map(ch => getJson<{ duration: (number | null)[]; distance: (number | null)[] }>(
            "/api/eta", ctrl.signal, 2, { from: [pos.lat, pos.lng], to: ch.map(p => [p.lat, p.lng]) })));
          const eta = { duration: parts.flatMap(x => x.duration), distance: parts.flatMap(x => x.distance) };
          if (!alive()) return;
          const ok = cands.map((place, i) => ({ place, seconds: realistic(eta.duration[i] ?? Infinity), meters: eta.distance[i] ?? 0 })).filter(x => x.seconds <= maxSec);
          const fresh = ok.filter(x => !recent.current.includes(placeKey(x.place)));
          const list = fresh.length ? fresh : ok;
          if (list.length) { pick = list[0]; pool.current = { sig, list: list.slice(1) }; break; }
        }
      }
      if (!pick) throw new Error("조건에 맞는 식당을 찾지 못했어요. 시간을 늘리거나 음식 종류를 바꿔 보세요.");

      recent.current = [placeKey(pick.place), ...recent.current].slice(0, 12);
      setStatus("경로를 그리는 중…");
      const route = await getJson<{ duration: number; distance: number; geometry: RouteInfo["geometry"] }>(
        `/api/route?from=${pos.lat},${pos.lng}&to=${pick.place.lat},${pick.place.lng}`, ctrl.signal, 2).catch(() => null);
      if (!alive()) return;
      setResult({
        place: pick.place,
        minutes: Math.max(1, Math.round((route ? realistic(route.duration) : pick.seconds) / 60)),
        km: (route?.distance ?? pick.meters) / 1000,
        route: route ? { geometry: route.geometry } : { geometry: null },
      });
      setStatus(route ? "" : "경로선은 불러오지 못해 직선으로 표시했어요.");
      if (matchMedia("(max-width: 900px)").matches) setOpen(false);
      wake();
    } catch (e) {
      if (alive()) setStatus((e as Error).name === "AbortError" ? "검색을 취소했어요." : (e as Error).message);
    } finally {
      if (alive()) setBusy(false);
    }
  }

  const dest = useMemo(() => result ? { lat: result.place.lat, lng: result.place.lng, name: storeName(result.place.tags) } : null, [result]);
  const tileTrouble = useCallback(() => setStatus(s => s || "기본 지도 서버가 느려 다른 지도 서버로 바꿨어요."), []);

  return (
    <div className={`shell ${uiOn ? "" : "ui-off"}`}>
      <div className="mapfull" aria-hidden={false}>
        <MapView origin={pos} dest={dest} route={result?.route ?? null} onTileTrouble={tileTrouble} onInteract={hideUi} />
      </div>
      <div className="top">
        <header className="topbar glass">
          <h1>메뉴랜덤</h1>
          <p className="tagline">오늘 뭐 먹지? 가까운 실제 식당 중에서 골라 드려요.</p>
          <div className="spacer" />
          <button className="btn iconbtn" onClick={() => setSettings(v => !v)} aria-label="설정" aria-haspopup="dialog" aria-expanded={settings} title="설정"><Settings size={20} aria-hidden /></button>
        </header>
        {settings && (
          <div className="pop glass" role="dialog" aria-label="설정" ref={popRef}>
            <h2>설정</h2>
            <div>
              <span className="label" id="thl">화면 모드</span>
              <div className="seg" role="group" aria-labelledby="thl" style={{ marginTop: 10 }}>
                {([["light", "라이트"], ["dark", "다크"], ["system", "시스템"]] as [ThemeMode, string][]).map(([m, label]) => (
                  <button key={m} className={mode === m ? "on" : ""} aria-pressed={mode === m} onClick={() => setMode(m)}>{label}</button>
                ))}
              </div>
            </div>
            <div>
              <div className="line"><label htmlFor="glass">Liquid Glass 설정</label><output style={{ fontSize: 18 }}>{glass}%</output></div>
              <input id="glass" type="range" min={0} max={100} value={glass} onChange={e => setGlass(Number(e.target.value))} />
              <div className="ticks"><span>Solid</span><span>Liquid</span></div>
            </div>
            <div>
              <span className="label">출발 주소</span>
              <p className="where">{pos.label}</p>
              <div className="btnrow">
                <button className="btn small" onClick={() => { setPos(DEFAULT_POS); reset(); setCands([]); setAddrMsg(""); }}>기본 주소로 되돌리기</button>
                <button className="btn small" onClick={() => locate()} disabled={locating}>{locating ? "확인 중…" : "현재 위치 사용"}</button>
              </div>
              <form className="addr" onSubmit={findAddress}>
                <input type="text" value={addrText} onChange={e => setAddrText(e.target.value)} placeholder="예: 서울 송파구 위례송파로 80" aria-label="출발 주소 입력" />
                <button className="btn small" type="submit" disabled={searching}>{searching ? "찾는 중…" : "찾기"}</button>
              </form>
              {addrMsg && <p className="note">{addrMsg}</p>}
              {cands.length > 0 && (
                <ul className="cands">
                  {cands.map(c => <li key={c.label + c.lat}><button onClick={() => { setPos({ lat: c.lat, lng: c.lng, label: c.label, isDefault: false }); reset(); setCands([]); setAddrMsg("출발 주소를 바꿨어요."); }}>{c.label}</button></li>)}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>

      <main className="stage" ref={stageRef}>
        <aside className={`panel glass ui-fade ${open ? "" : "collapsed"}`} aria-label="추천 조건">
          <button className="sheet-toggle" onClick={() => setOpen(v => !v)} aria-expanded={open}>{open ? "조건 접기 ▾" : "조건 펼치기 ▴"}</button>
          <div className="scroll">
          <section>
            <div className="line mhide"><label htmlFor="minutes">최대 이동시간</label><output>{minutes === 60 ? "1시간" : `${minutes}분`}</output></div>
            <div className="sl">
              <span className="bubble" style={{ left: `calc(${((minutes - 5) / 55) * 100}% + ${8 - ((minutes - 5) / 55) * 16}px)` }}>{minutes === 60 ? "1시간" : `${minutes}분`}</span>
              <input id="minutes" aria-label="최대 이동시간" type="range" min={5} max={60} step={1} value={minutes} onChange={e => { setMinutes(Number(e.target.value)); }} />
            </div>
            <div className="ticks"><span>5분</span><span>30분</span><span>1시간</span></div>
            <p className="note">자동차 기준 예상 시간이에요. 신호·혼잡을 감안해 보정했지만 실시간 교통은 반영하지 않아요.</p>
          </section>
          <section>
            <span className="label" id="catlabel">음식 종류 <span className="muted">(여러 개 선택 가능)</span></span>
            <div className="chips" role="group" aria-labelledby="catlabel">
              <button className={`chip ${category.length === 0 ? "on" : ""}`} aria-pressed={category.length === 0} onClick={() => setCategory([])}>전체</button>
              {CATEGORIES.map(c => {
                const on = category.includes(c);
                return <button key={c} className={`chip ${on ? "on" : ""}`} aria-pressed={on} onClick={() => { setCategory(on ? category.filter(x => x !== c) : [...category, c]); }}>{c}</button>;
              })}
            </div>
          </section>
          <section>
            <label className="check"><input type="checkbox" checked={noChain} onChange={e => { setNoChain(e.target.checked); }} /> 프랜차이즈 제외</label>
            <p className="note">프랜차이즈는 지점명이 확인된 곳만 추천해요.</p>
          </section>
          <div className="cta">
            <button className="btn primary big" onClick={recommend} disabled={busy}>{busy ? "찾는 중…" : result ? "다시 추천" : "랜덤 추천"}</button>
            {busy && <button className="btn" onClick={() => { reset(); setStatus("검색을 취소했어요."); }}>취소</button>}
          </div>
          <p className="status" role="status" aria-live="polite">{status}</p>
          </div>
        </aside>

        <div className="badge glass ui-fade">{result ? `약 ${result.minutes}분 · ${result.km.toFixed(1)}km` : "출발 위치"}</div>

        <section className={`result glass ui-fade ${result ? "has" : ""}`} aria-live="polite">
          {result ? <ResultCard r={result} /> : (
            <div className="empty">
              <strong>{busy ? "찾고 있어요" : "아직 추천이 없어요"}</strong>
              <p>{busy ? status : "조건을 고르고 ‘랜덤 추천’을 눌러 보세요."}</p>
            </div>
          )}
        </section>
      </main>

    </div>
  );
}

function ResultCard({ r }: { r: Result }) {
  const t = r.place.tags;
  const name = storeName(t);
  const tagged = storeAddress(t);
  const [looked, setLooked] = useState<string | null>(null);
  useEffect(() => {
    setLooked(null);
    if (tagged) return;
    const ctrl = new AbortController();
    getJson<{ address: string }>(`/api/address?osm=${r.place.type}/${r.place.id}`, ctrl.signal, 2).then(a => setLooked(a.address || ""), () => setLooked(""));
    return () => ctrl.abort();
  }, [r.place, tagged]);
  const address = tagged || looked || "";
  const q = encodeURIComponent(name);
  const naver = directNaver(t);
  const osmType = r.place.type === "node" || r.place.type === "way" || r.place.type === "relation" ? r.place.type : "node";
  return (
    <article className="card">
      <p className="kicker">오늘의 추천</p>
      <h2>{name}</h2>
      <p className="eta">차량 약 {r.minutes}분 · {r.km.toFixed(1)}km<span className="eta-addr"> · {address || (looked === null ? "주소 확인 중…" : "등록된 주소 없음")}</span></p>
      <dl className="facts">
        <dt>주소</dt>
        <dd>{address || (looked === null ? <span className="muted">주소 확인 중…</span> : <span className="muted">지도에 등록된 주소가 없어요</span>)}</dd>
        <dt>종류</dt>
        <dd>{[t.amenity === "cafe" ? "카페" : "", t.cuisine?.split(";").map(c => CUISINE_KO[c.trim()] ?? c.trim()).join(", ")].filter(Boolean).join(" · ") || <span className="muted">정보 없음</span>}</dd>
      </dl>
      <div className="links">
        <a className="btn" href={`https://www.google.com/maps/search/?api=1&query=${q}`} target="_blank" rel="noopener noreferrer">구글지도에서 검색</a>
        <a className="btn" href={naver ?? naverUrl(name, "", r.place)} target="_blank" rel="noopener noreferrer">네이버지도에서 보기</a>
        <a className="btn" href={`https://www.openstreetmap.org/${osmType}/${r.place.id}`} target="_blank" rel="noopener noreferrer">등록된 위치 보기</a>
      </div>
      <p className="foot">이름·주소는 OpenStreetMap에 등록된 정보만 보여 줘요. 영업 여부와 메뉴는 지도 앱에서 확인해 주세요.</p>
    </article>
  );
}
