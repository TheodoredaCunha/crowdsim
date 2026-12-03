import { useMemo, useState } from "react";
import {
  ARCHETYPE_COLORS, FORMATIONS, ICONS, REACTION_DEFS, TENDENCY_DEFS, duplicateArchetype, newArchetype, normalizeLabel, sampleTraits, syncPopulation,
  type AgentArchetype, type AgentSettings, type InterestMode, type TraitDef,
} from "./agentTypes";
import { BellSlider } from "./BellSlider";

type Tab = "general" | "interests" | "tendencies" | "reactions" | "social" | "advanced";
const TABS: [Tab, string][] = [["general", "General"], ["interests", "Interests"], ["tendencies", "Tendencies"], ["reactions", "Reactions"], ["social", "Social"], ["advanced", "Advanced"]];

function Slider({ label, hint, value, onChange, max = 100 }: { label: string; hint?: string; value: number; onChange: (v: number) => void; max?: number }) {
  return (
    <label className="field slider-field" title={hint}>
      <span>{label}<b>{Math.round(value)}</b></span>
      <BellSlider min={0} max={max} value={value} onChange={e => onChange(Number(e.target.value))} />
    </label>
  );
}

function TraitGroups({ defs, values, onChange }: { defs: TraitDef[]; values: Record<string, number>; onChange: (id: string, v: number) => void }) {
  const groups = [...new Set(defs.map(d => d.group))];
  return <>{groups.map(g => (
    <div key={g}>
      <div className="section-label spaced">{g}</div>
      {defs.filter(d => d.group === g).map(d => <Slider key={d.id} label={d.label} hint={d.hint} value={values[d.id] ?? 50} onChange={v => onChange(d.id, v)} />)}
    </div>
  ))}</>;
}

