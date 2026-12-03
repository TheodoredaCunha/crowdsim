// Visitor archetypes, population distribution and global simulation objectives.
// Everything here is plain serializable data plus pure helpers; the simulation samples individual agents from it.
import { defaultDurationBounds, gaussian, type DurationBounds } from "./visitDuration";

/* ---------- data-driven trait definitions (add an entry here and the designer shows it) ---------- */

// Interests are keyed by free-form building labels. These are only suggestions offered in the designer.
export const SUGGESTED_LABELS = ["coasters", "gentleRides", "water", "scenery", "shopping", "food", "photography", "characters", "shows"];
export const normalizeLabel = (s: string) => s.trim().toLowerCase().slice(0, 40);

export type TraitDef = { id: string; label: string; group: string; hint?: string };
export const TENDENCY_DEFS: TraitDef[] = [
  { id: "walkingSpeed", label: "Walking speed", group: "Movement", hint: "0 = slow stroll, 100 = brisk walk" },
  { id: "urgency", label: "Walking urgency", group: "Movement", hint: "High urgency spends less time at each stop" },
  { id: "wandering", label: "Wandering tendency", group: "Movement", hint: "Chance of strolling to open areas instead of a building" },
  { id: "stopping", label: "Stopping frequency", group: "Movement", hint: "Chance of pausing briefly between destinations" },
  { id: "personalSpace", label: "Personal space preference", group: "Movement", hint: "Higher keeps more distance from others" },
  { id: "photography", label: "Photography frequency", group: "Activity", hint: "More likely to linger at photogenic places; never constant" },
  { id: "shopping", label: "Shopping frequency", group: "Activity", hint: "More likely to choose shops when they are an option" },
  { id: "rest", label: "Rest frequency", group: "Activity", hint: "More likely to use restrooms and service areas" },
  { id: "food", label: "Food-seeking frequency", group: "Activity", hint: "More likely to choose restaurants" },
  { id: "attractions", label: "Attraction-seeking frequency", group: "Activity", hint: "More likely to choose rides" },
  { id: "exploration", label: "Exploration frequency", group: "Activity", hint: "Prefers places it has not visited yet" },
  { id: "socialInteraction", label: "Social interaction frequency", group: "Activity", hint: "Stays longer when in a group" },
  { id: "groupPreference", label: "Prefers groups over travelling alone", group: "Social" },
  { id: "joinGroups", label: "Likelihood of joining other groups", group: "Social" },
  { id: "leaveGroups", label: "Likelihood of leaving a group", group: "Social" },
];
export const REACTION_DEFS: TraitDef[] = [
  { id: "crowdTolerance", label: "Crowd tolerance", group: "Reactions", hint: "Low: shortens stays in busy places" },
  { id: "queuePatience", label: "Queue patience", group: "Reactions", hint: "Low: leaves crowded places sooner" },
  { id: "curiosity", label: "Curiosity", group: "Reactions" },
  { id: "destinationCommitment", label: "Destination commitment", group: "Reactions", hint: "High: rarely changes its mind while travelling" },
  { id: "fatigueSensitivity", label: "Fatigue sensitivity", group: "Reactions", hint: "High: stays shorter as the day goes on" },
  { id: "socialResponsiveness", label: "Social responsiveness", group: "Reactions" },
  { id: "eventResponsiveness", label: "Event responsiveness", group: "Reactions" },
];

/* ---------- archetypes ---------- */

export type InterestMode = "enabled" | "disabled" | "randomized";
export type InterestSetting = { mode: InterestMode; intensity: number; range?: [number, number] };
export type Formation = "loose" | "compact" | "leader";
export const FORMATIONS: { id: Formation; label: string }[] = [
  { id: "loose", label: "Loose group" }, { id: "compact", label: "Compact group" }, { id: "leader", label: "Following a leader" },
];

export type AgentArchetype = {
  id: string;
  name: string;
  description: string;
  color: string;
  icon: string;
  enabled: boolean;
  interests: Record<string, InterestSetting>;
  tendencies: Record<string, number>;
  reactions: Record<string, number>;
  social: { groupSize: [number, number]; groupProbability: number; cohesion: number; leaderTendency: number; formation: Formation };
  advanced: { traitVariation: number; speedVariation: number };
};

