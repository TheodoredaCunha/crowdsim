// Agent decision-making, kept separate from movement, spawning and rendering.
//
// A behaviour answers "what should this agent do next?". It never moves agents or draws anything, so another
// archetype or a future node-graph behaviour can implement the same interface and be dropped in. The default
// behaviour is a small state machine driven by the engine:
//   choosing -> walking -> visiting -> choosing ...   (idle when nothing is reachable)
// It is profile-driven: every agent carries its own interests, tendencies and reactions (sampled from its
// archetype) and this behaviour reads them. Agents without a profile fall back to neutral values.
import type { NavGraph } from "./simNav";
import type { Agent, AgentGroup, Destination, SimConfig } from "./simTypes";
import { interestMatch, type SimObjective } from "./agentTypes";
import { CONTINUOUS_VISIT, durationModifier, sampleMinutes, type DurationBounds, type ModifierTerm } from "./visitDuration";

/** Outcome of sampling a visit when an agent enters a location. */
export type VisitPlan = { seconds: number; baseSeconds: number; factor: number; terms: ModifierTerm[] };

export type Action =
  | { type: "goto"; dest: Destination }
  | { type: "wait"; seconds: number }
  | { type: "visit"; plan: VisitPlan }
  | { type: "leave" };
export type DecisionAction = Extract<Action, { type: "goto" | "wait" | "leave" }>;
export type ArrivalAction = Extract<Action, { type: "visit" | "wait" }>;

/** Read-only view of the world handed to behaviours. */
export interface BehaviorContext {
  time: number;
  config: SimConfig;
  nav: NavGraph;
  destinations: readonly Destination[];
  objective: SimObjective;
  durations: DurationBounds;
  rand(): number;
  /** Visitors currently inside a location. */
  occupancy(locationId: string): number;
  groupOf(agent: Agent): AgentGroup | null;
}

export interface AgentBehavior {
  readonly id: string;
  readonly name: string;
  /** Called every step: hunger, energy, patience... (unused by the general visitor). */
  updateNeeds(agent: Agent, ctx: BehaviorContext, dt: number): void;
  /** Called when choosing: lets a behaviour react to crowding, queues, closures... */
  evaluateEnvironment(agent: Agent, ctx: BehaviorContext): void;
  selectDestination(agent: Agent, ctx: BehaviorContext): Destination | null;
  decideNextAction(agent: Agent, ctx: BehaviorContext): DecisionAction;
  /** Called on reaching a destination; returns what to do there (normally: a planned visit). */
  handleArrival(agent: Agent, dest: Destination, ctx: BehaviorContext): ArrivalAction;
  /** Called when a visit's expected departure time arrives; returns extra seconds to stay (0 = leave now). */
  decideVisitEnd(agent: Agent, ctx: BehaviorContext): number;
}

export const WANDER_MIN_DISTANCE = 80;

// Which tendency makes a destination category more or less attractive.
const CATEGORY_TENDENCY: Record<string, string> = { Ride: "attractions", Shop: "shopping", Restaurant: "food", Toilet: "rest", Service: "rest" };

function destinationScore(agent: Agent, d: Destination, ctx: BehaviorContext): number {
  const affinity = interestMatch(agent.interests, d.labels);
  const interest = affinity === null ? 1 : 0.15 + affinity * 1.85;
  const tendency = CATEGORY_TENDENCY[d.category];
  const tendencyFactor = tendency ? 0.4 + 1.2 * (agent.tendencies[tendency] ?? 50) / 100 : 1;
  const explore = agent.visited.has(d.itemId) ? 1 : 1 + (agent.tendencies.exploration ?? 50) / 100;
  const bias = ctx.objective.categoryBias[d.category] ?? 1, objective = 1 + (bias - 1) * ctx.objective.strength / 100;
  const crowd = ctx.occupancy(d.itemId) >= d.capacity ? 0.3 + 0.7 * (agent.reactions.crowdTolerance ?? 50) / 100 : 1;
  return Math.max(0.01, d.weight * interest * tendencyFactor * explore * objective * crowd);
}

function wanderDestination(agent: Agent, ctx: BehaviorContext): Destination | null {
  const { nav, rand } = ctx;
  for (let tries = 0; tries < 12; tries++) {
    const node = nav.randomNodeInComponent(agent.node, rand);
    if (node < 0) break;
    if (Math.hypot(nav.cx(node) - agent.x, nav.cy(node) - agent.y) < WANDER_MIN_DISTANCE && tries < 11) continue;
    return { id: `wander-${node}`, itemId: "", name: "Wander", category: "Wander", x: nav.cx(node), y: nav.cy(node), node, capacity: 0, weight: 1, available: true, visit: CONTINUOUS_VISIT, labels: [] };
  }
  return null;
}

