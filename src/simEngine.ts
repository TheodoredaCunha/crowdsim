// Owns the agents, the clock and the update loop. It has no React or drawing code: a UI calls advance() each
// animation frame and reads `agents` directly, so moving agents never causes React state updates.
import type { ParkState } from "./types";
import { UNIT_METERS } from "./terrain";
import { NavGraph, buildDestinations, buildEntrances, type EntrancePoint } from "./simNav";
import { defaultSimConfig, type Agent, type AgentGroup, type Destination, type SimConfig, type SimStats } from "./simTypes";
import { behaviors, type Action, type BehaviorContext, type VisitPlan } from "./simBehavior";
import { ARRIVED, BLOCKED, SpatialHash, moveAgent } from "./simMovement";
import { Spawner } from "./simSpawner";
import {
  buildSpawnPlan, defaultAgentSettings, peekFromPlan, planRemaining, resolvePopulation, sampleTraits,
  type AgentArchetype, type AgentSettings, type SpawnPlan,
} from "./agentTypes";
import { CONTINUOUS_VISIT, gaussian } from "./visitDuration";

const MAX_STEP = 0.1;       // simulation seconds per fixed update
const MAX_FRAME = 0.1;      // real seconds of a frame we are willing to simulate (avoids a death spiral after a stall)
export const SPEEDS = [1, 2, 4, 8];
type GroupSeed = { archetype: AgentArchetype; size: number };