export const ICONS = ["🙂", "🎢", "🍔", "📷", "👨‍👩‍👧", "🛍️", "🧭", "😤", "👥", "🎭"];
export const ARCHETYPE_COLORS = ["#d6453a", "#4aa36b", "#e0a030", "#6a5acd", "#d9772b", "#3a8fd6", "#c2478f", "#2a9d8f"];

const uid = () => `agent-${Math.random().toString(36).slice(2, 9)}`;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

type Profile = {
  name: string; description: string; color: string; icon: string;
  interests?: Record<string, number>; tendencies?: Record<string, number>; reactions?: Record<string, number>;
  social?: Partial<AgentArchetype["social"]>;
};

function build(id: string, p: Profile): AgentArchetype {
  return {
    id, name: p.name, description: p.description, color: p.color, icon: p.icon, enabled: true,
    interests: Object.fromEntries(Object.entries(p.interests ?? {}).map(([k, v]) => [normalizeLabel(k), { mode: "enabled" as const, intensity: v }])),
    tendencies: Object.fromEntries(TENDENCY_DEFS.map(d => [d.id, p.tendencies?.[d.id] ?? 50])),
    reactions: Object.fromEntries(REACTION_DEFS.map(d => [d.id, p.reactions?.[d.id] ?? 50])),
    social: { groupSize: [1, 3], groupProbability: 30, cohesion: 50, leaderTendency: 50, formation: "loose", ...p.social },
    advanced: { traitVariation: 12, speedVariation: 15 },
  };
}

/** A fresh archetype with neutral (50) traits. */
export const newArchetype = (name: string, color = ARCHETYPE_COLORS[0]): AgentArchetype =>
  build(uid(), { name, description: "", color, icon: "🙂" });

export function duplicateArchetype(a: AgentArchetype): AgentArchetype {
  const copy = JSON.parse(JSON.stringify(a)) as AgentArchetype;
  return { ...copy, id: uid(), name: `${a.name} copy` };
}

export function defaultArchetypes(): AgentArchetype[] {
  return [
    build("thrill-seeker", {
      name: "Thrill Seeker", description: "Chases the biggest rides and will walk far for them.", color: "#d6453a", icon: "🎢",
      interests: { coasters: 100, gentleRides: 20, water: 70, scenery: 15, shopping: 10, food: 40, photography: 20, characters: 10, shows: 20 },
      tendencies: { walkingSpeed: 70, urgency: 70, wandering: 25, stopping: 20, attractions: 95, shopping: 10, photography: 20, exploration: 60 },
      reactions: { queuePatience: 70, crowdTolerance: 65, destinationCommitment: 70, fatigueSensitivity: 30 },
      social: { groupProbability: 35, groupSize: [1, 4], cohesion: 40 },
    }),
    build("casual-visitor", {
      name: "Casual Visitor", description: "Wanders around and visits whatever looks interesting.", color: "#4aa36b", icon: "🙂",
      tendencies: { wandering: 70, stopping: 50, exploration: 60 },
      social: { groupProbability: 35, groupSize: [1, 3] },
    }),
    build("family", {
      name: "Family with Children", description: "Gentle rides, characters and plenty of breaks, travelling together.", color: "#e0a030", icon: "👨‍👩‍👧",
      interests: { coasters: 15, gentleRides: 90, water: 55, scenery: 45, shopping: 60, food: 65, photography: 55, characters: 85, shows: 60 },
      tendencies: { walkingSpeed: 30, urgency: 30, stopping: 65, rest: 70, food: 60, shopping: 55, groupPreference: 95, leaveGroups: 5 },
      reactions: { queuePatience: 40, crowdTolerance: 40, fatigueSensitivity: 70, destinationCommitment: 55 },
      social: { groupSize: [3, 5], groupProbability: 90, cohesion: 90, leaderTendency: 70, formation: "compact" },
    }),
    build("photographer", {
      name: "Photographer", description: "Slow and scenic: lingers wherever the view is good.", color: "#6a5acd", icon: "📷",
      interests: { coasters: 30, gentleRides: 30, water: 40, scenery: 95, shopping: 20, food: 40, photography: 100, characters: 35, shows: 35 },
      tendencies: { walkingSpeed: 35, urgency: 20, wandering: 65, stopping: 80, photography: 90, exploration: 80, attractions: 35 },
      reactions: { crowdTolerance: 35, queuePatience: 50, curiosity: 80 },
      social: { groupProbability: 15, groupSize: [1, 2] },
    }),
    build("food-enthusiast", {
      name: "Food Enthusiast", description: "Always on the lookout for the next meal.", color: "#d9772b", icon: "🍔",
      interests: { coasters: 25, gentleRides: 35, water: 30, scenery: 40, shopping: 40, food: 100, photography: 40, characters: 20, shows: 30 },
      tendencies: { food: 95, attractions: 35, stopping: 60, rest: 55 },
      social: { groupProbability: 40, groupSize: [1, 3] },
    }),
  ];
}

