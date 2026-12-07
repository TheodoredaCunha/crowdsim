// Navigation graph + A* pathfinding. Pure data/logic: no React, no rendering.
//
// The park has no drawn paths: everything that is not a tree, building or obstacle is walkable. The walkable
// world is therefore rasterised into a grid of nodes (one per cell). Each node stores its elevation, and
// neighbouring nodes are only linked when the height difference is small enough to step across. Ramps and
// staircases from the terrain editor become explicit links between the nodes at their two ends, so levels are
// never joined merely because they sit next to each other.
import type { MapItem, ParkState, Point, Shape } from "./types";
import { shapeBounds } from "./buildings";
import { CELL, connectors, elevationAt, pointInPolygon } from "./terrain";
import type { Destination, LinkKind, Waypoint } from "./simTypes";
import { defaultVisit } from "./visitDuration";

/** Largest height difference (metres) between neighbouring cells that a visitor can simply step across. */
export const STEP_UP = 0.3;
const SAME_LEVEL = 0.01;
const LINK_HEIGHT_TOLERANCE = 0.05;
const MAX_CELLS = 60000;
const PAD = 240;
const SEARCH_RING = 6;

export type NavLink = {
  id: string; name: string; kind: "ramp" | "stairs";
  from: number; to: number;          // node indices, -1 when an end does not touch walkable ground at the right height
  a: Point; b: Point; za: number; zb: number;  // real endpoints of the ramp/staircase
  distance: number; cost: number; elevationDiff: number; accessible: boolean;
};

export type NavEdge = { to: number; distance: number; cost: number; elevationDiff: number; type: "path" | "ramp" | "stairs"; accessible: boolean };

const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];

export class NavGraph {
  readonly cell: number;
  readonly cols: number;
  readonly rows: number;
  readonly originX: number;
  readonly originY: number;
  readonly walkable: Uint8Array;
  readonly height: Float32Array;     // metres
  readonly comp: Int32Array;         // connected-component id, -1 when blocked
  readonly links: NavLink[] = [];    // one entry per ramp/staircase (debug + export)
  private linkOut = new Map<number, NavLink[]>();
  private compStart: Int32Array = new Int32Array(0);
  private compNodes: Int32Array = new Int32Array(0);
  walkableCount = 0;

  // A* scratch buffers, reused between searches to avoid allocating in the simulation loop.
  private g: Float32Array;
  private parent: Int32Array;
  private seen: Uint32Array;
  private closed: Uint32Array;
  private stamp = 0;
  private heapN: number[] = [];
  private heapF: number[] = [];
  private nbNodes = new Int32Array(24);
  private nbCosts = new Float32Array(24);

  private constructor(cell: number, cols: number, rows: number, originX: number, originY: number) {
    this.cell = cell; this.cols = cols; this.rows = rows; this.originX = originX; this.originY = originY;
    const n = cols * rows;
    this.walkable = new Uint8Array(n); this.height = new Float32Array(n); this.comp = new Int32Array(n).fill(-1);
    this.g = new Float32Array(n); this.parent = new Int32Array(n); this.seen = new Uint32Array(n); this.closed = new Uint32Array(n);
  }

  get size() { return this.cols * this.rows; }

  /** Builds the graph from the editor's park data. */
  static build(park: ParkState): NavGraph {
    // Bounds cover every item, elevation zone and connector, plus room to wander.
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const include = (x: number, y: number) => { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); };
    for (const i of park.items) { const r = Math.hypot(i.w, i.h) / 2; include(i.x + i.w / 2 - r, i.y + i.h / 2 - r); include(i.x + i.w / 2 + r, i.y + i.h / 2 + r); }
    for (const z of park.terrain.zones) z.polygon.forEach(p => include(p.x, p.y));
    for (const c of [...park.terrain.ramps, ...park.terrain.stairs]) c.points.forEach(p => include(p.x, p.y));
    for (const c of park.terrain.paint) { include(c.cx * CELL, c.cy * CELL); include((c.cx + 1) * CELL, (c.cy + 1) * CELL); }
    if (minX === Infinity) { minX = 0; minY = 0; maxX = 800; maxY = 600; }
    minX -= PAD; minY -= PAD; maxX += PAD; maxY += PAD;

