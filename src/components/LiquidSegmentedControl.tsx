import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

type Option<T extends string> = readonly [T, string];

type Props<T extends string> = {
  options: readonly Option<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabelledBy?: string;
  style?: React.CSSProperties;
};

type Slot = { left: number; width: number };

const SPRING_STIFFNESS = 340;
const SPRING_DAMPING = 28;
const DRAG_FOLLOW_RATE = 26;

export default function LiquidSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabelledBy,
  style,
}: Props<T>) {
  const trackRef = useRef<HTMLDivElement>(null);
  const lensRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const slotsRef = useRef<Slot[]>([]);

  const [dragging, setDragging] = useState(false);
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [ready, setReady] = useState(false);

  // Spring physics state kept in refs for silky 60fps animation without React re-renders
  const animRef = useRef<{
    x: number;
    vx: number;
    w: number;
    vw: number;
    targetX: number;
    targetW: number;
    stretch: number;
    raf: number;
    lastTime: number;
  }>({ x: 0, vx: 0, w: 0, vw: 0, targetX: 0, targetW: 0, stretch: 0, raf: 0, lastTime: 0 });

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    pointerId: number;
    startClientX: number;
    grabOffsetX: number;
    lastClientX: number;
    lastTime: number;
    velocityX: number;
    currentIdx: number;
  }>({
    active: false,
    moved: false,
    pointerId: -1,
    startClientX: 0,
    grabOffsetX: 0,
    lastClientX: 0,
    lastTime: 0,
    velocityX: 0,
    currentIdx: 0,
  });

  const activeIndex = Math.max(0, options.findIndex(([v]) => v === value));
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const visualIndex = previewIdx ?? activeIndex;

  const applyLensTransform = useCallback((x: number, w: number, stretch: number, lifted: boolean) => {
    const lens = lensRef.current;
    if (!lens) return;
    // Volume-preserving liquid jelly deformation (Apple iOS 26 Liquid Glass lens)
    const clampedStretch = Math.min(0.18, Math.max(-0.08, stretch));
    const lift = lifted ? 1.055 : 1;
    const scaleX = lift * (1 + clampedStretch);
    const scaleY = lift / Math.sqrt(Math.max(0.78, 1 + clampedStretch * 0.85));
    const glareAngle = 135 + Math.max(-42, Math.min(42, animRef.current.vx * 0.045));

    lens.style.width = `${w.toFixed(2)}px`;
    lens.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) scale(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)})`;
    lens.style.setProperty("--glare-angle", `${glareAngle.toFixed(1)}deg`);
  }, []);

  const stopSpring = useCallback(() => {
    if (animRef.current.raf) {
      cancelAnimationFrame(animRef.current.raf);
      animRef.current.raf = 0;
    }
  }, []);

  const startLoop = useCallback(() => {
    stopSpring();
    animRef.current.lastTime = performance.now();

    const step = (now: number) => {
      const st = animRef.current;
      const dt = Math.min(0.032, Math.max(0.001, (now - st.lastTime) / 1000));
      st.lastTime = now;

      if (dragRef.current.active) {
        // Silky exponential smoothing while dragging (no raw pointer teleport/jitter)
        const follow = 1 - Math.exp(-DRAG_FOLLOW_RATE * dt);
        const prevX = st.x;
        st.x += (st.targetX - st.x) * follow;
        st.w += (st.targetW - st.w) * follow;
        st.vx = (st.x - prevX) / dt;
        const targetStretch = Math.min(0.16, Math.abs(st.vx) * 0.00022);
        st.stretch += (targetStretch - st.stretch) * Math.min(1, dt * 16);
        applyLensTransform(st.x, st.w, st.stretch, true);
        st.raf = requestAnimationFrame(step);
        return;
      }

      // Damped harmonic oscillator for snap & click glide
      const ax = (st.targetX - st.x) * SPRING_STIFFNESS - st.vx * SPRING_DAMPING;
      st.vx += ax * dt;
      st.x += st.vx * dt;

      const aw = (st.targetW - st.w) * SPRING_STIFFNESS - st.vw * SPRING_DAMPING;
      st.vw += aw * dt;
      st.w += st.vw * dt;

      const targetStretch = Math.min(0.15, Math.abs(st.vx) * 0.00022);
      st.stretch += (targetStretch - st.stretch) * Math.min(1, dt * 16);

      applyLensTransform(st.x, st.w, st.stretch, false);

      const settled =
        Math.abs(st.targetX - st.x) < 0.12 &&
        Math.abs(st.vx) < 0.8 &&
        Math.abs(st.targetW - st.w) < 0.12 &&
        Math.abs(st.stretch) < 0.002;

      if (settled) {
        st.x = st.targetX;
        st.w = st.targetW;
        st.vx = 0;
        st.vw = 0;
        st.stretch = 0;
        applyLensTransform(st.x, st.w, 0, false);
        st.raf = 0;
        return;
      }

      st.raf = requestAnimationFrame(step);
    };

    animRef.current.raf = requestAnimationFrame(step);
  }, [applyLensTransform, stopSpring]);

  // Measure button coordinates relative to the track's padding box (inside the 1px border)
  // so .seg-lens aligns symmetrically on all 4 sides.
  const measureSlots = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const tr = track.getBoundingClientRect();
    const originX = tr.left + track.clientLeft;
    slotsRef.current = options.map((_, i) => {
      const btn = btnRefs.current[i];
      if (!btn) return { left: 0, width: 0 };
      const br = btn.getBoundingClientRect();
      return { left: br.left - originX, width: br.width };
    });
  }, [options]);

  useLayoutEffect(() => {
    measureSlots();
    const slot = slotsRef.current[activeIndex];
    if (!slot || slot.width <= 0) return;

    const st = animRef.current;
    if (!ready) {
      st.x = slot.left;
      st.w = slot.width;
      st.targetX = slot.left;
      st.targetW = slot.width;
      applyLensTransform(st.x, st.w, 0, false);
      setReady(true);
    } else if (!dragRef.current.active) {
      st.targetX = slot.left;
      st.targetW = slot.width;
      startLoop();
    }
  }, [activeIndex, ready, measureSlots, applyLensTransform, startLoop]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const ro = new ResizeObserver(() => {
      measureSlots();
      const slot = slotsRef.current[activeIndexRef.current];
      if (slot && !dragRef.current.active) {
        animRef.current.x = slot.left;
        animRef.current.w = slot.width;
        animRef.current.targetX = slot.left;
        animRef.current.targetW = slot.width;
        applyLensTransform(slot.left, slot.width, 0, false);
      }
    });
    ro.observe(track);
    return () => {
      ro.disconnect();
      stopSpring();
    };
  }, [measureSlots, applyLensTransform, stopSpring]);

  const findNearestIndex = (centerX: number): number => {
    const slots = slotsRef.current;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < slots.length; i++) {
      const c = slots[i].left + slots[i].width * 0.5;
      const dist = Math.abs(centerX - c);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    }
    return best;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (e.pointerType === "mouse") e.preventDefault();
    measureSlots();
    const track = trackRef.current;
    const slots = slotsRef.current;
    if (!track || !slots.length) return;

    const tr = track.getBoundingClientRect();
    const localX = e.clientX - (tr.left + track.clientLeft);
    const st = animRef.current;

    const insideLens = localX >= st.x && localX <= st.x + st.w;
    const hitIdx = findNearestIndex(localX);
    const targetSlot = slots[hitIdx];

    e.currentTarget.setPointerCapture(e.pointerId);

    dragRef.current = {
      active: true,
      moved: false,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      grabOffsetX: insideLens ? localX - st.x : targetSlot.width * 0.5,
      lastClientX: e.clientX,
      lastTime: performance.now(),
      velocityX: 0,
      currentIdx: hitIdx,
    };

    st.targetX = insideLens ? st.x : targetSlot.left;
    st.targetW = targetSlot.width;
    setPreviewIdx(hitIdx);
    setDragging(true);
    startLoop();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const dg = dragRef.current;
    if (!dg.active || dg.pointerId !== e.pointerId) return;

    const track = trackRef.current;
    const slots = slotsRef.current;
    if (!track || !slots.length) return;

    if (Math.abs(e.clientX - dg.startClientX) > 3) dg.moved = true;

    const now = performance.now();
    const dt = Math.max(0.004, (now - dg.lastTime) / 1000);
    const instVx = (e.clientX - dg.lastClientX) / dt;
    dg.velocityX = dg.velocityX * 0.6 + instVx * 0.4;
    dg.lastClientX = e.clientX;
    dg.lastTime = now;

    const tr = track.getBoundingClientRect();
    const localX = e.clientX - (tr.left + track.clientLeft);

    const minX = slots[0].left;
    const lastSlot = slots[slots.length - 1];
    const maxRight = lastSlot.left + lastSlot.width;

    const st = animRef.current;
    const rawCenter = localX - dg.grabOffsetX + st.targetW * 0.5;
    const nearestIdx = findNearestIndex(rawCenter);
    st.targetW = slots[nearestIdx].width;

    let rawX = localX - dg.grabOffsetX;
    const maxX = maxRight - st.targetW;

    // Gentle rubber-band resistance at left/right track boundaries
    if (rawX < minX) {
      rawX = minX - Math.min(8, (minX - rawX) * 0.2);
    } else if (rawX > maxX) {
      rawX = maxX + Math.min(8, (rawX - maxX) * 0.2);
    }

    st.targetX = rawX;
    if (!st.raf) startLoop();

    // Switch theme in real time as the lens glides across each slot (cross-dissolved via CSS transitions)
    if (nearestIdx !== dg.currentIdx) {
      dg.currentIdx = nearestIdx;
      setPreviewIdx(nearestIdx);
      const nextVal = options[nearestIdx][0];
      if (nextVal !== value) onChange(nextVal);
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const dg = dragRef.current;
    if (!dg.active || dg.pointerId !== e.pointerId) return;
    dg.active = false;
    setDragging(false);
    setPreviewIdx(null);

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    const track = trackRef.current;
    const slots = slotsRef.current;
    if (!track || !slots.length) return;

    const tr = track.getBoundingClientRect();
    const localX = e.clientX - (tr.left + track.clientLeft);
    const st = animRef.current;

    let targetIdx: number;
    if (!dg.moved) {
      targetIdx = findNearestIndex(localX);
    } else {
      const projectedCenter = st.x + st.w * 0.5 + Math.max(-44, Math.min(44, dg.velocityX * 0.045));
      targetIdx = findNearestIndex(projectedCenter);
    }

    const targetSlot = slots[targetIdx];
    st.targetX = targetSlot.left;
    st.targetW = targetSlot.width;
    st.vx = Math.max(-720, Math.min(720, dg.velocityX * 0.55));

    const nextVal = options[targetIdx][0];
    if (nextVal !== value) onChange(nextVal);
    startLoop();
  };

  return (
    <div
      ref={trackRef}
      className={`seg${dragging ? " dragging" : ""}`}
      role="group"
      aria-labelledby={ariaLabelledBy}
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
    >
      <div
        ref={lensRef}
        className={`seg-lens${dragging ? " lifted" : ""}${ready ? " ready" : ""}`}
        aria-hidden="true"
      />
      {options.map(([optValue, label], idx) => (
        <button
          key={optValue}
          ref={el => { btnRefs.current[idx] = el; }}
          type="button"
          className={visualIndex === idx ? "on" : ""}
          aria-pressed={value === optValue}
          onClick={() => {
            if (!dragRef.current.moved && value !== optValue) onChange(optValue);
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