export const generalVisitor: AgentBehavior = {
  id: "general-visitor",
  name: "Profile-driven visitor",
  updateNeeds() {},
  evaluateEnvironment() {},

  selectDestination(agent, ctx) {
    const { nav, destinations, rand } = ctx;
    const ok = (d: Destination) => d.available && d.id !== agent.lastDestId && nav.reachable(agent.node, d.node);

    // Group members tend to follow their leader's destination, in proportion to the group's cohesion.
    const group = ctx.groupOf(agent), leader = group?.leader;
    if (group && leader && leader !== agent && !leader.leaving && leader.dest && leader.dest.category !== "Exit" && rand() < group.cohesion / 100 && ok(leader.dest)) return leader.dest;

    // Wandering tendency: sometimes stroll somewhere open instead of heading to a building.
    const bias = ctx.objective.categoryBias.Wander ?? 1;
    const wanderChance = 0.04 + 0.3 * (agent.tendencies.wandering ?? 50) / 100 * (1 + (bias - 1) * ctx.objective.strength / 100);
    if (rand() < wanderChance) { const w = wanderDestination(agent, ctx); if (w) return w; }

    let total = 0;
    for (const d of destinations) if (ok(d)) total += destinationScore(agent, d, ctx);
    if (total > 0) {
      let pick = rand() * total;
      for (const d of destinations) {
        if (!ok(d)) continue;
        pick -= destinationScore(agent, d, ctx);
        if (pick <= 0) return d;
      }
    }
    // Nothing to visit (no buildings, or all unreachable): wander to a random reachable spot.
    return wanderDestination(agent, ctx);
  },

  decideNextAction(agent, ctx) {
    this.evaluateEnvironment(agent, ctx);
    if (ctx.config.stayMinutes > 0 && ctx.time - agent.spawnTime > ctx.config.stayMinutes * 60) return { type: "leave" };
    // Stopping frequency: an occasional short pause (to look around, tie a shoe) before moving on.
    if (agent.lastDestId !== null && ctx.rand() < 0.15 * (agent.tendencies.stopping ?? 50) / 100) return { type: "wait", seconds: 3 + ctx.rand() * 5 };
    const dest = this.selectDestination(agent, ctx);
    return dest ? { type: "goto", dest } : { type: "wait", seconds: 3 };
  },

  handleArrival(agent, dest, ctx) {
    const { rand, config } = ctx;
    // Open areas and continuous locations have no fixed visit: just a short linger.
    if (dest.category === "Wander" || dest.visit.mode === "continuous") {
      const base = (dest.category === "Wander" ? 2 : config.dwellSeconds) * (0.7 + rand() * 0.6);
      return { type: "visit", plan: { seconds: base, baseSeconds: base, factor: 1, terms: [] } };
    }
    // Base length from the location's distribution, then a bounded trait/context modifier.
    const minutes = sampleMinutes(dest.visit, rand);
    const baseSeconds = minutes * 60 * config.visitTimeScale;
    const group = ctx.groupOf(agent);
    const { factor, terms } = durationModifier(agent.tendencies, agent.reactions, {
      affinity: interestMatch(agent.interests, dest.labels),
      photoMatch: interestMatch(agent.interests, dest.labels, "photography") ?? 0,
      grouped: !!group && group.members.length > 1,
      crowdRatio: dest.capacity > 0 ? ctx.occupancy(dest.itemId) / dest.capacity : 0,
      minutesInPark: (ctx.time - agent.spawnTime) / 60,
    }, ctx.durations);
    let seconds = baseSeconds * factor;
    const parts = terms.slice();
    // A planned departure from the park wins over a long stay.
    if (config.stayMinutes > 0) {
      const left = config.stayMinutes * 60 - (ctx.time - agent.spawnTime);
      if (left < seconds) { seconds = Math.min(seconds, Math.max(seconds * 0.25, left * 0.8)); parts.push({ label: "Leaving soon", value: seconds / (baseSeconds * factor) - 1 }); }
    }
    // Groups stay roughly together: blend towards the time the leader will leave this same location.
    const leader = group?.leader;
    if (group && leader && leader !== agent && leader.visit && leader.visit.locationId === dest.itemId) {
      const remaining = Math.max(5, leader.visit.expectedDepartureTime - ctx.time), w = group.cohesion / 100;
      const blended = seconds * (1 - w) + remaining * w;
      parts.push({ label: "Group", value: blended / seconds - 1 });
      seconds = blended;
    }
    seconds = Math.max(1, seconds);
    return { type: "visit", plan: { seconds, baseSeconds, factor: seconds / Math.max(1, baseSeconds), terms: parts } };
  },

  decideVisitEnd(agent, ctx) {
    const v = agent.visit;
    if (!v || v.extensions >= ctx.durations.maxExtensions) return 0;
    const group = ctx.groupOf(agent), leader = group?.leader;
    // Stay for a group-mate who is still enjoying the same place.
    if (group && leader && leader !== agent && leader.visit && leader.visit.locationId === v.locationId) {
      const remaining = leader.visit.expectedDepartureTime - ctx.time;
      if (remaining > 2 && ctx.rand() < group.cohesion / 100) return Math.min(remaining + ctx.rand() * 10, 300 * ctx.config.visitTimeScale + 10);
    }
    if (ctx.config.stayMinutes > 0 && ctx.config.stayMinutes * 60 - (ctx.time - agent.spawnTime) < v.sampledDuration) return 0;
    const dest = ctx.destinations.find(d => d.itemId === v.locationId);
    const affinity = dest ? interestMatch(agent.interests, dest.labels) ?? 0.4 : 0.4;
    const chance = (0.1 + 0.4 * affinity) * (1 - (agent.tendencies.urgency ?? 50) / 200);
    return ctx.rand() < chance ? v.sampledDuration * (0.15 + ctx.rand() * 0.15) : 0;
  },
};

export const behaviors: Record<string, AgentBehavior> = { [generalVisitor.id]: generalVisitor };
