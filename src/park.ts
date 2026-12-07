// Versioned park file format shared by the editor (export/import) and the simulation. Both operate on the same
// in-memory ParkState; this module only converts it to and from a validated JSON document.
//
// Mapping from the generic schema to this editor's model:
//   buildings   -> placed buildings        decorations -> placed trees and obstacles
//   entrances   -> park entrance markers   elevation   -> elevation zones, ramps and staircases
//   terrain     -> brush-painted elevation connections -> derived ramp/stair links (informational, ignored on import)
//   paths       -> none: every area that is not a tree, building or obstacle is walkable
import type { ElevationCell, LibraryBuilding, LibraryObstacle, MapItem, ParkState } from "./types";
import { defaultEntrances } from "./buildings";
import { legacyObstacleShapes } from "./obstacles";
import { CELL, UNIT_METERS, connectors, normalizeTerrain } from "./terrain";
import { H, W } from "./canvasUtils";
import { defaultSimConfig, normalizeSimConfig, type SimConfig } from "./simTypes";
import { normalizeAgentSettings, normalizeLabel, type AgentSettings } from "./agentTypes";
import { normalizeVisit } from "./visitDuration";

export const PARK_FORMAT_VERSION = "1.0.0";
const SUPPORTED_MAJOR = 1;
const ITEM_TYPES = ["building", "tree", "entrance", "obstacle", "wall"];

export type ParkFile = {
  metadata: { name: string; version: string; app: string; exportedAt: string };
  settings: { map: { width: number; height: number; infinite: boolean; gridSize: number; unitMeters: number }; simulation: SimConfig };
  terrain: { paint: ElevationCell[] };
  elevation: { zones: ParkState["terrain"]["zones"]; ramps: ParkState["terrain"]["ramps"]; stairs: ParkState["terrain"]["stairs"] };
  paths: never[];
  buildings: (MapItem & { order: number })[];
  decorations: (MapItem & { order: number })[];
  entrances: (MapItem & { order: number })[];
  library: { buildings: LibraryBuilding[]; obstacles: LibraryObstacle[] };
  labels: string[];
  agents?: AgentSettings;
  connections: { id: string; kind: string; name: string; from: unknown; to: unknown; verticalDistance: number; slope: number }[];
};

export class ParkFormatError extends Error {
  problems: string[];
  constructor(problems: string[]) {
    super(problems.length === 1 ? problems[0] : `${problems[0]} (and ${problems.length - 1} more problem${problems.length > 2 ? "s" : ""})`);
    this.problems = problems;
  }
}

export function savePark(state: ParkState, name: string, simulation: SimConfig = defaultSimConfig, agents?: AgentSettings): ParkFile {
  const ordered = state.items.map((item, order) => ({ ...item, order }));
  const of = (pred: (i: MapItem) => boolean) => ordered.filter(pred);
  return {
    metadata: { name: name || "My Theme Park", version: PARK_FORMAT_VERSION, app: "ParkFoundry", exportedAt: new Date().toISOString() },
    settings: { map: { width: W, height: H, infinite: true, gridSize: CELL, unitMeters: UNIT_METERS }, simulation },
    terrain: { paint: state.terrain.paint },
    elevation: { zones: state.terrain.zones, ramps: state.terrain.ramps, stairs: state.terrain.stairs },
    paths: [],
    buildings: of(i => i.type === "building"),
    decorations: of(i => i.type === "tree" || i.type === "obstacle" || i.type === "wall"),
    entrances: of(i => i.type === "entrance"),
    library: { buildings: state.buildings, obstacles: state.obstacles },
    labels: state.labels,
    ...(agents ? { agents } : {}),
    connections: connectors(state.terrain).map(c => ({ id: c.id, kind: c.kind, name: c.name, from: c.from, to: c.to, verticalDistance: c.verticalDistance, slope: c.slope })),
  };
}

export type LoadedPark = { state: ParkState; name: string; simulation: SimConfig | null; agents: AgentSettings | null; removed: number; warnings: string[] };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

