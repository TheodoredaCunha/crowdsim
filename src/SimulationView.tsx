import { useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, PointerEvent as ReactPointerEvent, ReactNode, RefObject, SetStateAction } from "react";
import type { ParkState } from "./types";
import type { View } from "./canvasUtils";
import { GROUND_COLOR } from "./terrain";
import { TerrainLayer } from "./TerrainEditor";
import { NavGraph, STEP_UP } from "./simNav";
import { AGENT_RADIUS } from "./simMovement";
import { SPEEDS, type SimulationEngine } from "./simEngine";
import type { Agent, SimConfig, SimStats } from "./simTypes";
import { groupTemplateIssues, populationIssues, type AgentSettings } from "./agentTypes";
import { PopulationPanel } from "./PopulationPanel";

type Props = {
  engine: SimulationEngine;
  park: ParkState;
  config: SimConfig;
  setConfig: Dispatch<SetStateAction<SimConfig>>;
  agents: AgentSettings;
  setAgents: (s: AgentSettings) => void;
  onStatus: (s: "idle" | "running" | "paused") => void;
  view: View;
  setView: Dispatch<SetStateAction<View>>;
  svgRef: RefObject<SVGSVGElement | null>;
  showGrid: boolean;
  showElevation: boolean;
  renderItems: () => ReactNode;
  zoomControls: ReactNode;
};

type Debug = { areas: boolean; graph: boolean; routes: boolean; destinations: boolean; labels: boolean };

