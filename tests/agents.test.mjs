import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let server, cacheDir, defaultAgentSettings, newArchetype, normalizeAgentSettings, populationIssues, groupTemplateIssues, syncPopulation, SimulationEngine, defaultSimConfig, emptyTerrain, savePark, loadPark;
before(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "parkfoundry-agents-"));
  server = await createServer({ cacheDir, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  ({ defaultAgentSettings, newArchetype, normalizeAgentSettings, populationIssues, groupTemplateIssues, syncPopulation } = await server.ssrLoadModule("/src/agentTypes.ts"));
  ({ SimulationEngine } = await server.ssrLoadModule("/src/simEngine.ts"));
  ({ defaultSimConfig } = await server.ssrLoadModule("/src/simTypes.ts"));
  ({ emptyTerrain } = await server.ssrLoadModule("/src/terrain.ts"));
  ({ savePark, loadPark } = await server.ssrLoadModule("/src/park.ts"));
});
after(async () => { await server?.close(); if (cacheDir) await rm(cacheDir, { recursive: true, force: true }); });

const park = () => ({ items: [], buildings: [], obstacles: [], labels: [], terrain: emptyTerrain() });

test("new settings require an agent before starting the simulation", () => {
  const settings = defaultAgentSettings();
  assert.deepEqual(settings.archetypes, []);
  assert.deepEqual(settings.population.archetypes, []);
  assert.match(populationIssues(settings.population, settings.archetypes)[0], /create at least one agent/i);
  const engine = new SimulationEngine();
  assert.throws(() => engine.start(park(), defaultSimConfig, settings), /create at least one agent/i);
  assert.equal(engine.status, "idle");
});

test("the first created agent receives the population and can start", () => {
  const settings = defaultAgentSettings();
  settings.archetypes.push(newArchetype("My visitor"));
  settings.population = syncPopulation(settings.population, settings.archetypes);
  assert.equal(settings.population.archetypes[0].percentage, 100);
  assert.deepEqual(populationIssues(settings.population, settings.archetypes), []);
  const engine = new SimulationEngine();
  engine.start(park(), defaultSimConfig, settings);
  assert.equal(engine.status, "running");
  assert.equal(engine.plan[0].target, settings.population.totalPopulation);
  engine.stop();
  settings.archetypes[0].enabled = false;
  assert.throws(() => engine.start(park(), defaultSimConfig, settings), /enable at least one visitor type/i);
  assert.equal(engine.status, "idle");
});

test("saved and imported presets are removed while user-created agents survive", () => {
  const settings = defaultAgentSettings();
  const custom = newArchetype("Custom");
  custom.interests.food = { mode: "enabled", intensity: 87 };
  settings.archetypes = ["thrill-seeker", "casual-visitor", "family", "photographer", "food-enthusiast"].map(id => ({
    ...newArchetype("Edited preset"), id,
  })).concat(custom);
  settings.population = syncPopulation(settings.population, settings.archetypes);
  for (const restored of [
    normalizeAgentSettings(settings),
    loadPark(JSON.stringify(savePark(park(), "Test", defaultSimConfig, settings))).agents,
  ]) {
    assert.deepEqual(restored.archetypes.map(a => a.id), [custom.id]);
    assert.equal(restored.archetypes[0].interests.food.intensity, 87);
    assert.deepEqual(restored.population.archetypes.map(a => a.archetypeId), [custom.id]);
    assert.equal(restored.population.archetypes[0].percentage, 100);
  }
});

function mixedSettings() {
  const settings = defaultAgentSettings();
  const a = newArchetype("A"), b = newArchetype("B");
  a.social.cohesion = b.social.cohesion = 100;
  settings.archetypes = [a, b];
  settings.population = {
    mode: "exact", totalPopulation: 6,
    archetypes: [{ archetypeId: a.id, enabled: true, percentage: 0, count: 4 }, { archetypeId: b.id, enabled: true, percentage: 0, count: 2 }],
  };
  settings.spawn = { ...settings.spawn, initialPopulation: 1, groupTemplates: [
    { id: "family", name: "Mixed group", count: 2, members: [{ archetypeId: a.id, count: 2 }, { archetypeId: b.id, count: 1 }] },
  ] };
  return settings;
}

