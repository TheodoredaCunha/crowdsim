import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let server, cacheDir, measureSelection, savePark, loadPark, emptyTerrain;
before(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "parkfoundry-test-"));
  server = await createServer({ cacheDir, server: { middlewareMode: true }, appType: "custom" });
  ({ measureSelection } = await server.ssrLoadModule("/src/measure.ts"));
  ({ savePark, loadPark } = await server.ssrLoadModule("/src/park.ts"));
  ({ emptyTerrain } = await server.ssrLoadModule("/src/terrain.ts"));
});
after(async () => { await server?.close(); if (cacheDir) await rm(cacheDir, { recursive: true, force: true }); });

const item = (id, x, y, w, h, extra = {}) => ({
  id, type: "obstacle", name: id, color: "#888888", x, y, w, h, ...extra,
});

test("selection measures overlapping footprints only once", () => {
  const result = measureSelection([item("a", 0, 0, 100, 100), item("b", 50, 0, 100, 100)]);
  assert.ok(Math.abs(result.area - 150) < 1e-8);
  assert.equal(result.w, 150);
  assert.equal(result.h, 100);
});

test("selection respects polygon, ellipse, and rotation geometry", () => {
  const triangle = item("a", 0, 0, 100, 100, {
    rotation: 90,
    shapes: [{ kind: "polygon", x: 0, y: 0, w: 0, h: 0, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }] }],
  });
  assert.ok(Math.abs(measureSelection([triangle]).area - 50) < 1e-8);
  const ellipse = item("b", 0, 0, 100, 100, { shapes: [{ kind: "circle", x: 0, y: 0, w: 100, h: 100 }] });
  assert.ok(Math.abs(measureSelection([ellipse]).area - Math.PI * 25) < 0.1);
  const rotated = measureSelection([item("c", 0, 0, 100, 50, { rotation: 90 })]);
  assert.ok(Math.abs(rotated.w - 50) < 1e-8);
  assert.ok(Math.abs(rotated.h - 100) < 1e-8);
});

test("group identifiers survive park export and import", () => {
  const state = { items: [item("a", 0, 0, 50, 50, { groupId: "group" }), item("b", 80, 0, 50, 50, { groupId: "group" })], buildings: [], obstacles: [], terrain: emptyTerrain() };
  const loaded = loadPark(JSON.stringify(savePark(state, "Test"))).state;
  assert.deepEqual(loaded.items.map(i => i.groupId), ["group", "group"]);
});