const clock = (s: number) => `${Math.floor(s / 3600) ? `${Math.floor(s / 3600)}:` : ""}${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const STATE_COLOR: Record<string, string> = { walking: "#2f7d4f", choosing: "#2f7d4f", idle: "#9aa49c", visiting: "#c98a2b" };

// One pixel per grid cell, drawn once per navigation graph and then scaled by the GPU.
const layerCache = new WeakMap<NavGraph, HTMLCanvasElement>();
function areaLayer(nav: NavGraph) {
  let c = layerCache.get(nav);
  if (c) return c;
  c = document.createElement("canvas"); c.width = nav.cols; c.height = nav.rows;
  const ctx = c.getContext("2d")!, img = ctx.createImageData(nav.cols, nav.rows);
  for (let i = 0; i < nav.size; i++) {
    const o = i * 4;
    if (!nav.walkable[i]) { img.data[o] = 214; img.data[o + 1] = 64; img.data[o + 2] = 52; img.data[o + 3] = 110; }
    else if (nav.height[i] > 0.05) { img.data[o] = 60; img.data[o + 1] = 110; img.data[o + 2] = 170; img.data[o + 3] = 55; }
    else { img.data[o] = 76; img.data[o + 1] = 160; img.data[o + 2] = 100; img.data[o + 3] = 40; }
  }
  ctx.putImageData(img, 0, 0);
  layerCache.set(nav, c);
  return c;
}

export function SimulationView({ engine, park, config, setConfig, agents, setAgents, onStatus, view, setView, svgRef, showGrid, showElevation, renderItems, zoomControls }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [stats, setStats] = useState<SimStats>(() => engine.stats());
  const [speed, setSpeed] = useState(engine.speed);
  const [debug, setDebug] = useState<Debug>({ areas: false, graph: false, routes: false, destinations: false, labels: false });
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const debugRef = useRef(debug); debugRef.current = debug;
  const viewRef = useRef(view); viewRef.current = view;
  const selectedRef = useRef(selectedId); selectedRef.current = selectedId;
  const panRef = useRef<{ x: number; y: number; moved: number; button: number } | null>(null);

  // Navigation data is built from the park whenever we are idle, so debug views work before pressing Start.
  useEffect(() => { engine.prepare(park); setStats(engine.stats()); }, [engine, park]);
  useEffect(() => { engine.setConfig(config); }, [engine, config]);
  useEffect(() => { engine.setAgentSettings(agents); }, [engine, agents]);
  const [panel, setPanel] = useState<"run" | "population">("run");
  const issues = [...populationIssues(agents.population, agents.archetypes), ...groupTemplateIssues(agents, config.maxVisitors)];

  // Statistics refresh a few times per second; agent positions never go through React state.
  useEffect(() => { const t = setInterval(() => setStats(engine.stats()), 250); return () => clearInterval(t); }, [engine]);

  useEffect(() => {
    let raf = 0, last = performance.now();
    const frame = (now: number) => {
      engine.advance((now - last) / 1000); last = now;
      draw();
      raf = requestAnimationFrame(frame);
    };
    const draw = () => {
      const canvas = canvasRef.current; if (!canvas) return;
      const dpr = window.devicePixelRatio || 1, w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      const ctx = canvas.getContext("2d")!, v = viewRef.current, k = w / v.w, dbg = debugRef.current, nav = engine.nav;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h);
      ctx.setTransform(k, 0, 0, k, -v.x * k, -v.y * k);
      const px = 1 / k;
      if (nav) {
        if (dbg.areas) { ctx.imageSmoothingEnabled = false; ctx.drawImage(areaLayer(nav), nav.originX, nav.originY, nav.cols * nav.cell, nav.rows * nav.cell); }
        if (dbg.graph) drawGraph(ctx, nav, v, px);
        if (dbg.destinations) {
          ctx.font = `${11 * px}px sans-serif`; ctx.textAlign = "center";
          for (const e of engine.entrances) { ctx.fillStyle = e.node >= 0 ? "#1f8a4c" : "#d6403a"; ctx.fillRect(e.x - 5 * px * 1.5, e.y - 5 * px * 1.5, 15 * px, 15 * px); ctx.fillStyle = "#1c3b2a"; ctx.fillText("spawn", e.x, e.y - 12 * px); }
          for (const d of engine.destinations) { ctx.fillStyle = "#e07b1f"; ctx.beginPath(); ctx.arc(d.x, d.y, 5 * px * 1.2, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = "#6b3a0d"; ctx.fillText(d.name, d.x, d.y + 16 * px); }
        }
      }
      const sel = selectedRef.current;
      for (const a of engine.agents) {
        if (!a.route.length || a.state !== "walking") continue;
        if (dbg.routes || a.id === sel) drawRoute(ctx, a, a.id === sel, px);
      }
      const r = Math.max(AGENT_RADIUS, 3 * px);
      for (const a of engine.agents) {
        if (a.hidden || a.x < v.x - 20 || a.y < v.y - 20 || a.x > v.x + v.w + 20 || a.y > v.y + v.h + 20) continue;
        ctx.fillStyle = a.leaving ? "#d0603a" : a.state === "idle" ? STATE_COLOR.idle : a.color || STATE_COLOR[a.state] || "#2f7d4f";
        ctx.beginPath(); ctx.arc(a.x, a.y, r, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = a.z > 0.05 ? "#1d3d6b" : "#ffffff"; ctx.lineWidth = 1.2 * px; ctx.stroke();
        if (a.state === "walking") { ctx.strokeStyle = "#102a1b"; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(a.x + Math.cos(a.dir) * r * 1.7, a.y + Math.sin(a.dir) * r * 1.7); ctx.stroke(); }
        if (a.id === sel) { ctx.strokeStyle = "#3867d6"; ctx.lineWidth = 2 * px; ctx.beginPath(); ctx.arc(a.x, a.y, r + 4 * px, 0, Math.PI * 2); ctx.stroke(); }
      }
      if (dbg.labels) {
        ctx.font = `${10 * px}px sans-serif`; ctx.textAlign = "center"; ctx.fillStyle = "#1c2a22";
        if (v.w < 1400) for (const a of engine.agents) if (!a.hidden) ctx.fillText(String(a.id), a.x, a.y - r - 3 * px);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [engine]);

  const setStatus = () => onStatus(engine.status);
  const start = () => { engine.start(park, config, agents); engine.speed = speed; setSelectedId(null); setStatus(); setStats(engine.stats()); };
  const pause = () => { engine.pause(); setStatus(); };
  const resume = () => { engine.resume(); setStatus(); };
  const stop = () => { engine.stop(); setSelectedId(null); setStatus(); engine.prepare(park); setStats(engine.stats()); };
  const chooseSpeed = (s: number) => { engine.speed = s; setSpeed(s); };
  const num = (key: keyof SimConfig, min: number, max: number) => (e: { target: { value: string } }) => { const v = +e.target.value; if (Number.isFinite(v)) setConfig(c => ({ ...c, [key]: Math.min(max, Math.max(min, v)) })); };

  // Right-drag to pan; a left click picks the nearest visitor.
  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => { if(e.button!==0&&e.button!==2)return; e.currentTarget.setPointerCapture(e.pointerId); panRef.current = { x: e.clientX, y: e.clientY, moved: 0, button:e.button }; };
  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const p = panRef.current; if (!p) return;
    const rect = e.currentTarget.getBoundingClientRect(), dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.moved += Math.abs(dx) + Math.abs(dy); p.x = e.clientX; p.y = e.clientY;
    if (p.button===2 && p.moved > 4) setView(v => ({ ...v, x: v.x - dx * v.w / rect.width, y: v.y - dy * v.w / rect.width }));
  };
  const onUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const p = panRef.current; panRef.current = null;
    if (!p || p.moved > 4 || e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect(), v = viewRef.current;
    const wx = v.x + (e.clientX - rect.left) * v.w / rect.width, wy = v.y + (e.clientY - rect.top) * v.w / rect.width;
    let best: Agent | null = null, bestD = (14 * v.w / rect.width) ** 2;
    for (const a of engine.agents) { if (a.hidden) continue; const d = (a.x - wx) ** 2 + (a.y - wy) ** 2; if (d < bestD) { bestD = d; best = a; } }
    setSelectedId(best ? best.id : null);
  };

  const background = { x: view.x - view.w * 100, y: view.y - view.h * 100, width: view.w * 201, height: view.h * 201 };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const mapLayer = useMemo(() => <>{showElevation && <TerrainLayer terrain={park.terrain} />}{renderItems()}</>, [park, showElevation]);
  const selected = selectedId === null ? null : engine.agents.find(a => a.id === selectedId) ?? null;
  const running = stats.status === "running", idle = stats.status === "idle";
  const field = (label: string, key: keyof SimConfig, min: number, max: number, step: number, hint?: string) =>
    <div className="field"><label>{label}</label><input type="number" min={min} max={max} step={step} value={config[key]} onChange={num(key, min, max)} title={hint} /></div>;
  const toggle = (key: keyof Debug, label: string) => <label className="toggle debug-toggle"><input type="checkbox" checked={debug[key]} onChange={e => setDebug(d => ({ ...d, [key]: e.target.checked }))} /> {label}</label>;

  return <main className="workspace">
    <aside className="sidebar left">
      <div className="side-heading"><div><b>Crowd simulation</b><small>Watch visitors explore your park</small></div></div>
      <div className="speed-row">
        <button className={`tool ${panel === "run" ? "chosen" : ""}`} onClick={() => setPanel("run")}>Run</button>
        <button className={`tool ${panel === "population" ? "chosen" : ""}`} onClick={() => setPanel("population")}>Population</button>
      </div>
      {panel === "population" && <PopulationPanel settings={agents} setSettings={setAgents} config={config} setConfig={setConfig} disabled={!idle} />}
      {panel === "population" && !idle && <div className="hint">Stop the simulation to change population settings.</div>}
      {panel === "run" && <>
      <div className="section-label">CONTROLS</div>
      <div className="sim-buttons">
        {idle ? <button className="primary" onClick={start} disabled={issues.length > 0} title={issues[0]}>▶ Start</button> : running ? <button className="primary" onClick={pause}>❚❚ Pause</button> : <button className="primary" onClick={resume}>▶ Resume</button>}
        <button className="ghost" disabled={idle} onClick={stop}>■ Stop / reset</button>
      </div>
      {idle && issues.map(issue => <div key={issue} className="hint issue-hint">{issue}</div>)}
      <div className="section-label spaced">SPEED</div>
      <div className="speed-row">{SPEEDS.map(s => <button key={s} className={`tool ${speed === s ? "chosen" : ""}`} onClick={() => chooseSpeed(s)}>{s}×</button>)}</div>
      <div className="section-label spaced">VISITORS</div>
      {field("Spawn interval (seconds)", "spawnInterval", 0.1, 600, 0.5, "One visitor every N simulation seconds")}
      {field("Maximum visitors", "maxVisitors", 0, 2000, 10)}
      {field("Time at a destination (s)", "dwellSeconds", 0, 3600, 5)}
      {field("Leave after (minutes, 0 = stay)", "stayMinutes", 0, 600, 1)}
      {field("Walking speed (m/s)", "walkSpeed", 0.2, 10, 0.1, "Applies to newly spawned visitors")}
      {field("Random seed", "seed", 0, 1000000000, 1, "Applied on Start")}
      {stats.entrances === 0 && <div className="hint issue-hint">No usable entrance. Place an entrance in the Layout builder so visitors can spawn.</div>}
      {stats.entrances > 0 && stats.destinations === 0 && <div className="hint">No buildings reachable: visitors will wander between open areas.</div>}
      <div className="section-label spaced">DEBUG VIEW</div>
      {toggle("areas", "Walkable / blocked areas")}
      {toggle("graph", "Navigation graph")}
      {toggle("routes", "Agent routes")}
      {toggle("destinations", "Destinations & spawns")}
      {toggle("labels", "Agent ids")}
      </>}
    </aside>
    <section className="canvas-area">
      <div className="canvas-top"><div><b>Simulation</b><small>{idle ? "Layout is editable again once the simulation is stopped" : "Editing is locked while the simulation runs"}</small></div><div className="canvas-meta"><span>{stats.status.toUpperCase()}</span>{zoomControls}</div></div>
      <div className="canvas-wrap">
        <svg ref={svgRef} viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} className="park-canvas fill-canvas" style={{ cursor: "grab" }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { panRef.current = null; }} onContextMenu={e => e.preventDefault()}>
          <rect {...background} fill={GROUND_COLOR} />
          {showGrid && <><defs><pattern id="sgrid" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M 32 0 L 0 0 0 32" fill="none" stroke="#d7dfd5" strokeWidth="1" /></pattern></defs><rect {...background} fill="url(#sgrid)" /></>}
          {mapLayer}
        </svg>
        <canvas ref={canvasRef} className="sim-overlay" />
      </div>
      <div className="canvas-footer"><span>Right-drag to pan · scroll to zoom · click a visitor to inspect it</span><span>{stats.walkable.toLocaleString()} walkable cells · {stats.destinations} destinations · {stats.entrances} entrances</span></div>
    </section>
    <aside className="sidebar right">
      <div className="side-heading"><div><b>Statistics</b><small>Live simulation data</small></div></div>
      <div className="sim-stats">
        <div><b>{stats.inPark}</b><small>In park</small></div>
        <div><b>{stats.totalSpawned}</b><small>Total spawned</small></div>
        <div><b>{clock(stats.elapsed)}</b><small>Elapsed</small></div>
        <div><b>{stats.avgSpeed.toFixed(2)}</b><small>Avg speed (m/s)</small></div>
        <div><b>{stats.moving}</b><small>Moving</small></div>
        <div><b>{stats.inPark - stats.moving}</b><small>Waiting / visiting</small></div>
        <div><b>{stats.groups}</b><small>Groups</small></div>
        <div><b>{stats.totalSpawned}/{stats.planned}</b><small>Planned spawned</small></div>
      </div>
      <div className="legend-box">
        {agents.archetypes.filter(a => stats.byArchetype[a.id]).map(a => <div key={a.id}><i style={{ background: a.color }} />{a.name}: {stats.byArchetype[a.id]}</div>)}
      </div>
      <div className="section-label spaced">SELECTED VISITOR</div>
      {selected ? <div className="agent-card">
        <b>Visitor #{selected.id}</b>
        <dl>
          <dt>Archetype</dt><dd>{agents.archetypes.find(a => a.id === selected.archetypeId)?.name ?? "General visitor"}</dd>
          {selected.groupId && <><dt>Group</dt><dd>{selected.groupId}</dd></>}
          {selected.visit && <><dt>Visit</dt><dd>{selected.visit.status.replace(/_/g, " ")} · {Math.round(selected.visit.sampledDuration / 60)} min planned (×{selected.visit.factor.toFixed(2)})</dd>
            <dt>Leaves at</dt><dd>{clock(selected.visit.expectedDepartureTime)}</dd></>}
          <dt>State</dt><dd>{selected.leaving ? "leaving" : selected.state}</dd>
          <dt>Destination</dt><dd>{selected.dest ? `${selected.dest.name} (${selected.dest.category})` : "none"}</dd>
          <dt>Speed</dt><dd>{(selected.speed * 0.1).toFixed(2)} m/s</dd>
          <dt>Elevation</dt><dd>{selected.z.toFixed(2)} m</dd>
          <dt>Time in park</dt><dd>{clock(stats.elapsed - selected.spawnTime)}</dd>
          <dt>Route</dt><dd>{Math.max(0, selected.route.length - selected.routeIndex)} waypoints left</dd>
        </dl>
      </div> : <div className="inspector-empty"><div>◉</div><b>No visitor selected</b><p>Click a visitor on the map to see where it is heading.</p></div>}
      <div className="legend-box">
        <div className="section-label spaced">LEGEND</div>
        <div><i style={{ background: "#2f7d4f" }} />Walking</div><div><i style={{ background: "#9aa49c" }} />Idle</div><div><i style={{ background: "#d0603a" }} />Leaving</div><div><i style={{ background: "#fff", border: "2px solid #1d3d6b" }} />On elevated ground</div>
      </div>
    </aside>
  </main>;
}

function drawRoute(ctx: CanvasRenderingContext2D, a: Agent, highlight: boolean, px: number) {
  ctx.strokeStyle = highlight ? "#3867d6" : "rgba(56,103,214,.35)"; ctx.lineWidth = (highlight ? 2 : 1) * px;
  ctx.beginPath(); ctx.moveTo(a.x, a.y);
  for (let i = a.routeIndex; i < a.route.length; i++) ctx.lineTo(a.route[i].x, a.route[i].y);
  ctx.stroke();
  if (a.dest) { ctx.fillStyle = "#3867d6"; ctx.beginPath(); ctx.arc(a.dest.x, a.dest.y, 3 * px, 0, Math.PI * 2); ctx.fill(); }
}

// Draws graph nodes and edges for the visible region (skipped when zoomed out too far) plus every ramp/staircase link.
function drawGraph(ctx: CanvasRenderingContext2D, nav: NavGraph, v: View, px: number) {
  const c0 = Math.max(0, Math.floor((v.x - nav.originX) / nav.cell)), c1 = Math.min(nav.cols - 1, Math.floor((v.x + v.w - nav.originX) / nav.cell));
  const r0 = Math.max(0, Math.floor((v.y - nav.originY) / nav.cell)), r1 = Math.min(nav.rows - 1, Math.floor((v.y + v.h - nav.originY) / nav.cell));
  if ((c1 - c0 + 1) * (r1 - r0 + 1) <= 2500) {
    ctx.strokeStyle = "rgba(40,110,70,.45)"; ctx.lineWidth = px; ctx.beginPath();
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const i = r * nav.cols + c;
      if (!nav.walkable[i]) continue;
      for (const [dc, dr] of [[1, 0], [0, 1], [1, 1], [-1, 1]] as const) {
        const nc = c + dc, nr = r + dr;
        if (nc < 0 || nr < 0 || nc >= nav.cols || nr >= nav.rows) continue;
        const j = nr * nav.cols + nc;
        if (!nav.walkable[j] || Math.abs(nav.height[j] - nav.height[i]) > STEP_UP) continue;
        if (dc !== 0 && dr !== 0 && (!nav.walkable[r * nav.cols + nc] || !nav.walkable[nr * nav.cols + c])) continue;
        ctx.moveTo(nav.cx(i), nav.cy(i)); ctx.lineTo(nav.cx(j), nav.cy(j));
      }
    }
    ctx.stroke();
    ctx.fillStyle = "rgba(30,90,55,.8)";
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { const i = r * nav.cols + c; if (nav.walkable[i]) ctx.fillRect(nav.cx(i) - 1.5 * px, nav.cy(i) - 1.5 * px, 3 * px, 3 * px); }
  }
  ctx.lineWidth = 3 * px;
  for (const l of nav.links) {
    ctx.strokeStyle = l.accessible ? "#1f8a4c" : "#d6403a";
    ctx.beginPath(); ctx.moveTo(l.a.x, l.a.y); ctx.lineTo(l.b.x, l.b.y); ctx.stroke();
    if (l.accessible) {
      ctx.setLineDash([4 * px, 4 * px]); ctx.lineWidth = px;
      ctx.beginPath(); ctx.moveTo(nav.cx(l.from), nav.cy(l.from)); ctx.lineTo(l.a.x, l.a.y); ctx.moveTo(l.b.x, l.b.y); ctx.lineTo(nav.cx(l.to), nav.cy(l.to)); ctx.stroke();
      ctx.setLineDash([]); ctx.lineWidth = 3 * px;
    }
  }
}
