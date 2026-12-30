import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Pos } from "../lib/places";

export type RouteInfo = { geometry: { type: "LineString"; coordinates: [number, number][] } | null };
type Props = { origin: Pos; dest: { lat: number; lng: number; name: string } | null; route: RouteInfo | null; onTileTrouble: () => void; onInteract?: (zoom: boolean) => void };

const dot = (cls: string) => L.divIcon({ className: "", html: `<span class="pin ${cls}"></span>`, iconSize: [22, 22], iconAnchor: [11, 11] });

export default function MapView({ origin, dest, route, onTileTrouble, onInteract }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const trouble = useRef(onTileTrouble);
  trouble.current = onTileTrouble;
  const interact = useRef(onInteract);
  interact.current = onInteract;

  useEffect(() => {
    if (!el.current) return;
    const m = L.map(el.current, { zoomControl: false, attributionControl: false }).setView([origin.lat, origin.lng], 14);
    const osm = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(m);
    const carto = L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png", { maxZoom: 19, subdomains: "abcd", attribution: '© OpenStreetMap · © <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>' });
    let errors = 0;
    osm.on("tileerror", () => {
      if (++errors === 4) { m.removeLayer(osm); carto.addTo(m); trouble.current(); }
    });
    L.control.zoom({ position: "bottomright", zoomInTitle: "확대", zoomOutTitle: "축소" }).addTo(m);
    const pan = () => interact.current?.(false);
    const zoom = () => interact.current?.(true);
    m.on("dragstart", pan);
    m.on("drag", pan);
    el.current.addEventListener("touchmove", e => (e.touches.length > 1 ? zoom() : pan()), { passive: true });
    el.current.addEventListener("wheel", zoom, { passive: true });
    el.current.querySelector(".leaflet-control-zoom")?.addEventListener("click", zoom);
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el.current);
    return () => { ro.disconnect(); m.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    const m = map.current, g = layer.current;
    if (!m || !g) return;
    g.clearLayers();
    L.marker([origin.lat, origin.lng], { icon: dot("pin-origin"), title: "출발 위치" }).addTo(g);
    if (!dest) { m.setView([origin.lat, origin.lng], 14); if (window.innerWidth > 900) m.panBy([-30, 0], { animate: false }); return; }
    const d = L.marker([dest.lat, dest.lng], { icon: dot("pin-dest"), title: dest.name }).addTo(g);
    d.bindTooltip(dest.name, { direction: "top", offset: [0, -10] });
    const pts: L.LatLngExpression[] = route?.geometry ? route.geometry.coordinates.map(([x, y]) => [y, x] as [number, number]) : [[origin.lat, origin.lng], [dest.lat, dest.lng]];
    const solid = !!route?.geometry;
    L.polyline(pts, { weight: solid ? 13 : 8, color: "#F3EEE4", opacity: 0.9, lineCap: "round", lineJoin: "round", interactive: false }).addTo(g);
    const line = L.polyline(pts, { className: "route-line", weight: solid ? 9 : 5, lineCap: "round", lineJoin: "round", dashArray: solid ? undefined : "2 10", interactive: false }).addTo(g);
    const wide = window.innerWidth > 900;
    m.fitBounds(line.getBounds(), wide ? { paddingTopLeft: [380, 110], paddingBottomRight: [400, 60], maxZoom: 16 } : { paddingTopLeft: [30, 190], paddingBottomRight: [30, window.innerHeight * 0.5], maxZoom: 16 });

    // 선 위에 일정한 간격(화면 기준 약 64px)으로 진행 방향 화살표를 올린다. 확대·축소 때마다 다시 그린다.
    const arrows = L.layerGroup().addTo(g);
    const draw = () => {
      arrows.clearLayers();
      if (!solid) return;
      const px = pts.map(p => m.latLngToLayerPoint(p as L.LatLngTuple));
      const gap = 64;
      let carry = gap / 2;
      for (let i = 1; i < px.length; i++) {
        const a = px[i - 1], b = px[i], len = a.distanceTo(b);
        if (!len) continue;
        const deg = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
        let d = carry;
        while (d <= len) {
          const at = m.layerPointToLatLng(L.point(a.x + (b.x - a.x) * d / len, a.y + (b.y - a.y) * d / len));
          L.marker(at, { interactive: false, keyboard: false, icon: L.divIcon({ className: "", iconSize: [18, 18], iconAnchor: [9, 9], html: `<svg class="arrow" width="18" height="18" viewBox="0 0 16 16" style="transform:rotate(${deg.toFixed(0)}deg)"><path d="M4 3l7 5-7 5 2-5z" fill="#fff"/></svg>` }) }).addTo(arrows);
          d += gap;
        }
        carry = d - len;
      }
    };
    draw();
    m.on("zoomend", draw);
    return () => { m.off("zoomend", draw); };
  }, [origin, dest, route]);

  return (
    <>
      <div ref={el} className="map" role="region" aria-label="자동차 이동 경로 지도" />
      <p className="credit">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> 기여자 · <a href="https://leafletjs.com" target="_blank" rel="noopener noreferrer">Leaflet</a></p>
    </>
  );
}
