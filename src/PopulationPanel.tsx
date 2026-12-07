import {
  MAX_GROUP_TEMPLATE_SIZE, OBJECTIVE_CATEGORIES, activeEntries, convertMode, groupTemplateIssues, normalizePercentages, percentageSum, populationIssues, resolvePopulation, setEnabled, setPercentage,
  type AgentSettings, type GroupTemplate,
} from "./agentTypes";
import type { SimConfig } from "./simTypes";
import { BellSlider } from "./BellSlider";

type Props = { settings: AgentSettings; setSettings: (s: AgentSettings) => void; config: SimConfig; setConfig: (f: (c: SimConfig) => SimConfig) => void; disabled: boolean };

export function PopulationPanel({ settings, setSettings, config, setConfig, disabled }: Props) {
  const { archetypes, population: pop, spawn, objectives, durations } = settings;
  const setPop = (p: typeof pop) => setSettings({ ...settings, population: p });
  const { shares, total } = resolvePopulation(pop, archetypes);
  const issues = [...populationIssues(pop, archetypes), ...groupTemplateIssues(settings, config.maxVisitors)];
  const objective = objectives.find(o => o.id === settings.activeObjectiveId) ?? objectives[0];
  const patchObjective = (p: Partial<typeof objective>) => setSettings({ ...settings, objectives: objectives.map(o => (o.id === objective.id ? { ...o, ...p } : o)) });
  const share = (id: string) => shares.find(s => s.archetypeId === id);
  const numeric = (v: string, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number(v) || 0));
  const updateGroup = (id: string, patch: Partial<GroupTemplate>) => setSettings({ ...settings, spawn: { ...spawn, groupTemplates: spawn.groupTemplates.map(g => g.id === id ? { ...g, ...patch } : g) } });
  const setMemberCount = (group: GroupTemplate, archetypeId: string, count: number) => {
    const members = group.members.filter(m => m.archetypeId !== archetypeId);
    if (count > 0) members.push({ archetypeId, count });
    updateGroup(group.id, { members });
  };

  return (
    <fieldset className="population" disabled={disabled}>
      <div className="section-label">POPULATION</div>
      <div className="speed-row">
        <button className={`tool ${pop.mode === "percentage" ? "chosen" : ""}`} onClick={() => setPop(convertMode(pop, archetypes, "percentage"))}>Percentage</button>
        <button className={`tool ${pop.mode === "exact" ? "chosen" : ""}`} onClick={() => setPop(convertMode(pop, archetypes, "exact"))}>Exact</button>
      </div>
      {pop.mode === "percentage" && (
        <div className="field"><label>Total visitors this run</label>
          <input type="number" min={0} max={20000} value={pop.totalPopulation} onChange={e => setPop({ ...pop, totalPopulation: Math.round(numeric(e.target.value, 0, 20000)) })} /></div>
      )}
      {pop.mode === "exact" && <div className="hint">Total: <b>{total}</b> visitors</div>}

      {pop.archetypes.map(entry => {
        const a = archetypes.find(x => x.id === entry.archetypeId);
        if (!a) return null;
        const active = a.enabled && entry.enabled;
        return (
          <div key={a.id} className={`pop-row${active ? "" : " off"}`}>
            <div className="pop-head">
              <input type="checkbox" checked={entry.enabled} disabled={!a.enabled} onChange={e => setPop(setEnabled(pop, archetypes, a.id, e.target.checked))} />
              <i className="dot-sm" style={{ background: a.color }} /><span>{a.name}</span>
              <small>{active ? `${share(a.id)?.count ?? 0} visitors` : a.enabled ? "excluded" : "archetype off"}</small>
            </div>
            {active && pop.mode === "percentage" && (
              <div className="pop-controls">
                <BellSlider min={0} max={100} value={entry.percentage} onChange={e => setPop(setPercentage(pop, archetypes, a.id, Number(e.target.value)))} />
                <input type="number" min={0} max={100} value={Math.round(entry.percentage * 10) / 10} onChange={e => setPop(setPercentage(pop, archetypes, a.id, numeric(e.target.value, 0, 100)))} />%
              </div>
            )}
            {active && pop.mode === "exact" && (
              <div className="pop-controls">
                <input type="number" min={0} max={20000} value={entry.count}
                  onChange={e => setPop({ ...pop, archetypes: pop.archetypes.map(x => (x.archetypeId === a.id ? { ...x, count: Math.round(numeric(e.target.value, 0, 20000)) } : x)) })} />
              </div>
            )}
          </div>
        );
      })}

      {total > 0 && (
        <div className="stack-bar" title="Population distribution">
          {shares.filter(s => s.count > 0).map(s => <span key={s.archetypeId} style={{ width: `${s.count / total * 100}%`, background: archetypes.find(a => a.id === s.archetypeId)?.color }} />)}
        </div>
      )}
      {pop.mode === "percentage" && activeEntries(pop, archetypes).length > 0 && (
        <div className="hint">Sum: {percentageSum(pop, archetypes).toFixed(1)}% <button className="link-btn" onClick={() => setPop(normalizePercentages(pop, archetypes))}>Normalize to 100%</button></div>
      )}
      {issues.map(m => <div key={m} className="hint issue-hint">{m}</div>)}

      <div className="section-label spaced">SPAWNING</div>
      <label className="toggle"><input type="checkbox" checked={spawn.gradual} onChange={e => setSettings({ ...settings, spawn: { ...spawn, gradual: e.target.checked } })} /> Spawn gradually (off = all at once)</label>
      {spawn.gradual && <div className="field"><label>Initial population (immediate)</label>
        <input type="number" min={0} max={20000} value={spawn.initialPopulation} onChange={e => setSettings({ ...settings, spawn: { ...spawn, initialPopulation: Math.round(numeric(e.target.value, 0, 20000)) } })} /></div>}
      <label className="toggle"><input type="checkbox" checked={spawn.groupSpawning} onChange={e => setSettings({ ...settings, spawn: { ...spawn, groupSpawning: e.target.checked } })} /> Allow group spawning</label>
      <div className="section-label spaced">GROUP TEMPLATES</div>
      <p className="hint">Set the number of groups and members of each agent type. Members count toward the population above and arrive together at one entrance (up to {MAX_GROUP_TEMPLATE_SIZE} per group).</p>
      {!spawn.groupSpawning && <div className="hint">Enable group spawning to use these templates.</div>}
      {spawn.groupTemplates.map(group => (
        <div className="pop-row" key={group.id}>
          <label className="field"><span>Group name</span><input value={group.name} onChange={e => updateGroup(group.id, { name: e.target.value })} /></label>
          <label className="field"><span>Number of groups</span><input type="number" min={1} max={20000} value={group.count} onChange={e => updateGroup(group.id, { count: Math.round(numeric(e.target.value, 1, 20000)) })} /></label>
          {archetypes.map(a => <label className="field" key={a.id}><span>{a.name} per group</span><input type="number" min={0} max={MAX_GROUP_TEMPLATE_SIZE} value={group.members.find(m => m.archetypeId === a.id)?.count ?? 0}
            onChange={e => setMemberCount(group, a.id, Math.round(numeric(e.target.value, 0, MAX_GROUP_TEMPLATE_SIZE)))} /></label>)}
          {group.members.filter(m => !archetypes.some(a => a.id === m.archetypeId)).map(m => <div className="hint issue-hint" key={m.archetypeId}>Missing agent type ({m.archetypeId}) <button className="link-btn" onClick={() => setMemberCount(group, m.archetypeId, 0)}>Remove</button></div>)}
          <button className="tool" onClick={() => setSettings({ ...settings, spawn: { ...spawn, groupTemplates: spawn.groupTemplates.filter(g => g.id !== group.id) } })}>Delete group template</button>
        </div>
      ))}
      <button className="tool" onClick={() => setSettings({ ...settings, spawn: { ...spawn, groupTemplates: [...spawn.groupTemplates, { id: `group-${Math.random().toString(36).slice(2, 9)}`, name: `Group ${spawn.groupTemplates.length + 1}`, count: 1, members: [] }] } })}>+ Add group template</button>

      <div className="section-label spaced">SIMULATION OBJECTIVE</div>
      {objectives.length === 0 || !objective ? <div className="hint">No objectives defined.</div> : (
        <>
          <select value={objective.id} onChange={e => setSettings({ ...settings, activeObjectiveId: e.target.value })}>
            {objectives.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
          <div className="field"><label>Name</label><input value={objective.name} onChange={e => patchObjective({ name: e.target.value })} /></div>
          <div className="field"><label>Description</label><input value={objective.description} onChange={e => patchObjective({ description: e.target.value })} /></div>
          <div className="field"><label>Strength ({objective.strength})</label>
            <BellSlider min={0} max={100} value={objective.strength} onChange={e => patchObjective({ strength: Number(e.target.value) })} /></div>
          <div className="hint">Destination preference by category</div>
          {OBJECTIVE_CATEGORIES.map(c => (
            <div key={c} className="field bias-row"><label>{c} ({(objective.categoryBias[c] ?? 1).toFixed(1)}×)</label>
              <BellSlider min={0} max={3} step={0.1} value={objective.categoryBias[c] ?? 1} onChange={e => patchObjective({ categoryBias: { ...objective.categoryBias, [c]: Number(e.target.value) } })} /></div>
          ))}
        </>
      )}

      <div className="section-label spaced">VISIT DURATION</div>
      <div className="field"><label>Time scale (1 = real minutes)</label>
        <input type="number" min={0.01} max={10} step={0.05} value={config.visitTimeScale} onChange={e => setConfig(c => ({ ...c, visitTimeScale: numeric(e.target.value, 0.01, 10) }))} /></div>
      <div className="field"><label>Shortest stay ({durations.minFactor.toFixed(2)}× typical)</label>
        <BellSlider min={0.1} max={1} step={0.05} value={durations.minFactor} onChange={e => setSettings({ ...settings, durations: { ...durations, minFactor: Number(e.target.value) } })} /></div>
      <div className="field"><label>Longest stay ({durations.maxFactor.toFixed(2)}× typical)</label>
        <BellSlider min={1} max={4} step={0.1} value={durations.maxFactor} onChange={e => setSettings({ ...settings, durations: { ...durations, maxFactor: Number(e.target.value) } })} /></div>
      <div className="field"><label>Max stay extensions</label>
        <input type="number" min={0} max={5} value={durations.maxExtensions} onChange={e => setSettings({ ...settings, durations: { ...durations, maxExtensions: Math.round(numeric(e.target.value, 0, 5)) } })} /></div>
    </fieldset>
  );
}