// Small seeded generator so a run can be reproduced.
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export class SimulationEngine {
  config: SimConfig = { ...defaultSimConfig };
  settings: AgentSettings = defaultAgentSettings();
  status: "idle" | "running" | "paused" = "idle";
  speed = 1;
  time = 0;
  totalSpawned = 0;
  agents: Agent[] = [];
  nav: NavGraph | null = null;
  destinations: Destination[] = [];
  entrances: EntrancePoint[] = [];
  groups = new Map<string, AgentGroup>();
  /** Per-archetype spawn targets for the current run. */
  plan: SpawnPlan = [];

  private rand = mulberry32(1);
  private nextId = 1;
  private nextGroup = 1;
  private spawner = new Spawner();
  private hash = new SpatialHash();
  private scratch: Agent[] = [];
  private occupied = new Map<string, number>();
  private archetypes = new Map<string, AgentArchetype>();
  private burst = 0;
  private burstCursor = 0;
  private pending: { groupId: string; archetypeId: string; remaining: number; entrance: EntrancePoint } | null = null;
  private ctx: BehaviorContext = this.makeCtx();

  private makeCtx(): BehaviorContext {
    const active = this.settings.objectives.find(o => o.id === this.settings.activeObjectiveId) ?? this.settings.objectives[0];
    return {
      time: this.time, config: this.config, nav: this.nav as unknown as NavGraph, destinations: this.destinations,
      objective: active, durations: this.settings.durations, rand: () => this.rand(),
      occupancy: id => this.occupied.get(id) ?? 0, groupOf: a => (a.groupId ? this.groups.get(a.groupId) ?? null : null),
    };
  }

  /** Builds the navigation data from the park without starting; used for the debug overlay before Start. */
  prepare(park: ParkState) {
    if (this.status !== "idle") return;
    this.nav = NavGraph.build(park);
    this.destinations = buildDestinations(park, this.nav);
    this.entrances = buildEntrances(park, this.nav);
    this.ctx = this.makeCtx();
  }

  start(park: ParkState, config: SimConfig, settings: AgentSettings = this.settings) {
    this.status = "idle";
    this.setConfig(config);
    this.setAgentSettings(settings);
    this.prepare(park);
    this.reset();
    this.status = "running";
  }
  pause() { if (this.status === "running") this.status = "paused"; }
  resume() { if (this.status === "paused") this.status = "running"; }
  stop() { this.reset(); this.status = "idle"; }
  setConfig(config: SimConfig) { this.config = { ...config }; this.ctx.config = this.config; }
  /** Archetypes, population and objective. Objective and duration bounds apply live; the population plan is read on start. */
  setAgentSettings(settings: AgentSettings) {
    this.settings = settings;
    this.archetypes = new Map(settings.archetypes.map(a => [a.id, a]));
    const fresh = this.makeCtx();
    this.ctx.objective = fresh.objective; this.ctx.durations = fresh.durations;
  }

  private reset() {
    this.agents = []; this.time = 0; this.totalSpawned = 0; this.nextId = 1; this.nextGroup = 1;
    this.rand = mulberry32(this.config.seed);
    this.spawner.reset();
    this.groups.clear(); this.occupied.clear(); this.pending = null; this.burstCursor = 0;
    this.plan = buildSpawnPlan(this.settings.population, this.settings.archetypes);
    const total = resolvePopulation(this.settings.population, this.settings.archetypes).total;
    this.burst = this.settings.spawn.gradual ? Math.min(this.settings.spawn.initialPopulation, total) : Infinity;
    this.ctx = this.makeCtx();
  }

  /** How many more visitors may enter right now: limited by the in-park cap and by the population plan. */
  private room() { return Math.max(0, Math.min(this.config.maxVisitors - this.agents.length, planRemaining(this.plan))); }

  /** Called once per animation frame with the real elapsed seconds. */
  advance(realDt: number) {
    if (this.status !== "running" || !this.nav) return;
    let remaining = Math.min(realDt, MAX_FRAME) * this.speed;
    while (remaining > 1e-6) { const dt = Math.min(remaining, MAX_STEP); this.step(dt); remaining -= dt; }
  }

  private step(dt: number) {
    const nav = this.nav!;
    this.time += dt; this.ctx.time = this.time;
    this.hash.clear();
    for (const a of this.agents) if (!a.hidden) this.hash.insert(a);
    this.spawn(dt);
    for (let i = this.agents.length - 1; i >= 0; i--) {
      const a = this.agents[i];
      behaviors[a.behaviorId].updateNeeds(a, this.ctx, dt);
      if (a.ghost > 0) a.ghost = Math.max(0, a.ghost - dt);
      if (a.state === "choosing") this.decide(a);
      if (a.state === "walking") {
        const result = moveAgent(a, nav, this.hash, dt, this.scratch);
        if (result === ARRIVED && this.arrive(a)) { this.removeFromGroup(a); this.agents[i] = this.agents[this.agents.length - 1]; this.agents.pop(); }
        else if (result === BLOCKED) this.repath(a);
      } else if (a.state === "visiting" || a.state === "idle") {
        a.speed = 0; a.timer -= dt;
        if (a.visit) a.visit.elapsed = this.time - a.visit.enteredAt;
        if (a.timer <= 0) this.finishWait(a);
      }
    }
  }

  private spawn(dt: number) {
    const usable = this.entrances.filter(e => e.node >= 0);
    if (!usable.length) return;
    // Initial population: placed straight away (as many as fit; the rest follows as space frees up).
    let fails = 0;
    while (this.burst > 0 && this.room() > 0 && fails < usable.length) {
      if (this.spawnVisitor(usable[this.burstCursor++ % usable.length])) { this.burst--; this.totalSpawned++; fails = 0; } else fails++;
    }
    if (!this.settings.spawn.gradual) return;
    this.totalSpawned += this.spawner.update(dt, this.config, this.entrances, this.room(), e => this.spawnVisitor(e));
  }

  // Decides who arrives next (an individual or part of a group) and places them at an entrance.
  private spawnVisitor(entrance: EntrancePoint): boolean {
    const pending = this.pending;
    const archetypeId = pending ? pending.archetypeId : peekFromPlan(this.plan, this.rand);
    if (!archetypeId) return false;
    const arch = this.archetypes.get(archetypeId);
    let group: GroupSeed | null = null;
    if (!pending && arch && this.settings.spawn.groupSpawning && arch.social.groupSize[1] > 1 && this.rand() * 100 < arch.social.groupProbability) {
      const entry = this.plan.find(p => p.archetypeId === archetypeId)!;
      const size = Math.min(entry.target - entry.spawned, arch.social.groupSize[0] + Math.floor(this.rand() * (arch.social.groupSize[1] - arch.social.groupSize[0] + 1)));
      if (size > 1) group = { archetype: arch, size };
    }
    const at = pending ? pending.entrance : entrance;
    const agent = this.spawnAt(at, archetypeId, arch, pending ? pending.groupId : group ? `g${this.nextGroup}` : null);
    if (!agent) return false;
    this.plan.find(p => p.archetypeId === archetypeId)!.spawned++;
    if (group) this.beginGroup(group, agent, at);
    else if (pending) { this.joinGroup(agent); if (--pending.remaining <= 0) this.pending = null; }
    return true;
  }

  private beginGroup(g: GroupSeed, leader: Agent, entrance: EntrancePoint) {
    const id = leader.groupId!; this.nextGroup++;
    this.groups.set(id, { id, leader, members: [leader], cohesion: g.archetype.social.cohesion, formation: g.archetype.social.formation });
    this.pending = { groupId: id, archetypeId: g.archetype.id, remaining: g.size - 1, entrance };
  }

  private joinGroup(a: Agent) {
    const g = this.groups.get(a.groupId!);
    if (!g) { a.groupId = null; return; }
    g.members.push(a);
    this.electLeader(g);
  }

  // The member with the strongest leadership trait leads; followers copy the leader's destinations.
  private electLeader(g: AgentGroup) {
    let best: Agent | null = null;
    for (const m of g.members) if (!best || m.leadership > best.leadership) best = m;
    g.leader = best;
  }

  private removeFromGroup(a: Agent) {
    if (!a.groupId) return;
    const g = this.groups.get(a.groupId);
    a.groupId = null;
    if (!g) return;
    g.members = g.members.filter(m => m !== a);
    if (g.members.length < 2 && !(this.pending && this.pending.groupId === g.id)) { for (const m of g.members) m.groupId = null; this.groups.delete(g.id); }
    else this.electLeader(g);
  }

  // Creates a visitor just inside an entrance, unless another visitor already occupies the spot.
  private spawnAt(e: EntrancePoint, archetypeId: string, arch: AgentArchetype | undefined, groupId: string | null): Agent | null {
    const nav = this.nav!;
    for (let tries = 0; tries < 8; tries++) {
      const x = nav.cx(e.node) + (this.rand() - 0.5) * nav.cell * 0.7, y = nav.cy(e.node) + (this.rand() - 0.5) * nav.cell * 0.7;
      const n = this.hash.query(x, y, this.scratch);
      let free = true;
      for (let k = 0; k < n && free; k++) free = Math.hypot(this.scratch[k].x - x, this.scratch[k].y - y) >= 6;
      if (!free) continue;
      // Each visitor gets its own values, drawn from its archetype (neutral when it has none).
      const traits = arch ? sampleTraits(arch, this.rand) : { interests: {}, tendencies: {}, reactions: {} };
      const pace = 0.7 + 0.6 * (traits.tendencies.walkingSpeed ?? 50) / 100;
      const spread = 1 + (this.rand() - 0.5) * 2 * (arch ? arch.advanced.speedVariation : 15) / 100;
      const a: Agent = {
        id: this.nextId++, behaviorId: "general-visitor", archetypeId, color: arch?.color ?? "#2f7d4f", ...traits,
        leadership: (arch?.social.leaderTendency ?? 50) + gaussian(this.rand) * 15, groupId, currentLocationId: null, visit: null, visited: new Set(),
        x, y, z: nav.height[e.node], dir: 0,
        baseSpeed: this.config.walkSpeed / UNIT_METERS * pace * spread, speed: 0,
        state: "choosing", leaving: false, hidden: false, dest: null, lastDestId: null, route: [], routeIndex: 0,
        spawnTime: this.time, timer: 0, stuck: 0, ghost: 0, node: e.node,
      };
      this.agents.push(a); this.hash.insert(a);
      return a;
    }
    return null;
  }

  private decide(a: Agent) {
    this.apply(a, behaviors[a.behaviorId].decideNextAction(a, this.ctx));
  }

  private apply(a: Agent, action: Action) {
    if (action.type === "wait") { a.state = "idle"; a.timer = action.seconds; a.speed = 0; return; }
    if (action.type === "leave") {
      a.leaving = true;
      const exit = this.nearestExit(a);
      if (!exit) { a.leaving = false; a.state = "idle"; a.timer = 5; return; }
      this.routeTo(a, exit);
      return;
    }
    this.routeTo(a, action.dest);
  }

  private nearestExit(a: Agent): Destination | null {
    const nav = this.nav!;
    let best: Destination | null = null, bestD = Infinity;
    for (const e of this.entrances) {
      if (!nav.reachable(a.node, e.node)) continue;
      const d = Math.hypot(e.x - a.x, e.y - a.y);
      if (d < bestD) { bestD = d; best = { id: `exit-${e.id}`, itemId: e.id, name: e.name, category: "Exit", x: nav.cx(e.node), y: nav.cy(e.node), node: e.node, capacity: 0, weight: 0, available: true, visit: CONTINUOUS_VISIT, labels: [] }; }
    }
    return best;
  }

  private routeTo(a: Agent, dest: Destination) {
    const path = this.nav!.findPath(a.node, dest.node);
    if (!path) { a.lastDestId = dest.id; a.state = "idle"; a.timer = 2; a.speed = 0; return; }
    a.dest = dest; a.route = this.nav!.toRoute(path); a.routeIndex = 0; a.state = "walking"; a.stuck = 0;
  }

  // Route could not be followed (rare): plan again from where we are, passing through neighbours for a moment.
  private repath(a: Agent) {
    a.stuck = 0; a.ghost = 3;
    if (a.dest) this.routeTo(a, a.dest); else a.state = "choosing";
  }

  /** Returns true when the agent has left the park and should be removed. */
  private arrive(a: Agent): boolean {
    const dest = a.dest;
    if (a.leaving) return true;
    a.route = []; a.routeIndex = 0; a.speed = 0;
    if (!dest) { a.state = "choosing"; return false; }
    const action = behaviors[a.behaviorId].handleArrival(a, dest, this.ctx);
    a.lastDestId = dest.id;
    a.x = dest.x; a.y = dest.y;
    if (dest.itemId) a.visited.add(dest.itemId);
    a.hidden = dest.itemId !== "" && dest.category !== "Wander";
    a.state = "visiting";
    if (action.type === "visit") this.beginVisit(a, dest, action.plan);
    else a.timer = action.type === "wait" ? action.seconds : 0;
    return false;
  }

  // The duration is sampled once, here, and kept in the agent's visit state; it is never rerolled per frame.
  private beginVisit(a: Agent, dest: Destination, plan: VisitPlan) {
    a.timer = plan.seconds;
    if (!dest.itemId || dest.category === "Wander") return;
    a.currentLocationId = dest.itemId;
    a.visit = {
      locationId: dest.itemId, enteredAt: this.time, sampledDuration: plan.seconds, expectedDepartureTime: this.time + plan.seconds,
      elapsed: 0, extensions: 0, status: "active", factor: plan.factor, terms: plan.terms,
    };
    this.occupied.set(dest.itemId, (this.occupied.get(dest.itemId) ?? 0) + 1);
  }

  // A timer ran out: a planned pause ends, or a visit reaches its expected departure and the agent decides to leave or stay on.
  private finishWait(a: Agent) {
    const v = a.visit;
    if (v) {
      const extra = behaviors[a.behaviorId].decideVisitEnd(a, this.ctx);
      if (extra > 0) { v.extensions++; v.status = "extended"; v.expectedDepartureTime = this.time + extra; a.timer = extra; return; }
      v.status = "ready_to_leave";
      if (a.currentLocationId) this.occupied.set(a.currentLocationId, Math.max(0, (this.occupied.get(a.currentLocationId) ?? 1) - 1));
      a.visit = null; a.currentLocationId = null;
    }
    a.hidden = false; a.state = "choosing";
  }

  stats(): SimStats {
    let speed = 0, moving = 0;
    const byArchetype: Record<string, number> = {};
    for (const a of this.agents) { speed += a.speed; if (a.state === "walking" && a.speed > 0.5) moving++; byArchetype[a.archetypeId] = (byArchetype[a.archetypeId] ?? 0) + 1; }
    return {
      byArchetype, planned: this.plan.reduce((s, p) => s + p.target, 0), groups: this.groups.size,
      inPark: this.agents.length, totalSpawned: this.totalSpawned, elapsed: this.time,
      avgSpeed: this.agents.length ? speed / this.agents.length * UNIT_METERS : 0, moving, status: this.status,
      nodes: this.nav?.size ?? 0, walkable: this.nav?.walkableCount ?? 0, destinations: this.destinations.length, entrances: this.entrances.filter(e => e.node >= 0).length,
    };
  }
}