/* ---------- population ---------- */

export type PopulationEntry = { archetypeId: string; enabled: boolean; percentage: number; count: number };
export type PopulationDistribution = { mode: "percentage" | "exact"; totalPopulation: number; archetypes: PopulationEntry[] };
export type SpawnSettings = { gradual: boolean; initialPopulation: number; groupSpawning: boolean };

/** Simulation-wide motivation that every agent shares, whatever its archetype. */
export type SimObjective = { id: string; name: string; description: string; strength: number; categoryBias: Record<string, number> };
export const OBJECTIVE_CATEGORIES = ["Ride", "Restaurant", "Shop", "Toilet", "Service", "Other", "Wander"];

export const defaultObjectives = (): SimObjective[] => [
  { id: "theme-park", name: "Theme park", description: "Enjoy the park experience", strength: 50, categoryBias: { Ride: 1.4, Restaurant: 1, Shop: 0.9, Toilet: 0.8, Other: 1.1, Wander: 0.8 } },
  { id: "concert", name: "Concert", description: "Experience the performance", strength: 70, categoryBias: { Other: 2.2, Restaurant: 1.1, Shop: 0.6, Ride: 0.4, Wander: 1 } },
  { id: "museum", name: "Museum", description: "Explore the exhibition", strength: 60, categoryBias: { Other: 2, Shop: 0.8, Restaurant: 0.8, Ride: 0.4, Wander: 1.1 } },
  { id: "festival", name: "Festival", description: "Experience the event", strength: 50, categoryBias: { Other: 1.6, Restaurant: 1.3, Shop: 1.2, Ride: 1, Wander: 1 } },
];

export type AgentSettings = {
  archetypes: AgentArchetype[];
  population: PopulationDistribution;
  spawn: SpawnSettings;
  objectives: SimObjective[];
  activeObjectiveId: string;
  durations: DurationBounds;
};

export function defaultAgentSettings(): AgentSettings {
  const archetypes = defaultArchetypes();
  const shares = [30, 25, 20, 15, 10];
  const population: PopulationDistribution = {
    mode: "percentage", totalPopulation: 200,
    archetypes: archetypes.map((a, i) => ({ archetypeId: a.id, enabled: true, percentage: shares[i] ?? 0, count: Math.round(200 * (shares[i] ?? 0) / 100) })),
  };
  return { archetypes, population, spawn: { gradual: true, initialPopulation: 0, groupSpawning: true }, objectives: defaultObjectives(), activeObjectiveId: "theme-park", durations: { ...defaultDurationBounds } };
}

/** Splits `total` into whole numbers proportional to `weights` (largest remainder), always summing to `total`. */
export function distribute(total: number, weights: number[]): number[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (!weights.length) return [];
  const w = sum > 0 ? weights : weights.map(() => 1), s = sum > 0 ? sum : weights.length;
  const raw = w.map(x => total * x / s), out = raw.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; left > 0 && k < order.length; k++, left--) out[order[k][1]]++;
  return out;
}

const isActive = (e: PopulationEntry, archetypes: AgentArchetype[]) => e.enabled && archetypes.some(a => a.id === e.archetypeId && a.enabled);
export const activeEntries = (pop: PopulationDistribution, archetypes: AgentArchetype[]) => pop.archetypes.filter(e => isActive(e, archetypes));

export type ResolvedShare = { archetypeId: string; count: number; percentage: number };

