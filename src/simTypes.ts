// Shared simulation types. The sim* modules never depend on React or the renderer.
import type { ModifierTerm, VisitDurationConfig } from "./visitDuration";
import type { Formation } from "./agentTypes";

export type SimConfig = {
  spawnInterval: number;  // simulation seconds between visitors
  maxVisitors: number;    // population cap
  dwellSeconds: number;   // average time spent at a destination
  stayMinutes: number;    // minutes in the park before leaving; 0 = never leave
  walkSpeed: number;      // average walking speed in metres per second
  seed: number;           // random seed so runs can be reproduced
  visitTimeScale: number; // multiplies every location's visit duration (1 = real minutes, 0.1 = ten times shorter)
};

export const defaultSimConfig: SimConfig = { spawnInterval: 2, maxVisitors: 200, dwellSeconds: 20, stayMinutes: 0, walkSpeed: 2.5, seed: 1, visitTimeScale: 1 };

export function normalizeSimConfig(raw: unknown): SimConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const num = (k: keyof SimConfig, min: number, max: number) => {
    const v = r[k];
    return typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : defaultSimConfig[k];
  };
  return {
    spawnInterval: num("spawnInterval", 0.1, 600), maxVisitors: Math.round(num("maxVisitors", 0, 2000)),
    dwellSeconds: num("dwellSeconds", 0, 3600), stayMinutes: num("stayMinutes", 0, 600),
    walkSpeed: num("walkSpeed", 0.2, 10), seed: Math.round(num("seed", 0, 1e9)), visitTimeScale: num("visitTimeScale", 0.01, 10),
  };
}

/** How a waypoint is reached from the previous one. */
export type LinkKind = "walk" | "ramp" | "stairs";

export type Waypoint = { x: number; y: number; z: number; link: LinkKind };

export type AgentState = "choosing" | "walking" | "visiting" | "idle";

/** Runtime record of the visit an agent is currently making. The duration is sampled once, on entry. */
export type AgentVisitState = {
  locationId: string;
  enteredAt: number;            // simulation seconds
  sampledDuration: number;      // seconds, after trait/context modifiers
  expectedDepartureTime: number;
  elapsed: number;              // seconds spent so far
  extensions: number;
  status: "active" | "ready_to_leave" | "extended";
  factor: number;               // combined modifier that was applied
  terms: ModifierTerm[];        // what contributed to it, for inspection
};

export type Agent = {
  id: number;
  behaviorId: string;
  archetypeId: string;
  color: string;
  interests: Record<string, number>;
  tendencies: Record<string, number>;
  reactions: Record<string, number>;
  groupId: string | null;
  currentLocationId: string | null;
  visit: AgentVisitState | null;
  visited: Set<string>;
  leadership: number;   // decides who leads a group

  x: number; y: number;
  z: number;            // elevation in metres
  dir: number;          // heading in radians
  baseSpeed: number;    // personal walking speed, map units per second
  speed: number;        // speed achieved during the last step
  state: AgentState;
  leaving: boolean;     // heading for an exit; removed on arrival
  hidden: boolean;      // inside a building
  dest: Destination | null;
  lastDestId: string | null;
  route: Waypoint[];
  routeIndex: number;
  spawnTime: number;
  timer: number;        // seconds remaining while visiting or idle
  stuck: number;        // seconds spent making no progress
  ghost: number;        // seconds during which agent ignores neighbours to clear a jam
  node: number;         // navigation node under the agent
};

export type AgentGroup = { id: string; leader: Agent | null; members: Agent[]; cohesion: number; formation: Formation };

export type Destination = {
  id: string;
  itemId: string;
  name: string;
  category: string;     // Ride | Restaurant | Shop | Toilet | Service | Other | Wander | Exit
  x: number; y: number;
  node: number;
  capacity: number;
  weight: number;
  available: boolean;
  visit: VisitDurationConfig;
  labels: string[];     // building labels that agents' interests are matched against
};

export type SimStats = {
  byArchetype: Record<string, number>;   // visitors in the park per archetype id
  planned: number;                       // total visitors this run will spawn
  groups: number;
  inPark: number; totalSpawned: number; elapsed: number;
  avgSpeed: number;     // metres per second across agents in the park
  moving: number;
  status: "idle" | "running" | "paused";
  nodes: number; walkable: number; destinations: number; entrances: number;
};