    let cell = CELL;
    while (Math.ceil((maxX - minX) / cell) * Math.ceil((maxY - minY) / cell) > MAX_CELLS) cell *= 2;
    const originX = Math.floor(minX / cell) * cell, originY = Math.floor(minY / cell) * cell;
    const nav = new NavGraph(cell, Math.ceil((maxX - originX) / cell), Math.ceil((maxY - originY) / cell), originX, originY);

    nav.walkable.fill(1);
    for (let i = 0; i < nav.size; i++) nav.height[i] = elevationAt(park.terrain, { x: nav.cx(i), y: nav.cy(i) });
    for (const item of park.items) nav.block(item);
    for (let i = 0; i < nav.size; i++) if (nav.walkable[i]) nav.walkableCount++;
    nav.addLinks(park);
    nav.labelComponents();
    return nav;
  }

  /* ---------- geometry helpers ---------- */
  cx(i: number) { return this.originX + (i % this.cols) * this.cell + this.cell / 2; }
  cy(i: number) { return this.originY + Math.floor(i / this.cols) * this.cell + this.cell / 2; }
  cellAt(x: number, y: number) {
    const col = Math.floor((x - this.originX) / this.cell), row = Math.floor((y - this.originY) / this.cell);
    return col < 0 || row < 0 || col >= this.cols || row >= this.rows ? -1 : row * this.cols + col;
  }
  isWalkable(i: number) { return i >= 0 && this.walkable[i] === 1; }

  /** Nearest walkable node to a point, optionally restricted to a height. Returns -1 if none is close. */
  nearestWalkable(x: number, y: number, height?: number, rings = SEARCH_RING): number {
    const c0 = Math.floor((x - this.originX) / this.cell), r0 = Math.floor((y - this.originY) / this.cell);
    let best = -1, bestD = Infinity, foundRing = -1;
    for (let ring = 0; ring <= rings; ring++) {
      if (foundRing >= 0 && ring > foundRing + 1) break;
      for (let dr = -ring; dr <= ring; dr++) for (let dc = -ring; dc <= ring; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== ring) continue;
        const c = c0 + dc, r = r0 + dr;
        if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) continue;
        const i = r * this.cols + c;
        if (!this.walkable[i]) continue;
        if (height !== undefined && Math.abs(this.height[i] - height) > LINK_HEIGHT_TOLERANCE) continue;
        const d = (this.cx(i) - x) ** 2 + (this.cy(i) - y) ** 2;
        if (d < bestD) { bestD = d; best = i; if (foundRing < 0) foundRing = ring; }
      }
    }
    return best;
  }

  /* ---------- construction ---------- */
  // Marks every cell touched by an obstacle. Five sample points per cell leave a small clearance for agents.
  private block(item: MapItem) {
    if (item.type === "entrance") return;
    const test = blockerTest(item);
    const r = Math.hypot(item.w, item.h) / 2 + this.cell;
    const mx = item.x + item.w / 2, my = item.y + item.h / 2;
    const c0 = Math.max(0, Math.floor((mx - r - this.originX) / this.cell)), c1 = Math.min(this.cols - 1, Math.floor((mx + r - this.originX) / this.cell));
    const r0 = Math.max(0, Math.floor((my - r - this.originY) / this.cell)), r1 = Math.min(this.rows - 1, Math.floor((my + r - this.originY) / this.cell));
    const o = this.cell * 0.31;
    for (let row = r0; row <= r1; row++) for (let col = c0; col <= c1; col++) {
      const i = row * this.cols + col;
      if (!this.walkable[i]) continue;
      const x = this.cx(i), y = this.cy(i);
      if (test(x, y) || test(x + o, y) || test(x - o, y) || test(x, y + o) || test(x, y - o)) this.walkable[i] = 0;
    }
  }

  private addLinks(park: ParkState) {
    for (const c of connectors(park.terrain)) {
      const from = this.nearestWalkable(c.from.point.x, c.from.point.y, c.from.height, 3);
      const to = this.nearestWalkable(c.to.point.x, c.to.point.y, c.to.height, 3);
      const length = Math.hypot(c.to.point.x - c.from.point.x, c.to.point.y - c.from.point.y);
      const between = from >= 0 && to >= 0 ? Math.hypot(this.cx(from) - this.cx(to), this.cy(from) - this.cy(to)) : 0;
      const cost = Math.max(between, length * (c.kind === "stairs" ? 1.6 : 1.2)) + c.verticalDistance * 15;
      const link: NavLink = { id: c.id, name: c.name, kind: c.kind, from, to, a: c.from.point, b: c.to.point, za: c.from.height, zb: c.to.height, distance: length, cost, elevationDiff: c.to.height - c.from.height, accessible: from >= 0 && to >= 0 && from !== to };
      this.links.push(link);
      if (!link.accessible) continue;
      this.addOut(link.from, link);
      this.addOut(link.to, { ...link, from: link.to, to: link.from, a: link.b, b: link.a, za: link.zb, zb: link.za, elevationDiff: -link.elevationDiff });
    }
  }
  private addOut(node: number, link: NavLink) { const l = this.linkOut.get(node); l ? l.push(link) : this.linkOut.set(node, [link]); }
  linkBetween(a: number, b: number) { return this.linkOut.get(a)?.find(l => l.to === b); }

  // Flood fill so "is this destination reachable from here?" is a constant-time comparison.
  private labelComponents() {
    const n = this.size, queue = new Int32Array(n);
    let comps = 0;
    const sizes: number[] = [];
    for (let s = 0; s < n; s++) {
      if (!this.walkable[s] || this.comp[s] >= 0) continue;
      let head = 0, tail = 0, count = 0;
      queue[tail++] = s; this.comp[s] = comps;
      while (head < tail) {
        const i = queue[head++]; count++;
        const k = this.expand(i, this.nbNodes, this.nbCosts);
        for (let m = 0; m < k; m++) { const j = this.nbNodes[m]; if (this.comp[j] < 0) { this.comp[j] = comps; queue[tail++] = j; } }
      }
      sizes.push(count); comps++;
    }
    this.compStart = new Int32Array(comps + 1);
    for (let c = 0; c < comps; c++) this.compStart[c + 1] = this.compStart[c] + sizes[c];
    this.compNodes = new Int32Array(this.compStart[comps]);
    const fill = this.compStart.slice(0, comps);
    for (let i = 0; i < n; i++) if (this.comp[i] >= 0) this.compNodes[fill[this.comp[i]]++] = i;
  }

  /* ---------- queries ---------- */
  /** Writes the traversable neighbours of node i into the buffers and returns how many there are. */
  private expand(i: number, nodes: Int32Array, costs: Float32Array): number {
    const x = i % this.cols, y = (i / this.cols) | 0;
    let n = 0;
    for (let k = 0; k < 8; k++) {
      const nx = x + DX[k], ny = y + DY[k];
      if (nx < 0 || ny < 0 || nx >= this.cols || ny >= this.rows) continue;
      const j = ny * this.cols + nx;
      if (!this.walkable[j]) continue;
      const dh = Math.abs(this.height[j] - this.height[i]);
      if (dh > STEP_UP) continue;
      if (k >= 4) {
        // No cutting corners: both orthogonal cells must also be walkable and steppable.
        const a = y * this.cols + nx, b = ny * this.cols + x;
        if (!this.walkable[a] || !this.walkable[b] || Math.abs(this.height[a] - this.height[i]) > STEP_UP || Math.abs(this.height[b] - this.height[i]) > STEP_UP) continue;
      }
      nodes[n] = j; costs[n] = (k < 4 ? this.cell : this.cell * Math.SQRT2) + dh * 10; n++;
    }
    const out = this.linkOut.get(i);
    if (out) for (const l of out) { nodes[n] = l.to; costs[n] = l.cost; n++; }
    return n;
  }

  /** Public, allocating view of a node's edges: for debugging and future consumers. */
  edges(i: number): NavEdge[] {
    const nodes = new Int32Array(24), costs = new Float32Array(24);
    const n = this.expand(i, nodes, costs);
    const result: NavEdge[] = [];
    for (let k = 0; k < n; k++) {
      const j = nodes[k], link = this.linkBetween(i, j);
      const isLink = !!link && (Math.abs(this.height[i] - this.height[j]) > STEP_UP || Math.hypot(this.cx(i) - this.cx(j), this.cy(i) - this.cy(j)) > this.cell * 1.5);
      result.push({ to: j, distance: Math.hypot(this.cx(i) - this.cx(j), this.cy(i) - this.cy(j)), cost: costs[k], elevationDiff: this.height[j] - this.height[i], type: isLink ? link!.kind : "path", accessible: true });
    }
    return result;
  }

  reachable(a: number, b: number) { return a >= 0 && b >= 0 && this.comp[a] >= 0 && this.comp[a] === this.comp[b]; }

  randomNodeInComponent(node: number, rand: () => number): number {
    const c = this.comp[node];
    if (c < 0) return -1;
    const start = this.compStart[c], size = this.compStart[c + 1] - start;
    return size ? this.compNodes[start + Math.floor(rand() * size)] : -1;
  }
  componentSize(node: number) { const c = this.comp[node]; return c < 0 ? 0 : this.compStart[c + 1] - this.compStart[c]; }

  /** True when a straight walk between two nodes stays on walkable ground at one level. */
  lineClear(a: number, b: number): boolean {
    if (!this.isWalkable(a) || !this.isWalkable(b)) return false;
    const h = this.height[a];
    if (Math.abs(this.height[b] - h) > SAME_LEVEL) return false;
    let col = a % this.cols, row = Math.floor(a / this.cols);
    const endCol = b % this.cols, endRow = Math.floor(b / this.cols);
    const dx = endCol - col, dy = endRow - row, sx = Math.sign(dx), sy = Math.sign(dy);
    const stepX = dx ? 1 / Math.abs(dx) : Infinity, stepY = dy ? 1 / Math.abs(dy) : Infinity;
    let nextX = stepX / 2, nextY = stepY / 2;
    const clear = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= this.cols || y >= this.rows) return false;
      const i = y * this.cols + x;
      return this.walkable[i] === 1 && Math.abs(this.height[i] - h) <= SAME_LEVEL;
    };
    // Visit every crossed cell; a corner crossing also requires both adjoining cells to be clear.
    while (col !== endCol || row !== endRow) {
      if (Math.abs(nextX - nextY) < 1e-12) {
        if (!clear(col + sx, row) || !clear(col, row + sy)) return false;
        col += sx; row += sy; nextX += stepX; nextY += stepY;
      } else if (nextX < nextY) {
        col += sx; nextX += stepX;
      } else {
        row += sy; nextY += stepY;
      }
      if (!clear(col, row)) return false;
    }
    return true;
  }

  /** A* over the grid and links. Returns node indices from start to goal, or null when unreachable. */
  findPath(start: number, goal: number): number[] | null {
    if (!this.isWalkable(start) || !this.isWalkable(goal) || this.comp[start] !== this.comp[goal]) return null;
    if (start === goal) return [start];
    const stamp = ++this.stamp, gx = this.cx(goal), gy = this.cy(goal);
    const heap = this.heapN, hf = this.heapF;
    heap.length = 0; hf.length = 0;
    const push = (node: number, f: number) => {
      let i = heap.length; heap.push(node); hf.push(f);
      while (i > 0) { const p = (i - 1) >> 1; if (hf[p] <= f) break; heap[i] = heap[p]; hf[i] = hf[p]; i = p; }
      heap[i] = node; hf[i] = f;
    };
    const pop = () => {
      const top = heap[0], last = heap.pop()!, lf = hf.pop()!;
      if (heap.length) {
        let i = 0;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= heap.length) break;
          if (c + 1 < heap.length && hf[c + 1] < hf[c]) c++;
          if (hf[c] >= lf) break;
          heap[i] = heap[c]; hf[i] = hf[c]; i = c;
        }
        heap[i] = last; hf[i] = lf;
      }
      return top;
    };
    this.g[start] = 0; this.seen[start] = stamp; this.parent[start] = -1;
    push(start, Math.hypot(this.cx(start) - gx, this.cy(start) - gy));
    while (heap.length) {
      const cur = pop();
      if (this.closed[cur] === stamp) continue;
      this.closed[cur] = stamp;
      if (cur === goal) {
        const path: number[] = [];
        for (let n = goal; n !== -1; n = this.parent[n]) path.push(n);
        return path.reverse();
      }
      const k = this.expand(cur, this.nbNodes, this.nbCosts);
      for (let m = 0; m < k; m++) {
        const j = this.nbNodes[m];
        if (this.closed[j] === stamp) continue;
        const ng = this.g[cur] + this.nbCosts[m];
        if (this.seen[j] !== stamp || ng < this.g[j]) {
          this.seen[j] = stamp; this.g[j] = ng; this.parent[j] = cur;
          push(j, ng + Math.hypot(this.cx(j) - gx, this.cy(j) - gy));
        }
      }
    }
    return null;
  }

  /** Turns a node path into waypoints. Ramps and stairs keep their real endpoints so agents climb along them. */
  toRoute(path: number[], rand?: () => number, groupSide = 0): Waypoint[] {
    const route: Waypoint[] = [];
    let runStart = 0;
    const addWalk = (node: number) => route.push({ x: this.cx(node), y: this.cy(node), z: this.height[node], link: "walk" });
    // Try bounded lateral detours, shrinking or skipping them when the space is constrained.
    const addVariation = (start: number, end: number) => {
      if (!rand || !this.lineClear(start, end)) return;
      const x0 = this.cx(start), y0 = this.cy(start), dx = this.cx(end) - x0, dy = this.cy(end) - y0;
      const length = Math.hypot(dx, dy), count = Math.min(12, Math.floor(length / (this.cell * 5)));
      if (!count) return;
      let previous = start;
      for (let n = 1; n <= count; n++) {
        const fraction = n / (count + 1), side = groupSide || (rand() < 0.5 ? -1 : 1);
        const offset = this.cell * (1.2 + rand() * 1.3) * side;
        for (const scale of [1, 0.6, 0.3]) {
          const candidate = this.cellAt(x0 + dx * fraction - dy / length * offset * scale, y0 + dy * fraction + dx / length * offset * scale);
          if (candidate < 0 || candidate === previous || candidate === end || !this.isWalkable(candidate)) continue;
          if (!this.lineClear(previous, candidate) || !this.lineClear(candidate, end)) continue;
          addWalk(candidate);
          previous = candidate;
          break;
        }
      }
    };
    const flush = (end: number) => {
      // String-pull each level run: skip nodes while a straight line stays clear.
      let i = runStart;
      while (i < end) {
        let j = end;
        while (j > i + 1 && !this.lineClear(path[i], path[j])) j--;
        addVariation(path[i], path[j]);
        addWalk(path[j]);
        i = j;
      }
    };
    for (let k = 0; k < path.length - 1; k++) {
      const a = path[k], b = path[k + 1], link = this.linkBetween(a, b);
      const adjacent = Math.hypot(this.cx(a) - this.cx(b), this.cy(a) - this.cy(b)) <= this.cell * 1.5 && Math.abs(this.height[a] - this.height[b]) <= STEP_UP;
      if (link && !adjacent) {
        flush(k);
        route.push({ x: link.a.x, y: link.a.y, z: link.za, link: "walk" }, { x: link.b.x, y: link.b.y, z: link.zb, link: link.kind as LinkKind });
        route.push({ x: this.cx(b), y: this.cy(b), z: this.height[b], link: "walk" });
        runStart = k + 1;
      }
    }
    flush(path.length - 1);
    return route;
  }
}

