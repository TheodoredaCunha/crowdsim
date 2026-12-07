import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let server, cacheDir, savePark, loadPark, emptyTerrain, defaultAgentSettings, newArchetype, normalizeAgentSettings, sampleTraits, interestMatch;
before(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "parkfoundry-labels-"));
  server = await createServer({ cacheDir, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  ({ savePark, loadPark } = await server.ssrLoadModule("/src/park.ts"));
  ({ emptyTerrain } = await server.ssrLoadModule("/src/terrain.ts"));
  ({ defaultAgentSettings, newArchetype, normalizeAgentSettings, sampleTraits, interestMatch } = await server.ssrLoadModule("/src/agentTypes.ts"));
});
after(async () => { await server?.close(); if (cacheDir) await rm(cacheDir, { recursive: true, force: true }); });

const building = labels => ({ id: "building", type: "building", name: "Building", color: "#aaaaaa", x: 0, y: 0, w: 50, h: 50, labels });
const park = (items = [], labels = []) => ({ items, buildings: [], obstacles: [], labels, terrain: emptyTerrain() });

test("labels persist in local state and exported parks even without a building", () => {
  const state = park([], ["scenery", "rides"]);
  assert.deepEqual(loadPark(JSON.stringify(state)).state.labels, ["rides", "scenery"]);
  const file = savePark(state, "Test");
  assert.deepEqual(file.labels, ["scenery", "rides"]);
  assert.deepEqual(loadPark(JSON.stringify(file)).state.labels, ["rides", "scenery"]);
});

test("old parks migrate building labels, normalize and deduplicate them", () => {
  const old = park([building(["  Food ", "food", "Scenery"])]);
  delete old.labels;
  const local = loadPark(JSON.stringify(old)).state;
  assert.deepEqual(local.labels, ["food", "scenery"]);
  assert.deepEqual(local.items[0].labels, ["food", "scenery"]);
  const versioned = savePark(park([building(["Food", "RIDES"])], [" food ", "New"]), "Test");
  assert.deepEqual(loadPark(JSON.stringify(versioned)).state.labels, ["food", "new", "rides"]);
  delete versioned.labels;
  assert.deepEqual(loadPark(JSON.stringify(versioned)).state.labels, ["food", "rides"]);
});

test("malformed label lists are reported on import", () => {
  assert.throws(() => loadPark(JSON.stringify({ ...park(), labels: ["valid", 3] })), /must be a string/);
  assert.throws(() => loadPark(JSON.stringify(park([building("food")]))), /must be a list/);
});

test("new archetypes have no preset interests and saved settings remain available", () => {
  const settings = defaultAgentSettings();
  settings.archetypes.push(newArchetype("Visitor"));
  for (const archetype of settings.archetypes) assert.deepEqual(archetype.interests, {});
  const saved = JSON.parse(JSON.stringify(settings));
  saved.archetypes[0].interests = JSON.parse('{"food":{"mode":"enabled","intensity":80},"__proto__":{"mode":"enabled","intensity":75}}');
  const restored = normalizeAgentSettings(saved).archetypes[0];
  assert.equal(restored.interests.food.intensity, 80);
  assert.equal(restored.interests.__proto__.intensity, 75);
  const sampled = sampleTraits(restored, () => 0.5).interests;
  assert.ok(Number.isFinite(sampled.__proto__));
  assert.equal(interestMatch({}, ["constructor"]), 0.5);
  assert.equal(interestMatch(sampled, ["__proto__"]), sampled.__proto__ / 100);
  assert.equal(interestMatch({}, ["new label"]), 0.5);
});
