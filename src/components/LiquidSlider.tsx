import { useCallback, useEffect, useRef, useState, type ChangeEvent, type PointerEvent } from "react";

type Props = {
  id: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  onChange: (value: number) => void;
  ariaLabel?: string;
};

/**
 * Apple iOS 26 Liquid Glass range slider:
 * - Drives --p continuously in floating-point pixel coordinates during pointer drag
 *   so the fill bar and glass droplet thumb move linearly with zero 1% stepping,
 *   while emitting quantized step values (e.g. 1%) to onChange.
 * - Thumb lifts into a capsule-matched convex dome lens (#lg-thumb) while active.
 */
export default function LiquidSlider({ id, min, max, step = 1, value, onChange, ariaLabel }: Props) {
  const [active, setActive] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const valueRatio = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;

  const setVisualRatio = useCallback((r: number) => {
    const clamped = Math.min(1, Math.max(0, r));
    rootRef.current?.style.setProperty("--p", clamped.toFixed(5));
  }, []);

  // Keep visual position synced with external value changes when not actively dragging
  useEffect(() => {
    if (!draggingRef.current) setVisualRatio(valueRatio);
  }, [valueRatio, setVisualRatio]);

  const ratioFromPointer = (clientX: number): number => {
    const el = rootRef.current;
    if (!el || max <= min) return valueRatio;
    const rect = el.getBoundingClientRect();
    // Match the thumb travel range (thumb width 28px -> center travels from 14px to width-14px)
    const usable = Math.max(1, rect.width - 28);
    return Math.min(1, Math.max(0, (clientX - rect.left - 14) / usable));
  };

  const commitRatio = (ratio: number) => {
    const raw = min + ratio * (max - min);
    const snapped = Math.round((raw - min) / step) * step + min;
    const clamped = Math.min(max, Math.max(min, Number(snapped.toFixed(6))));
    if (clamped !== value) onChange(clamped);
  };

  const handlePointerDown = (e: PointerEvent<HTMLInputElement>) => {
    draggingRef.current = true;
    setActive(true);
    const r = ratioFromPointer(e.clientX);
    setVisualRatio(r);
    commitRatio(r);
  };

  const handlePointerMove = (e: PointerEvent<HTMLInputElement>) => {
    if (!draggingRef.current) return;
    const r = ratioFromPointer(e.clientX);
    setVisualRatio(r);
    commitRatio(r);
  };

  const handlePointerEnd = () => {
    draggingRef.current = false;
    setActive(false);
    setVisualRatio(valueRatio);
  };

  return (
    <div
      ref={rootRef}
      className={`lg-slider${active ? " active" : ""}`}
      style={{ ["--p" as string]: valueRatio.toFixed(5) }}
    >
      <div className="lg-slider-track" aria-hidden="true">
        <div className="lg-slider-fill" />
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={ariaLabel}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          const next = Number(e.target.value);
          if (!draggingRef.current) {
            setVisualRatio(max > min ? (next - min) / (max - min) : 0);
          }
          onChange(next);
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onBlur={handlePointerEnd}
      />
      <div className="lg-slider-thumb" aria-hidden="true" />
    </div>
  );
}