// Accepts the versioned format and the older unversioned { items, buildings, ... } layout.
export function loadPark(json: string): LoadedPark {
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { throw new ParkFormatError(["This file is not valid JSON."]); }
  if (!isObj(raw)) throw new ParkFormatError(["The park file must contain a JSON object."]);
  const warnings: string[] = [];
  const problems: string[] = [];
  const readLabels = (value: unknown, where: string): string[] => {
    if (value === undefined) return [];
    if (!Array.isArray(value)) { problems.push(`${where} must be a list.`); return []; }
    const labels: string[] = [];
    value.forEach((v, i) => {
      if (typeof v !== "string") { problems.push(`${where}[${i}] must be a string.`); return; }
      const label = normalizeLabel(v);
      if (label && !labels.includes(label)) labels.push(label);
    });
    return labels;
  };
  const registry = readLabels(raw.labels, '"labels"');
  let name = "My Theme Park", simulation: SimConfig | null = null, agents: AgentSettings | null = null;
  let items: unknown[], libraryBuildings: unknown, libraryObstacles: unknown, terrainRaw: unknown;

  if (raw.metadata !== undefined) {
    const meta = raw.metadata;
    if (!isObj(meta) || typeof meta.version !== "string") throw new ParkFormatError(['"metadata.version" is missing: this does not look like a ParkFoundry park file.']);
    const major = parseInt(meta.version.split(".")[0], 10);
    if (!Number.isFinite(major)) throw new ParkFormatError([`"metadata.version" (${meta.version}) is not a valid version number.`]);
    if (major !== SUPPORTED_MAJOR) throw new ParkFormatError([`Unsupported park file version ${meta.version}. This app reads version ${SUPPORTED_MAJOR}.x files.`]);
    if (meta.version !== PARK_FORMAT_VERSION) warnings.push(`File version ${meta.version} differs from ${PARK_FORMAT_VERSION}; unknown data was ignored.`);
    if (typeof meta.name === "string" && meta.name.trim()) name = meta.name.trim();
    const section = (key: string) => {
      const v = raw[key];
      if (v === undefined) return [];
      if (!Array.isArray(v)) { problems.push(`"${key}" must be a list.`); return []; }
      return v.map((entry, index) => (isObj(entry) ? { ...entry, __section: `${key}[${index}]` } : (problems.push(`${key}[${index}] must be an object.`), entry)));
    };
    items = [...section("decorations"), ...section("buildings"), ...section("entrances")];
    const sorted = (items as Record<string, unknown>[]).every(i => isObj(i) && isNum(i.order));
    if (sorted) (items as Record<string, number>[]).sort((a, b) => a.order - b.order);
    const library = isObj(raw.library) ? raw.library : {};
    libraryBuildings = library.buildings; libraryObstacles = library.obstacles;
    const elevation = isObj(raw.elevation) ? raw.elevation : {}, terrain = isObj(raw.terrain) ? raw.terrain : {};
    terrainRaw = { zones: elevation.zones, ramps: elevation.ramps, stairs: elevation.stairs, paint: terrain.paint };
    if (isObj(raw.settings) && raw.settings.simulation !== undefined) simulation = normalizeSimConfig(raw.settings.simulation);
    if (raw.agents !== undefined) agents = normalizeAgentSettings(raw.agents);
  } else {
    if (!Array.isArray(raw.items) || !Array.isArray(raw.buildings)) throw new ParkFormatError(['Missing "metadata" or the older "items"/"buildings" lists: this does not look like a park file.']);
    items = (raw.items as unknown[]).map((entry, index) => (isObj(entry) ? { ...entry, __section: `items[${index}]` } : entry));
    libraryBuildings = raw.buildings; libraryObstacles = raw.obstacles; terrainRaw = raw.terrain;
    warnings.push("Imported an older, unversioned park file.");
  }

  const seen = new Set<string>();
  const valid: MapItem[] = [];
  let removed = 0, regenerated = 0;
  items.forEach((entry, index) => {
    if (!isObj(entry)) { problems.push(`items[${index}] must be an object.`); return; }
    const where = String(entry.__section ?? `items[${index}]`);
    if (typeof entry.type !== "string") { problems.push(`${where}: "type" is missing.`); return; }
    if (!ITEM_TYPES.includes(entry.type)) { removed++; return; }
    for (const key of ["x", "y", "w", "h"]) if (!isNum(entry[key])) problems.push(`${where}: "${key}" must be a number.`);
    if (isNum(entry.w) && isNum(entry.h) && (entry.w <= 0 || entry.h <= 0)) problems.push(`${where}: size must be greater than zero.`);
    for (const key of ["rotation", "elevation"]) if (entry[key] !== undefined && !isNum(entry[key])) problems.push(`${where}: "${key}" must be a number.`);
    const { __section, order, ...rest } = entry; void __section; void order;
    const item = { color: "#cccccc", name: String(entry.type), ...rest } as unknown as MapItem;
    if (entry.labels !== undefined) item.labels = readLabels(entry.labels, `${where}.labels`);
    if (typeof item.id !== "string" || !item.id || seen.has(item.id)) { item.id = `${item.type}-${Math.random().toString(36).slice(2, 9)}`; regenerated++; }
    seen.add(item.id);
    valid.push(item);
  });
  const checkLibrary = (list: unknown, label: string) => {
    if (list === undefined) return [];
    if (!Array.isArray(list)) { problems.push(`"${label}" must be a list.`); return []; }
    return list.filter((e, i) => { const ok = isObj(e) && typeof e.id === "string" && Array.isArray(e.shapes); if (!ok) problems.push(`${label}[${i}] needs an "id" and a "shapes" list.`); return ok; });
  };
  const lb = checkLibrary(libraryBuildings, "library.buildings") as unknown as LibraryBuilding[];
  const lo = checkLibrary(libraryObstacles, "library.obstacles") as unknown as LibraryObstacle[];
  if (problems.length) throw new ParkFormatError(problems.slice(0, 8));
  if (regenerated) warnings.push(`Assigned new ids to ${regenerated} element(s) with missing or duplicate ids.`);

  const items2 = valid
    .map(item => (item.type === "wall" || item.type === "obstacle" ? { ...item, type: "obstacle" as const, shapes: item.shapes?.length ? item.shapes : legacyObstacleShapes(item.shape, item.w, item.h, item.color) } : item))
    .map(item => (item.type === "building" && !item.entrances?.length ? { ...item, entrances: defaultEntrances(item.shapes || []) } : item))
    .map(item => { if (item.visit === undefined) return item; const { visit, ...rest } = item; const ok = normalizeVisit(visit); return ok ? { ...rest, visit: ok } : rest; });
  const buildings = lb.map(b => (b.entrances?.length ? b : { ...b, entrances: defaultEntrances(b.shapes) }));
  const labels = [...new Set([...registry, ...items2.flatMap(item => item.type === "building" ? item.labels ?? [] : [])])].sort();
  return { state: { items: items2, buildings, obstacles: lo, labels, terrain: normalizeTerrain(terrainRaw) }, name, simulation, agents, removed, warnings };
}