/** Turns the distribution into concrete head-counts (and the share each one represents). */
export function resolvePopulation(pop: PopulationDistribution, archetypes: AgentArchetype[]): { shares: ResolvedShare[]; total: number } {
  const active = activeEntries(pop, archetypes);
  if (pop.mode === "exact") {
    const total = active.reduce((s, e) => s + e.count, 0);
    return { total, shares: active.map(e => ({ archetypeId: e.archetypeId, count: e.count, percentage: total ? e.count / total * 100 : 0 })) };
  }
  const counts = distribute(pop.totalPopulation, active.map(e => e.percentage));
  const sum = active.reduce((s, e) => s + e.percentage, 0);
  return { total: pop.totalPopulation, shares: active.map((e, i) => ({ archetypeId: e.archetypeId, count: counts[i], percentage: sum > 0 ? e.percentage / sum * 100 : 100 / active.length })) };
}

export const percentageSum = (pop: PopulationDistribution, archetypes: AgentArchetype[]) =>
  activeEntries(pop, archetypes).reduce((s, e) => s + e.percentage, 0);

/** Rescales the active percentages so they add up to exactly 100. */
export function normalizePercentages(pop: PopulationDistribution, archetypes: AgentArchetype[]): PopulationDistribution {
  const active = activeEntries(pop, archetypes);
  const next = distribute(100, active.map(e => e.percentage));
  let k = 0;
  return { ...pop, archetypes: pop.archetypes.map(e => (isActive(e, archetypes) ? { ...e, percentage: next[k++] } : e)) };
}

/** Sets one percentage and spreads the remainder over the others in proportion, so the total stays 100. */
export function setPercentage(pop: PopulationDistribution, archetypes: AgentArchetype[], id: string, value: number): PopulationDistribution {
  const active = activeEntries(pop, archetypes);
  const mine = clamp(Math.round(value), 0, 100);
  const others = active.filter(e => e.archetypeId !== id);
  const rest = distribute(100 - mine, others.map(e => e.percentage));
  return { ...pop, archetypes: pop.archetypes.map(e => {
    if (e.archetypeId === id) return { ...e, percentage: others.length ? mine : 100 };
    const j = others.findIndex(o => o.archetypeId === e.archetypeId);
    return j >= 0 ? { ...e, percentage: rest[j] } : e;
  }) };
}

export function setEnabled(pop: PopulationDistribution, archetypes: AgentArchetype[], id: string, enabled: boolean): PopulationDistribution {
  const target = pop.archetypes.map(e => (e.archetypeId === id ? { ...e, enabled, percentage: enabled && e.percentage === 0 ? 10 : e.percentage } : e));
  return normalizePercentages({ ...pop, archetypes: target }, archetypes);
}

/** Switching modes keeps the numbers the user can see: percentages become counts and vice versa. */
export function convertMode(pop: PopulationDistribution, archetypes: AgentArchetype[], mode: "percentage" | "exact"): PopulationDistribution {
  if (mode === pop.mode) return pop;
  const { shares, total } = resolvePopulation(pop, archetypes);
  if (mode === "exact") {
    return { ...pop, mode, archetypes: pop.archetypes.map(e => ({ ...e, count: shares.find(s => s.archetypeId === e.archetypeId)?.count ?? e.count })) };
  }
  return normalizePercentages({
    ...pop, mode, totalPopulation: total || pop.totalPopulation,
    archetypes: pop.archetypes.map(e => ({ ...e, percentage: shares.find(s => s.archetypeId === e.archetypeId)?.percentage ?? e.percentage })),
  }, archetypes);
}

export function populationIssues(pop: PopulationDistribution, archetypes: AgentArchetype[]): string[] {
  const issues: string[] = [];
  const active = activeEntries(pop, archetypes);
  if (!active.length) issues.push("Enable at least one visitor type.");
  else if (pop.mode === "percentage" && Math.round(percentageSum(pop, archetypes)) !== 100) issues.push("Percentages must add up to 100%.");
  if (resolvePopulation(pop, archetypes).total <= 0 && active.length) issues.push("The total population is zero.");
  return issues;
}

/** Keeps the distribution in step with the archetype list (new types appear, deleted ones are dropped). */
export function syncPopulation(pop: PopulationDistribution, archetypes: AgentArchetype[]): PopulationDistribution {
  const known = new Map(pop.archetypes.map(e => [e.archetypeId, e]));
  const list = archetypes.map(a => known.get(a.id) ?? { archetypeId: a.id, enabled: true, percentage: 0, count: 0 });
  const added = list.some(e => !known.has(e.archetypeId)), removed = list.length !== pop.archetypes.length;
  if (!added && !removed) return pop;
  const next = { ...pop, archetypes: list.map(e => (known.has(e.archetypeId) ? e : { ...e, percentage: Math.round(100 / list.length), count: Math.round(pop.totalPopulation / list.length) })) };
  return pop.mode === "percentage" ? normalizePercentages(next, archetypes) : next;
}

