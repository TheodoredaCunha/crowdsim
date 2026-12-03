import type { CSSProperties } from "react";

type Props = { value: number; min?: number; max?: number; step?: number; onChange: React.ChangeEventHandler<HTMLInputElement>; sigma?: number; disabled?: boolean };

// The track is shaded like a normal curve centred on the handle: strongest at the red peak line, fading out either side.
export function BellSlider({ value, min = 0, max = 100, step, onChange, sigma = 12, disabled }: Props) {
  const p = max > min ? (value - min) / (max - min) * 100 : 0;
  const stops: string[] = [];
  for (let k = -3; k <= 3.001; k += 0.5) {
    const pos = Math.min(100, Math.max(0, p + k * sigma));
    stops.push(`rgba(63,138,79,${(0.6 * Math.exp(-k * k / 2)).toFixed(3)}) ${pos.toFixed(1)}%`);
  }
  const style: CSSProperties = { backgroundImage: `linear-gradient(90deg, ${stops.join(", ")})` };
  return <input type="range" className="bell-slider" min={min} max={max} step={step} value={value} onChange={onChange} disabled={disabled} style={style} />;
}