test("group templates persist and invalid population or group size blocks starting", () => {
  const settings = mixedSettings();
  assert.deepEqual(normalizeAgentSettings(settings).spawn.groupTemplates, settings.spawn.groupTemplates);
  assert.deepEqual(loadPark(JSON.stringify(savePark(park(), "Test", defaultSimConfig, settings))).agents.spawn.groupTemplates, settings.spawn.groupTemplates);
  assert.deepEqual(normalizeAgentSettings({ ...settings, spawn: { groupSpawning: true } }).spawn.groupTemplates, []);
  settings.spawn.groupTemplates[0].count = 3;
  assert.match(groupTemplateIssues(settings, 200).join(" "), /population allows/);
  assert.throws(() => new SimulationEngine().start(park(), defaultSimConfig, settings), /population allows/);
  settings.spawn.groupTemplates[0].count = 2;
  settings.spawn.groupTemplates[0].members[0].count = 10;
  assert.match(groupTemplateIssues(settings, 200).join(" "), /2–10 members/);
  settings.spawn.groupSpawning = false;
  assert.deepEqual(groupTemplateIssues(settings, 1), []);
});

test("disabled or deleted agent types in a group are reported", () => {
  const settings = mixedSettings();
  settings.archetypes[0].enabled = false;
  assert.match(groupTemplateIssues(settings, 200).join(" "), /missing or disabled/);
  settings.archetypes.shift();
  assert.match(groupTemplateIssues(settings, 200).join(" "), /missing or disabled/);
});

test("mixed groups arrive atomically, obey capacity and share their leader's destination", () => {
  const settings = mixedSettings();
  const layout = park();
  layout.items.push({ id: "entry", type: "entrance", name: "Entry", x: 0, y: 0, w: 16, h: 16, color: "#000000" });
  const engine = new SimulationEngine();
  const config = { ...defaultSimConfig, spawnInterval: 1, maxVisitors: 3 };
  engine.start(layout, config, settings);
  for (let i = 0; i < 9; i++) engine.advance(0.1);
  assert.equal(engine.totalSpawned, 0, "a group does not exceed the initial population allowance");
  for (let i = 0; i < 4; i++) engine.advance(0.1);
  assert.equal(engine.totalSpawned, 3);
  const group = [...engine.groups.values()][0];
  assert.equal(group.members.length, 3);
  assert.deepEqual(group.members.map(a => a.archetypeId).sort(), [settings.archetypes[0].id, settings.archetypes[0].id, settings.archetypes[1].id].sort());
  assert.equal(new Set(group.members.map(a => a.spawnTime)).size, 1);
  assert.equal(new Set(group.members.map(a => a.groupId)).size, 1);
  assert.ok(group.leader.dest);
  assert.ok(group.members.every(a => a.dest?.id === group.leader.dest.id), JSON.stringify(group.members.map(a => ({ id: a.id, node: a.node, dest: a.dest?.id, state: a.state, leader: a === group.leader }))));
  for (let i = 0; i < 30; i++) engine.advance(0.1);
  assert.equal(engine.totalSpawned, 3, "the next group waits rather than spawning partially");
  engine.setConfig({ ...config, maxVisitors: 6 });
  for (let i = 0; i < 20 && engine.totalSpawned < 6; i++) engine.advance(0.1);
  assert.equal(engine.totalSpawned, 6);
  assert.deepEqual(engine.plan.map(p => p.spawned), [4, 2]);
  assert.equal(engine.groups.size, 2);
});

test("groups wait for safe entrance space without consuming population", () => {
  const settings = mixedSettings(), layout = park(), engine = new SimulationEngine();
  layout.items.push({ id: "entry", type: "entrance", name: "Entry", x: 0, y: 0, w: 16, h: 16, color: "#000000" });
  engine.start(layout, { ...defaultSimConfig, spawnInterval: 0.1 }, settings);
  const walkable = engine.nav.walkable.slice();
  engine.nav.walkable.fill(0);
  engine.nav.walkable[engine.entrances[0].node] = 1;
  for (let i = 0; i < 10; i++) engine.advance(0.1);
  assert.equal(engine.totalSpawned, 0);
  assert.deepEqual(engine.plan.map(p => p.spawned), [0, 0]);
  engine.nav.walkable.set(walkable);
  engine.advance(0.1);
  assert.equal(engine.totalSpawned, 3);
  assert.deepEqual(engine.plan.map(p => p.spawned), [2, 1]);
});

test("ordinary gradual spawning still works when group spawning is disabled", () => {
  const settings = mixedSettings(), layout = park(), engine = new SimulationEngine();
  settings.spawn.groupSpawning = false;
  settings.spawn.initialPopulation = 0;
  layout.items.push({ id: "entry", type: "entrance", name: "Entry", x: 0, y: 0, w: 16, h: 16, color: "#000000" });
  engine.start(layout, { ...defaultSimConfig, spawnInterval: 1 }, settings);
  for (let i = 0; i < 11; i++) engine.advance(0.1);
  assert.equal(engine.totalSpawned, 1);
  assert.equal(engine.groups.size, 0);
});