/* ---------- spawn plan: which archetype comes next ---------- */

export type SpawnPlan = { archetypeId: string; target: number; spawned: number }[];

export function buildSpawnPlan(pop: PopulationDistribution, archetypes: AgentArchetype[]): SpawnPlan {
  return resolvePopulation(pop, archetypes).shares.map(s => ({ archetypeId: s.archetypeId, target: s.count, spawned: 0 }));
}
export const planRemaining = (plan: SpawnPlan) => plan.reduce((s, p) => s + Math.max(0, p.target - p.spawned), 0);

  /** Draws an archetype id with probability proportional to how many of its visitors are still to come (does not consume it). */
export function peekFromPlan(plan: SpawnPlan, rand: () => number): string | null {
  const remaining = planRemaining(plan);
  if (remaining <= 0) return null;
  let pick = rand() * remaining;
  for (const p of plan) { const left = Math.max(0, p.target - p.spawned); if (left > 0) { pick -= left; if (pick <= 0) return p.archetypeId; } }
  return plan.find(p => p.target > p.spawned)?.archetypeId ?? null;
}

/* ---------- sampling an individual from an archetype ---------- */

export type SampledTraits = { interests: Record<string, number>; tendencies: Record<string, number>; reactions: Record<string, number> };

/** Every agent gets its own values: archetype value + a little personal variation, or a draw from the interest range. */
export function sampleTraits(a: AgentArchetype, rand: () => number): SampledTraits {
  const sd = a.advanced.traitVariation / 2;
  const vary = (v: number) => clamp(v + gaussian(rand) * sd, 0, 100);
  const interests: Record<string, number> = {};
  for (const [label, s] of Object.entries(a.interests)) {
    if (s.mode === "disabled") { interests[label] = 0; continue; }
    const [lo, hi] = s.range ?? (s.mode === "randomized" ? [0, 100] : [s.intensity, s.intensity]);
    interests[label] = s.range || s.mode === "randomized" ? lo + rand() * (hi - lo) : vary(s.intensity);
  }
  const tendencies: Record<string, number> = {}, reactions: Record<string, number> = {};
  for (const d of TENDENCY_DEFS) tendencies[d.id] = vary(a.tendencies[d.id] ?? 50);
  for (const d of REACTION_DEFS) reactions[d.id] = vary(a.reactions[d.id] ?? 50);
  return { interests, tendencies, reactions };
}

/** 0..1 match between an agent's interests and a location's labels: the best label wins; labels the agent has no setting for are neutral (50). Null when the location has no labels. */
export function interestMatch(interests: Record<string, number>, labels: readonly string[], only?: string): number | null {
  let best: number | null = null;
  for (const label of labels) {
    if (only && label !== only) continue;
    const v = (interests[label] ?? 50) / 100;
    if (best === null || v > best) best = v;
  }
  return best;
}

/* ---------- loading from untrusted JSON ---------- */

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown, def: number, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : def);

