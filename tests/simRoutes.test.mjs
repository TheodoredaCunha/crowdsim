import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let server, cacheDir, NavGraph, SimulationEngine, SpatialHash, moveAgent, ARRIVED, BLOCKED, emptyTerrain;
before(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "parkfoundry-routes-"));
  server = await createServer({ cacheDir, server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true, include: [] }, appType: "custom" });
  ({ NavGraph } = await server.ssrLoadModule("/src/simNav.ts"));
  ({ SimulationEngine } = await server.ssrLoadModule("/src/simEngine.ts"));
  ({ SpatialHash, moveAgent, ARRIVED, BLOCKED } = await server.ssrLoadModule("/src/simMovement.ts"));
  ({ emptyTerrain } = await server.ssrLoadModule("/src/terrain.ts"));
});
after(async () => { await server?.close(); if (cacheDir) await rm(cacheDir, { recursive: true, force: true }); });

const entrance = (id, x, y = 0) => ({ id, type: "entrance", name: id, x, y, w: 16, h: 16, color: "#000000" });
const obstacle = (id, x, y, w, h) => ({ id, type: "obstacle", name: id, x, y, w, h, color: "#888888" });
const park = (extra = [], terrain) => ({ items: [entrance("a", 0), entrance("b", 700), ...extra], buildings: [], obstacles: [], terrain: terrain ?? emptyTerrain() });
const random = seed => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

function assertSafeWalk(nav, start, route) {
  let previous = start;
  for (const wp of route) {
    assert.equal(wp.link, "walk");
    const node = nav.cellAt(wp.x, wp.y);
    assert.ok(nav.isWalkable(node), "waypoint is walkable");
    assert.ok(nav.lineClear(previous, node), "segment stays on walkable level ground");
    previous = node;
  }
}

test("seeded group routes spread to either side and preserve the destination", () => {
  const engine = new SimulationEngine();
  engine.prepare(park());
  const nav = engine.nav, start = nav.cellAt(8, 8), goal = nav.cellAt(708, 8);
  const destination = { id: "destination", node: goal };
  const left = { id: 1, groupId: "group", node: start };
  const right = { id: 2, groupId: "group", node: start };
  engine.routeTo(left, destination);
  engine.routeTo(right, destination);
  assert.ok(left.route.length > 1 && right.route.length > 1);
  assert.ok(left.route.some(wp => wp.y > nav.cy(start) + nav.cell / 2));
  assert.ok(right.route.some(wp => wp.y < nav.cy(start) - nav.cell / 2));
  for (const route of [left.route, right.route]) {
    assert.deepEqual(route.at(-1), { x: nav.cx(goal), y: nav.cy(goal), z: nav.height[goal], link: "walk" });
    assertSafeWalk(nav, start, route);
  }
  const path = nav.findPath(start, goal);
  assert.deepEqual(nav.toRoute(path, random(42)), nav.toRoute(path, random(42)));
  assert.notDeepEqual(nav.toRoute(path, random(42)), nav.toRoute(path, random(43)));
});

test("varied routes avoid obstacles and agents reach their destinations", () => {
  const nav = NavGraph.build(park([obstacle("wall", 250, -160, 80, 320)]));
  const start = nav.cellAt(8, 8), goal = nav.cellAt(708, 8), path = nav.findPath(start, goal);
  assert.ok(path);
  for (let seed = 1; seed <= 12; seed++) {
    const route = nav.toRoute(path, random(seed));
    assertSafeWalk(nav, start, route);
    const agent = { id: seed, x: nav.cx(start), y: nav.cy(start), z: nav.height[start], node: start, route, routeIndex: 0, baseSpeed: 25, tendencies: {}, ghost: 0, stuck: 0, speed: 0, dir: 0 };
    const hash = new SpatialHash();
    let result;
    for (let step = 0; step < 3000; step++) {
      result = moveAgent(agent, nav, hash, 0.1, []);
      assert.ok(nav.isWalkable(nav.cellAt(agent.x, agent.y)), "agent stays on walkable ground");
      assert.notEqual(result, BLOCKED);
      if (result === ARRIVED) break;
    }
    assert.equal(result, ARRIVED);
  }
});

test("straight routes cannot cut diagonally across blocked corners", () => {
  const nav = NavGraph.build(park());
  const start = nav.cellAt(8, 8), end = nav.cellAt(24, 24);
  assert.equal(nav.lineClear(start, end), true);
  nav.walkable[nav.cellAt(24, 8)] = 0;
  assert.equal(nav.lineClear(start, end), false);
  assert.equal(nav.lineClear(start, start), true);
});

test("narrow corridors remain usable and ramp endpoints are unchanged", () => {
  const narrow = NavGraph.build(park([obstacle("north", -80, -100, 860, 84), obstacle("south", -80, 32, 860, 84)]));
  const start = narrow.cellAt(8, 8), goal = narrow.cellAt(708, 8), path = narrow.findPath(start, goal);
  assert.ok(path);
  const route = narrow.toRoute(path, random(7), 1);
  assertSafeWalk(narrow, start, route);
  assert.equal(narrow.cellAt(route.at(-1).x, route.at(-1).y), goal);

  const terrain = emptyTerrain();
  terrain.zones.push({ id: "hill", name: "Hill", height: 3, color: "#aaaaaa", polygon: [{ x: 320, y: -300 }, { x: 1000, y: -300 }, { x: 1000, y: 300 }, { x: 320, y: 300 }] });
  terrain.ramps.push({ id: "r", name: "Ramp", kind: "straight", points: [{ x: 280, y: 8 }, { x: 360, y: 8 }], width: 48, startHeight: 0, endHeight: 3, slope: 0 });
  const nav = NavGraph.build(park([], terrain));
  const across = nav.findPath(nav.cellAt(8, 8), nav.cellAt(708, 8));
  assert.ok(across);
  const original = nav.toRoute(across), varied = nav.toRoute(across, random(8), -1);
  const linkIndex = varied.findIndex(wp => wp.link === "ramp");
  assert.ok(linkIndex > 0);
  const oldIndex = original.findIndex(wp => wp.link === "ramp");
  assert.deepEqual(varied.slice(linkIndex - 1, linkIndex + 1), original.slice(oldIndex - 1, oldIndex + 1));
});
