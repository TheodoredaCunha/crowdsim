// How long visitors stay at a location. Pure data and maths: no React, no simulation state.
//
// A location (building) stores a VisitDurationConfig. When an agent enters it, a base duration is sampled from the
// configured distribution, then nudged by a bounded set of trait/context modifiers (see durationModifier).

export type VisitMode = "activity" | "dwell" | "continuous";
export type VisitDistribution = "normal" | "uniform" | "logNormal";

export type VisitDurationConfig = {
  mode: VisitMode;
  typicalMinutes?: number;
  minMinutes?: number;
  maxMinutes?: number;
  distribution?: VisitDistribution;
};

export const VISIT_MODES: { id: VisitMode; label: string; hint: string }[] = [
  { id: "activity", label: "Activity duration", hint: "Rides, shows and other activities with a defined length." },
  { id: "dwell", label: "Dwell duration", hint: "Restaurants, shops, plazas: visitors stay as long as they like." },
  { id: "continuous", label: "Continuous presence", hint: "No fixed visit: visitors only linger briefly." },
];

// Used when a building has no explicit setting, so existing parks behave sensibly without any editing.
const DEFAULTS: Record<string, VisitDurationConfig> = {
  Ride: { mode: "activity", typicalMinutes: 5, minMinutes: 3, maxMinutes: 8, distribution: "normal" },
  Restaurant: { mode: "dwell", typicalMinutes: 35, minMinutes: 15, maxMinutes: 60, distribution: "normal" },
  Shop: { mode: "dwell", typicalMinutes: 15, minMinutes: 5, maxMinutes: 35, distribution: "logNormal" },
  Toilet: { mode: "dwell", typicalMinutes: 4, minMinutes: 2, maxMinutes: 8, distribution: "logNormal" },
  Service: { mode: "dwell", typicalMinutes: 5, minMinutes: 2, maxMinutes: 12, distribution: "normal" },
  Other: { mode: "dwell", typicalMinutes: 10, minMinutes: 3, maxMinutes: 25, distribution: "normal" },
};
export const defaultVisit = (category: string): VisitDurationConfig => ({ ...(DEFAULTS[category] ?? DEFAULTS.Other) });
export const CONTINUOUS_VISIT: VisitDurationConfig = { mode: "continuous" };

export function validateVisit(c: VisitDurationConfig): string[] {
  if (c.mode === "continuous") return [];
  const { typicalMinutes: t, minMinutes: lo, maxMinutes: hi } = c;
  const problems: string[] = [];
  if (![t, lo, hi].every(v => typeof v === "number" && Number.isFinite(v) && v > 0)) return ["All durations must be positive numbers."];
  if (lo! > t!) problems.push("Minimum must not be longer than the typical duration.");
  if (t! > hi!) problems.push("Typical duration must not be longer than the maximum.");
  return problems;
}

/** Cleans a stored value; returns undefined when there is nothing usable (the category default is then used). */
export function normalizeVisit(raw: unknown): VisitDurationConfig | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  if (r.mode !== "activity" && r.mode !== "dwell" && r.mode !== "continuous") return undefined;
  if (r.mode === "continuous") return { mode: "continuous" };
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);
  const distribution = r.distribution === "uniform" || r.distribution === "logNormal" ? r.distribution : "normal";
  return { mode: r.mode, typicalMinutes: num(r.typicalMinutes), minMinutes: num(r.minMinutes), maxMinutes: num(r.maxMinutes), distribution };
}

/** Standard normal sample (Box-Muller) from any uniform [0,1) generator, so seeded runs stay reproducible. */
export function gaussian(rand: () => number): number {
  let u = 0;
  while (u < 1e-9) u = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

/**
 * Samples a visit length in minutes.
 *  - normal:    mean = typical, truncated to [min, max]; sigma is chosen so the farther bound is two sigmas away.
 *  - uniform:   anywhere between min and max.
 *  - logNormal: always positive and right-skewed, with its mean at the typical duration, truncated to [min, max].
 * Truncation re-draws a few times (which keeps the shape) before falling back to clamping.
 */
export function sampleMinutes(c: VisitDurationConfig, rand: () => number): number {
  if (c.mode === "continuous") return 0;
  const typical = c.typicalMinutes ?? 5, lo = Math.min(c.minMinutes ?? typical, typical), hi = Math.max(c.maxMinutes ?? typical, typical);
  if (hi - lo < 1e-6) return typical;
  const dist = c.distribution ?? "normal";
  if (dist === "uniform") return lo + rand() * (hi - lo);
  const sigmaN = Math.max(typical - lo, hi - typical) / 2;
  const sigmaL = Math.min(1, Math.max(0.05, Math.log(hi / lo) / 4)), muL = Math.log(typical) - sigmaL * sigmaL / 2;
  let v = typical;
  for (let i = 0; i < 12; i++) {
    v = dist === "normal" ? typical + gaussian(rand) * sigmaN : Math.exp(muL + gaussian(rand) * sigmaL);
    if (v >= lo && v <= hi) return v;
  }
  return Math.min(hi, Math.max(lo, v));
}

/* ---------- trait and context modifiers ---------- */

/** Limits that keep modified durations realistic. */
export type DurationBounds = { minFactor: number; maxFactor: number; maxExtensions: number };
export const defaultDurationBounds: DurationBounds = { minFactor: 0.5, maxFactor: 1.8, maxExtensions: 1 };

export type ModifierInput = {
  affinity: number | null;   // 0..1 match between the agent's interests and the location; null when unrelated
  photoMatch: number;        // 0..1 how photogenic the location is for this agent
  grouped: boolean;
  crowdRatio: number;        // visitors present / capacity (also stands in for queue pressure)
  minutesInPark: number;
};
export type ModifierTerm = { label: string; value: number };

const centred = (v: number) => (v - 50) / 50;   // 0..100 -> -1..1

/**
 * Combines traits and context into one duration factor. Each term is a small bounded contribution that is ADDED to 1
 * (not multiplied together), and the total is clamped to [minFactor, maxFactor], so no combination can run away.
 */
export function durationModifier(
  tendencies: Record<string, number>, reactions: Record<string, number>, input: ModifierInput, bounds: DurationBounds,
): { factor: number; terms: ModifierTerm[] } {
  const terms: ModifierTerm[] = [];
  const add = (label: string, value: number) => { if (Math.abs(value) > 0.001) terms.push({ label, value }); };
  if (input.affinity !== null) add("Interest", (input.affinity - 0.5) * 2 * 0.35);
  add("Urgency", -centred(tendencies.urgency ?? 50) * 0.25);
  if (input.photoMatch > 0) add("Photography", centred(tendencies.photography ?? 50) * 0.2 * input.photoMatch);
  if (input.grouped) add("Social", centred(tendencies.socialInteraction ?? 50) * 0.15);
  if (input.crowdRatio > 0.7) {
    const over = Math.min(1, (input.crowdRatio - 0.7) / 0.6);
    add("Crowding", centred(reactions.crowdTolerance ?? 50) * 0.15 * over);
    add("Patience", -(1 - (reactions.queuePatience ?? 50) / 100) * 0.3 * over);
  }
  add("Fatigue", -((reactions.fatigueSensitivity ?? 50) / 100) * Math.min(1, input.minutesInPark / 240) * 0.3);
  let factor = 1;
  for (const t of terms) factor += t.value;
  return { factor: Math.min(bounds.maxFactor, Math.max(bounds.minFactor, factor)), terms };
}
