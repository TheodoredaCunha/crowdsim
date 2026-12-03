// Movement and lightweight collision avoidance. Works on agents and the navigation graph only.
import { STEP_UP, type NavGraph } from "./simNav";
import type { Agent } from "./simTypes";

export const AGENT_RADIUS = 4;
const SEPARATION_RADIUS = 10;
const LOOK_AHEAD = 15;
const HASH_CELL = 24;
const MIN_SLOW = 0.08;
const SPEED_FACTOR = { walk: 1, ramp: 0.85, stairs: 0.6 };

export const MOVING = 0, ARRIVED = 1, BLOCKED = 2;

/** Uniform grid so neighbour queries only look at nearby agents instead of everyone. */
export class SpatialHash {
  private cells = new Map<number, Agent[]>();
  private key(cx: number, cy: number) { return cx * 100003 + cy; }
  clear() { for (const list of this.cells.values()) list.length = 0; }
  insert(a: Agent) {
    const k = this.key(Math.floor(a.x / HASH_CELL), Math.floor(a.y / HASH_CELL));
    const list = this.cells.get(k);
    list ? list.push(a) : this.cells.set(k, [a]);
  }
  /** Fills `out` with agents in the 3x3 cells around (x, y) and returns how many were found. */
  query(x: number, y: number, out: Agent[]): number {
    const cx = Math.floor(x / HASH_CELL), cy = Math.floor(y / HASH_CELL);
    let n = 0;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const list = this.cells.get(this.key(cx + i, cy + j));
      if (list) for (let k = 0; k < list.length; k++) out[n++] = list[k];
    }
    return n;
  }
}

/**
 * Advances an agent along its route by dt seconds.
 * Steering = head for the next waypoint, slow down for someone directly ahead, and get pushed gently away from
 * people who are too close. Agents that make no progress for a while ignore each other briefly ("ghost") so a
 * head-on jam in a narrow gap always clears.
 */
export function moveAgent(a: Agent, nav: NavGraph, hash: SpatialHash, dt: number, scratch: Agent[]): number {
  const wp = a.route[a.routeIndex];
  if (!wp) { a.speed = 0; return ARRIVED; }
  const dx = wp.x - a.x, dy = wp.y - a.y, d = Math.hypot(dx, dy);
  const last = a.routeIndex === a.route.length - 1;
  if (d <= (last ? 3 : Math.max(3, a.baseSpeed * dt))) {
    a.x = wp.x; a.y = wp.y; a.z = wp.z;
    a.routeIndex++;
    return a.routeIndex >= a.route.length ? ARRIVED : MOVING;
  }
  const ux = dx / d, uy = dy / d;
  a.dir = Math.atan2(uy, ux);
  const linked = wp.link !== "walk";
  const speed = a.baseSpeed * SPEED_FACTOR[wp.link];
  let slow = 1, sx = 0, sy = 0;
  // Personal-space preference widens or narrows the gap this agent keeps from others.
  const sep = SEPARATION_RADIUS * (0.7 + 0.6 * (a.tendencies.personalSpace ?? 50) / 100);
  if (!linked && a.ghost <= 0) {
    const n = hash.query(a.x, a.y, scratch);
    for (let k = 0; k < n; k++) {
      const o = scratch[k];
      if (o === a || Math.abs(o.z - a.z) > 1) continue;
      const ox = a.x - o.x, oy = a.y - o.y, dd = Math.hypot(ox, oy);
      if (dd < 0.001) { sx += Math.cos(a.id); sy += Math.sin(a.id); continue; }
      if (dd < sep) { const w = (sep - dd) / sep; sx += ox / dd * w; sy += oy / dd * w; }
      // Someone in front of us: ease off so we queue behind them instead of walking through.
      if (dd < LOOK_AHEAD && (-ox * ux - oy * uy) / dd > 0.6) slow = Math.min(slow, Math.max(MIN_SLOW, (dd - AGENT_RADIUS * 2) / (LOOK_AHEAD - AGENT_RADIUS * 2)));
    }
  }
  const nx = a.x + (ux * speed * slow + sx * speed * 0.6) * dt, ny = a.y + (uy * speed * slow + sy * speed * 0.6) * dt;
  const px = a.x, py = a.y;
  if (linked) { a.x = nx; a.y = ny; }
  else if (canStand(nav, a, nx, ny)) { a.x = nx; a.y = ny; }
  else if (canStand(nav, a, nx, a.y)) a.x = nx;
  else if (canStand(nav, a, a.x, ny)) a.y = ny;
  const moved = Math.hypot(a.x - px, a.y - py);
  a.speed = moved / dt;

  if (linked) {
    // Climb gradually along the ramp or stairs.
    const from = a.route[a.routeIndex - 1] ?? a, len = Math.hypot(wp.x - from.x, wp.y - from.y) || 1;
    const t = Math.min(1, Math.max(0, 1 - Math.hypot(wp.x - a.x, wp.y - a.y) / len));
    a.z = from.z + (wp.z - from.z) * t;
  } else a.z = wp.z;
  const node = nav.cellAt(a.x, a.y);
  if (node >= 0 && nav.walkable[node]) a.node = node;

  if (moved < a.baseSpeed * dt * 0.05) a.stuck += dt; else a.stuck = Math.max(0, a.stuck - dt * 2);
  if (a.stuck > 2.5 && a.ghost <= 0) a.ghost = 2;
  return a.stuck > 10 ? BLOCKED : MOVING;
}

// An agent may only step onto walkable ground at a height it can step across.
function canStand(nav: NavGraph, a: Agent, x: number, y: number) {
  const n = nav.cellAt(x, y);
  if (n < 0 || !nav.walkable[n]) return false;
  return n === a.node || Math.abs(nav.height[n] - nav.height[a.node]) <= STEP_UP;
}