export function AgentDesigner({ settings, setSettings, parkLabels }: { settings: AgentSettings; setSettings: (s: AgentSettings) => void; parkLabels: string[] }) {
  const { archetypes } = settings;
  const [newLabel, setNewLabel] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(archetypes[0]?.id ?? null);
  const [tab, setTab] = useState<Tab>("general");
  const [sample, setSample] = useState<ReturnType<typeof sampleTraits> | null>(null);
  const selected = archetypes.find(a => a.id === selectedId) ?? archetypes[0] ?? null;

  const labelList = useMemo(() => [...new Set([...parkLabels, ...(selected ? Object.keys(selected.interests) : [])])].sort(), [parkLabels, selected]);
  const addLabel = () => {
    const label = normalizeLabel(newLabel);
    if (!label || !selected) return;
    if (!selected.interests[label]) patch({ interests: { ...selected.interests, [label]: { mode: "enabled", intensity: 50 } } });
    setNewLabel("");
  };
  const commit = (list: AgentArchetype[]) => setSettings({ ...settings, archetypes: list, population: syncPopulation(settings.population, list) });
  const patch = (p: Partial<AgentArchetype>) => selected && commit(archetypes.map(a => (a.id === selected.id ? { ...a, ...p } : a)));
  const add = () => { const a = newArchetype(`Visitor ${archetypes.length + 1}`, ARCHETYPE_COLORS[archetypes.length % ARCHETYPE_COLORS.length]); commit([...archetypes, a]); setSelectedId(a.id); };
  const duplicate = () => { if (!selected) return; const c = duplicateArchetype(selected); commit([...archetypes, c]); setSelectedId(c.id); };
  const remove = () => {
    if (!selected) return;
    const rest = archetypes.filter(a => a.id !== selected.id);
    commit(rest); setSelectedId(rest[0]?.id ?? null);
  };
  const traitPreview = useMemo(() => (selected ? sampleTraits(selected, Math.random) : null), [selected, sample]);

  return (
    <div className="designer">
      <aside className="sidebar designer-list">
        <div className="section-label">Agent archetypes</div>
        {archetypes.length === 0 && <p className="hint">No archetypes yet. Add one to start designing visitors.</p>}
        {archetypes.map(a => (
          <div key={a.id} className={`archetype-row${selected?.id === a.id ? " chosen" : ""}`} onClick={() => setSelectedId(a.id)}>
            <span className="dot" style={{ background: a.color }}>{a.icon}</span>
            <span className="name">{a.name}</span>
            <input type="checkbox" title="Enabled" checked={a.enabled} onClick={e => e.stopPropagation()}
              onChange={e => commit(archetypes.map(x => (x.id === a.id ? { ...x, enabled: e.target.checked } : x)))} />
          </div>
        ))}
        <div className="two-fields spaced">
          <button className="tool" onClick={add}>+ Add</button>
          <button className="tool" onClick={duplicate} disabled={!selected}>Duplicate</button>
        </div>
        <button className="tool" onClick={remove} disabled={!selected}>Delete</button>
      </aside>

      <main className="designer-main">
        {!selected ? <p className="hint">Select or add an archetype to edit it.</p> : (
          <>
            <div className="designer-tabs">
              {TABS.map(([id, label]) => <button key={id} className={`tool${tab === id ? " chosen" : ""}`} onClick={() => setTab(id)}>{label}</button>)}
            </div>

            {tab === "general" && (
              <div className="designer-panel">
                <label className="field"><span>Name</span><input value={selected.name} onChange={e => patch({ name: e.target.value })} /></label>
                <label className="field"><span>Description</span><textarea rows={3} value={selected.description} onChange={e => patch({ description: e.target.value })} /></label>
                <div className="section-label">Color</div>
                <div className="swatches">{ARCHETYPE_COLORS.map(c => <button key={c} className={`swatch${selected.color === c ? " chosen" : ""}`} style={{ background: c }} onClick={() => patch({ color: c })} />)}</div>
                <div className="section-label spaced">Icon</div>
                <div className="swatches">{ICONS.map(i => <button key={i} className={`tool icon-pick${selected.icon === i ? " chosen" : ""}`} onClick={() => patch({ icon: i })}>{i}</button>)}</div>
              </div>
            )}

            {tab === "interests" && (
              <div className="designer-panel">
                <p className="hint">Interests apply to building labels. Add labels to buildings in the Layout builder inspector; unset labels are neutral (50).</p>
                <div className="two-fields">
                  <input placeholder="Add a label…" value={newLabel} onChange={e => setNewLabel(e.target.value)}
                    onKeyDown={e => { if (e.key === "Enter") addLabel(); }} />
                  <button className="tool" onClick={addLabel} disabled={!normalizeLabel(newLabel)}>+ Add label</button>
                </div>
                {labelList.length === 0 && <p className="hint">No labels yet. Label a building or add one here.</p>}
                {labelList.map(label => {
                  const configured = selected.interests[label];
                  const s = configured ?? { mode: "enabled" as const, intensity: 50 };
                  const set = (p: Partial<typeof s>) => patch({ interests: { ...selected.interests, [label]: { ...s, ...p } } });
                  const range = s.range ?? [Math.max(0, s.intensity - 20), Math.min(100, s.intensity + 20)];
                  return (
                    <div key={label} className="interest-row">
                      <div className="two-fields">
                        <strong>{label}{!parkLabels.includes(label) && <small className="field-note"> not used by any building</small>}</strong>
                        <select value={s.mode} onChange={e => set({ mode: e.target.value as InterestMode, range: e.target.value === "randomized" ? range as [number, number] : s.range })}>
                          <option value="enabled">Enabled</option><option value="disabled">Disabled</option><option value="randomized">Randomized</option>
                        </select>
                      </div>
                      {s.mode === "enabled" && <Slider label="Intensity" value={s.intensity} onChange={v => set({ intensity: v })} />}
                      {s.mode === "randomized" && (
                        <div className="two-fields">
                          <label className="field"><span>Min</span><input type="number" min={0} max={100} value={range[0]} onChange={e => set({ range: [Math.min(Number(e.target.value), range[1]), range[1]] })} /></label>
                          <label className="field"><span>Max</span><input type="number" min={0} max={100} value={range[1]} onChange={e => set({ range: [range[0], Math.max(Number(e.target.value), range[0])] })} /></label>
                        </div>
                      )}
                      {configured && <button className="link-btn" onClick={() => { const { [label]: _drop, ...rest } = selected.interests; patch({ interests: rest }); }}>Reset to neutral</button>}
                    </div>
                  );
                })}
              </div>
            )}

            {tab === "tendencies" && <div className="designer-panel"><TraitGroups defs={TENDENCY_DEFS} values={selected.tendencies} onChange={(id, v) => patch({ tendencies: { ...selected.tendencies, [id]: v } })} /></div>}
            {tab === "reactions" && <div className="designer-panel"><TraitGroups defs={REACTION_DEFS} values={selected.reactions} onChange={(id, v) => patch({ reactions: { ...selected.reactions, [id]: v } })} /></div>}

            {tab === "social" && (
              <div className="designer-panel">
                <label className="field slider-field" title="Largest number of this agent type that can spawn together at once (1 = always alone)">
                  <span>Spawn together (up to)<b>{selected.social.groupSize[1]}</b></span>
                  <BellSlider min={1} max={20} value={selected.social.groupSize[1]}
                    onChange={e => { const v = Math.max(1, Number(e.target.value)); patch({ social: { ...selected.social, groupSize: [Math.min(selected.social.groupSize[0], v), v] } }); }} />
                </label>
                <div className="two-fields">
                  <label className="field"><span>Group size min</span><input type="number" min={1} max={20} value={selected.social.groupSize[0]}
                    onChange={e => { const v = Math.max(1, Number(e.target.value) || 1); patch({ social: { ...selected.social, groupSize: [v, Math.max(v, selected.social.groupSize[1])] } }); }} /></label>
                  <label className="field"><span>Group size max</span><input type="number" min={1} max={20} value={selected.social.groupSize[1]}
                    onChange={e => { const v = Math.max(1, Number(e.target.value) || 1); patch({ social: { ...selected.social, groupSize: [Math.min(v, selected.social.groupSize[0]), v] } }); }} /></label>
                </div>
                <Slider label="Group probability %" value={selected.social.groupProbability} onChange={v => patch({ social: { ...selected.social, groupProbability: v } })} />
                <Slider label="Cohesion" hint="How often followers stay with the leader" value={selected.social.cohesion} onChange={v => patch({ social: { ...selected.social, cohesion: v } })} />
                <Slider label="Leader tendency" value={selected.social.leaderTendency} onChange={v => patch({ social: { ...selected.social, leaderTendency: v } })} />
                <label className="field"><span>Formation</span>
                  <select value={selected.social.formation} onChange={e => patch({ social: { ...selected.social, formation: e.target.value as AgentArchetype["social"]["formation"] } })}>
                    {FORMATIONS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
                  </select>
                </label>
              </div>
            )}

            {tab === "advanced" && (
              <div className="designer-panel">
                <Slider label="Trait variation %" hint="How much each visitor's traits differ from the archetype" value={selected.advanced.traitVariation} max={50} onChange={v => patch({ advanced: { ...selected.advanced, traitVariation: v } })} />
                <Slider label="Speed variation %" value={selected.advanced.speedVariation} max={50} onChange={v => patch({ advanced: { ...selected.advanced, speedVariation: v } })} />
              </div>
            )}
          </>
        )}
      </main>

      <aside className="sidebar designer-preview">
        <div className="section-label">Preview</div>
        {selected ? (
          <>
            <div className="preview-dot" style={{ background: selected.color }}>{selected.icon}</div>
            <strong>{selected.name}</strong>
            <p className="hint">{selected.description || "No description."}</p>
            <button className="tool" onClick={() => setSample(traitPreview)}>Sample a visitor</button>
            {traitPreview && (
              <div className="sample-box">
                <div className="section-label">Sampled values</div>
                {Object.keys(traitPreview.interests).map(label => <div key={label} className="sample-line"><span>{label}</span><b>{Math.round(traitPreview.interests[label])}</b></div>)}
                {TENDENCY_DEFS.slice(0, 6).map(d => <div key={d.id} className="sample-line"><span>{d.label}</span><b>{Math.round(traitPreview.tendencies[d.id] ?? 50)}</b></div>)}
              </div>
            )}
          </>
        ) : <p className="hint">Nothing selected.</p>}
      </aside>
    </div>
  );
}