/* ---------- obstacle tests ---------- */
function shapeContains(s: Shape, x: number, y: number) {
  if (s.kind === "rect") return x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h;
  if (s.kind === "circle") { const rx = s.w / 2, ry = s.h / 2; return rx > 0 && ry > 0 && ((x - s.x - rx) / rx) ** 2 + ((y - s.y - ry) / ry) ** 2 <= 1; }
  return !!s.points && s.points.length > 2 && pointInPolygon({ x, y }, s.points);
}

export const footprintScale = (i: MapItem) => { const b = shapeBounds(i.shapes || []); return { sx: b.maxX > 0 ? i.w / b.maxX : 1, sy: b.maxY > 0 ? i.h / b.maxY : 1 }; };

// Returns a point-in-obstacle test in world space, honouring rotation and footprint scaling.
function blockerTest(item: MapItem): (x: number, y: number) => boolean {
  const cx = item.x + item.w / 2, cy = item.y + item.h / 2;
  if (item.type === "tree") { const r = item.w * 0.47; return (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r; }
  const rad = -(item.rotation || 0) * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  const shapes = item.shapes?.length ? item.shapes : null;
  const { sx, sy } = footprintScale(item);
  return (x, y) => {
    const dx = x - cx, dy = y - cy;
    const rx = dx * cos - dy * sin + cx, ry = dx * sin + dy * cos + cy;
    if (!shapes) return rx >= item.x && rx <= item.x + item.w && ry >= item.y && ry <= item.y + item.h;
    const lx = (rx - item.x) / sx, ly = (ry - item.y) / sy;
    return shapes.some(s => shapeContains(s, lx, ly));
  };
}

/* ---------- entrances and destinations ---------- */
export type EntrancePoint = { id: string; name: string; x: number; y: number; node: number };

export function buildEntrances(park: ParkState, nav: NavGraph): EntrancePoint[] {
  return park.items.filter(i => i.type === "entrance").map(i => {
    const x = i.x + i.w / 2, y = i.y + i.h / 2;
    return { id: i.id, name: i.name, x, y, node: nav.nearestWalkable(x, y, undefined, 10) };
  });
}

const CATEGORY_WEIGHT: Record<string, number> = { Ride: 3, Restaurant: 2, Shop: 1.5, Toilet: 0.5, Service: 0.5, Other: 1 };
const CAPACITY: Record<string, number> = { Ride: 24, Restaurant: 40, Shop: 20, Toilet: 6, Service: 10, Other: 15 };

// Older placed buildings do not store a category, so fall back to their name.
export function categoryOf(item: MapItem): string {
  if (item.category && CATEGORY_WEIGHT[item.category] !== undefined) return item.category;
  const n = item.name.toLowerCase();
  if (/restaurant|cafe|food|diner/.test(n)) return "Restaurant";
  if (/shop|store|gift/.test(n)) return "Shop";
  if (/toilet|restroom|wc/.test(n)) return "Toilet";
  if (/ride|coaster|wheel|carousel/.test(n)) return "Ride";
  return "Other";
}

// One destination per building door, located at the nearest walkable node outside the door.
export function buildDestinations(park: ParkState, nav: NavGraph): Destination[] {
  const result: Destination[] = [];
  for (const item of park.items) {
    if (item.type !== "building") continue;
    const doors = item.entrances || [];
    const { sx, sy } = footprintScale(item);
    const cx = item.x + item.w / 2, cy = item.y + item.h / 2, rad = (item.rotation || 0) * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    const category = categoryOf(item);
    doors.forEach((d, k) => {
      const px = item.x + d.x * sx - cx, py = item.y + d.y * sy - cy;
      const x = px * cos - py * sin + cx, y = px * sin + py * cos + cy;
      const node = nav.nearestWalkable(x, y, undefined, 8);
      if (node < 0) return;
      result.push({ id: `${item.id}#${k}`, itemId: item.id, name: item.name, category, x: nav.cx(node), y: nav.cy(node), node, capacity: CAPACITY[category] ?? 15, weight: (CATEGORY_WEIGHT[category] ?? 1) / doors.length, available: true, visit: item.visit ?? defaultVisit(category), labels: item.labels ?? [] });
    });
  }
  return result;
}