function normalizeArchetype(raw: unknown, taken: Set<string>): AgentArchetype | null {
  if (!isObj(raw)) return null;
  const base = build(typeof raw.id === "string" && raw.id && !taken.has(raw.id) ? raw.id : uid(), {
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name : "Visitor", description: typeof raw.description === "string" ? raw.description : "",
    color: typeof raw.color === "string" && /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color : ARCHETYPE_COLORS[0], icon: typeof raw.icon === "string" ? raw.icon : "🙂",
  });
  base.enabled = raw.enabled !== false;
  if (isObj(raw.interests)) for (const [key, s] of Object.entries(raw.interests)) {
    const label = normalizeLabel(key);
    if (!label || !isObj(s)) continue;
    const mode = s.mode === "disabled" || s.mode === "randomized" ? s.mode : "enabled";
    const r = Array.isArray(s.range) && s.range.length === 2 ? [num(s.range[0], 0, 0, 100), num(s.range[1], 100, 0, 100)].sort((a, b) => a - b) as [number, number] : undefined;
    base.interests[label] = { mode, intensity: num(s.intensity, 50, 0, 100), ...(r ? { range: r } : {}) };
  }
  if (isObj(raw.tendencies)) for (const d of TENDENCY_DEFS) base.tendencies[d.id] = num(raw.tendencies[d.id], 50, 0, 100);
  if (isObj(raw.reactions)) for (const d of REACTION_DEFS) base.reactions[d.id] = num(raw.reactions[d.id], 50, 0, 100);
  if (isObj(raw.social)) {
    const s = raw.social, g = Array.isArray(s.groupSize) ? s.groupSize : [1, 3];
    const lo = Math.round(num(g[0], 1, 1, 12)), hi = Math.round(num(g[1], 3, 1, 12));
    base.social = {
      groupSize: [Math.min(lo, hi), Math.max(lo, hi)], groupProbability: num(s.groupProbability, 30, 0, 100), cohesion: num(s.cohesion, 50, 0, 100),
      leaderTendency: num(s.leaderTendency, 50, 0, 100), formation: s.formation === "compact" || s.formation === "leader" ? s.formation : "loose",
    };
  }
  if (isObj(raw.advanced)) base.advanced = { traitVariation: num(raw.advanced.traitVariation, 12, 0, 50), speedVariation: num(raw.advanced.speedVariation, 15, 0, 50) };
  return base;
}

/** Accepts anything (missing sections, older files) and always returns a complete, valid AgentSettings. */
export function normalizeAgentSettings(raw: unknown): AgentSettings {
  const fallback = defaultAgentSettings();
  if (!isObj(raw)) return fallback;
  if (!Array.isArray(raw.archetypes)) return fallback;
  const taken = new Set<string>(), archetypes: AgentArchetype[] = [];
  for (const r of raw.archetypes) { const a = normalizeArchetype(r, taken); if (a) { taken.add(a.id); archetypes.push(a); } }
  const p = isObj(raw.population) ? raw.population : {};
  const entries = Array.isArray(p.archetypes) ? p.archetypes.filter(isObj) : [];
  const total = Math.round(num(p.totalPopulation, 200, 0, 100000));
  let population: PopulationDistribution = {
    mode: p.mode === "exact" ? "exact" : "percentage", totalPopulation: total,
    archetypes: archetypes.map(a => {
      const e = entries.find(x => x.archetypeId === a.id);
      return { archetypeId: a.id, enabled: e ? e.enabled !== false : true, percentage: Math.round(num(e?.percentage, 0, 0, 100)), count: Math.round(num(e?.count, 0, 0, 100000)) };
    }),
  };
  if (population.mode === "percentage" && Math.abs(percentageSum(population, archetypes) - 100) > 0.5) population = normalizePercentages(population, archetypes);
  const s = isObj(raw.spawn) ? raw.spawn : {};
  const objectives: SimObjective[] = [];
  if (Array.isArray(raw.objectives)) for (const o of raw.objectives) {
    if (!isObj(o) || typeof o.id !== "string") continue;
    const bias: Record<string, number> = {};
    const cb = isObj(o.categoryBias) ? o.categoryBias : {};
    for (const c of OBJECTIVE_CATEGORIES) bias[c] = num(cb[c], 1, 0, 3);
    objectives.push({ id: o.id, name: typeof o.name === "string" ? o.name : "Objective", description: typeof o.description === "string" ? o.description : "", strength: num(o.strength, 50, 0, 100), categoryBias: bias });
  }
  const list = objectives.length ? objectives : fallback.objectives;
  const d = isObj(raw.durations) ? raw.durations : {};
  const minFactor = num(d.minFactor, 0.5, 0.1, 1), maxFactor = num(d.maxFactor, 1.8, 1, 5);
  return {
    archetypes, population,
    spawn: { gradual: s.gradual !== false, initialPopulation: Math.round(num(s.initialPopulation, 0, 0, 5000)), groupSpawning: s.groupSpawning !== false },
    objectives: list, activeObjectiveId: typeof raw.activeObjectiveId === "string" && list.some(o => o.id === raw.activeObjectiveId) ? raw.activeObjectiveId : list[0].id,
    durations: { minFactor, maxFactor, maxExtensions: Math.round(num(d.maxExtensions, 1, 0, 5)) },
  };
}
