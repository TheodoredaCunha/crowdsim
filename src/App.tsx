import { useEffect, useMemo, useRef, useState } from "react";
import type { LibraryBuilding, LibraryObstacle, MapItem, ParkState, Point, Shape } from "./types";
import { defaultEntrances, normalizeBuilding, presetBuildings, shapeBounds } from "./buildings";
import { legacyObstacleShapes, normalizeObstacle, presetObstacles } from "./obstacles";
import { W, H, initialView, canvasPoint, zoomView } from "./canvasUtils";
import { elevationAt, emptyTerrain, formatHeight, normalizeTerrain, UNIT_METERS } from "./terrain";
import { TerrainEditor, TerrainLayer } from "./TerrainEditor";
import { ParkFormatError, loadPark, savePark } from "./park";
import { SimulationEngine } from "./simEngine";
import { defaultSimConfig, type SimConfig } from "./simTypes";
import { SimulationView } from "./SimulationView";
import { AgentDesigner } from "./AgentDesigner";
import { defaultAgentSettings, normalizeAgentSettings, normalizeLabel, SUGGESTED_LABELS, type AgentSettings } from "./agentTypes";
import { VISIT_MODES, defaultVisit, validateVisit, type VisitDistribution, type VisitDurationConfig } from "./visitDuration";

const starter: ParkState = { items:[], buildings:[], obstacles:[], terrain:emptyTerrain() };
const uid = () => Math.random().toString(36).slice(2,9);
const palette = ["#f4a261","#e76f51","#8ecae6","#90be6d","#cdb4db","#ffd166"];

const TREE_SIZE=44, TREE_SPACING=30, HISTORY_LIMIT=100;
const supportedTypes=["building","tree","entrance","obstacle","wall"];
const OBSTACLE_MIN=6;
const rotationOf=(i:MapItem)=>i.rotation?`rotate(${i.rotation} ${i.x+i.w/2} ${i.y+i.h/2})`:undefined;
const ROTATE_HANDLE=30, SNAP_GRID=16, ROTATE_SNAP=15;
// Footprint (bounding box) area in square metres.
const areaLabel=(i:MapItem)=>`${+(i.w*i.h*UNIT_METERS*UNIT_METERS).toFixed(1)} m²`;

const parseLayout=(json:string)=>loadPark(json);
// Matches the footprint scaling used when drawing a building so entrances stay on its walls.
const footprintScale=(i:MapItem)=>{const b=shapeBounds(i.shapes||[]);return {sx:b.maxX>0?i.w/b.maxX:1,sy:b.maxY>0?i.h/b.maxY:1}};
const removedMessage=(n:number)=>n?`Removed ${n} unsupported legacy element(s) (paths, statues, or fountains).`:"";

function LabelSection({item,suggestions,onChange}:{item:MapItem;suggestions:string[];onChange:(l:string[])=>void}){
  const [text,setText]=useState("");
  const labels=item.labels??[];
  const add=()=>{const l=normalizeLabel(text);if(l&&!labels.includes(l))onChange([...labels,l]);setText("")};
  const options=[...new Set([...SUGGESTED_LABELS,...suggestions])].filter(l=>!labels.includes(l));
  return <div className="field label-section"><label>Labels (agents' interests match these)</label>
    <div className="label-chips">{labels.map(l=><span key={l} className="label-chip">{l}<button title="Remove label" onClick={()=>onChange(labels.filter(x=>x!==l))}>×</button></span>)}{!labels.length&&<small className="field-note">No labels yet</small>}</div>
    <div className="two-fields"><input list="label-options" placeholder="Add label…" value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")add()}}/><button className="ghost" disabled={!normalizeLabel(text)} onClick={add}>Add</button></div>
    <datalist id="label-options">{options.map(l=><option key={l} value={l}/>)}</datalist>
  </div>;
}

function VisitSection({item,onChange}:{item:MapItem;onChange:(v:VisitDurationConfig|undefined)=>void}){
  const category=item.category||"Other";
  const v=item.visit??defaultVisit(category);
  const problems=validateVisit(v);
  const set=(p:Partial<VisitDurationConfig>)=>onChange({...v,...p});
  const minutes=(key:"typicalMinutes"|"minMinutes"|"maxMinutes",label:string)=><div className="field"><label>{label}</label><input type="number" min={0.5} step={0.5} value={v[key]??""} onChange={e=>set({[key]:e.target.value===""?undefined:+e.target.value})}/></div>;
  return <div className="field visit-section"><label>Visitor behavior · visit duration</label>
    <select value={v.mode} onChange={e=>{const mode=e.target.value as VisitDurationConfig["mode"];onChange(mode==="continuous"?{mode}:{...defaultVisit(category),...v,mode})}}>{VISIT_MODES.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select>
    <small className="field-note">{VISIT_MODES.find(m=>m.id===v.mode)?.hint}</small>
    {v.mode!=="continuous"&&<>
      {minutes("typicalMinutes","Typical (minutes)")}
      <div className="two-fields">{minutes("minMinutes","Minimum")}{minutes("maxMinutes","Maximum")}</div>
      <div className="field"><label>Distribution</label><select value={v.distribution??"normal"} onChange={e=>set({distribution:e.target.value as VisitDistribution})}><option value="normal">Normal</option><option value="uniform">Uniform</option><option value="logNormal">Log-normal</option></select></div>
    </>}
    {problems.map(p=><small key={p} className="field-note issue-hint">{p}</small>)}
    <button className="ghost" disabled={item.visit===undefined} onClick={()=>onChange(undefined)}>Reset to {category.toLowerCase()} default</button>
  </div>;
}

export default function App(){
  const [initial]=useState(()=>{
    const saved=localStorage.getItem("parkfoundry-state");
    if(!saved)return {state:starter,message:""};
    try{const result=parseLayout(saved);return {state:result.state,message:removedMessage(result.removed)}}
    catch(error){console.error("Could not load saved park layout:",error);return {state:starter,message:"Could not load the saved park layout."}}
  });
  const [state,setState]=useState<ParkState>(initial.state);
  const [notice,setNotice]=useState(initial.message);
  const [tab,setTab]=useState<"layout"|"workshop"|"terrain"|"sim"|"agents">("layout");
  const [agentSettings,setAgentSettings]=useState<AgentSettings>(()=>{try{const s=localStorage.getItem("parkfoundry-agents");return s?normalizeAgentSettings(JSON.parse(s)):defaultAgentSettings()}catch{return defaultAgentSettings()}});
  const [parkName,setParkName]=useState(()=>localStorage.getItem("parkfoundry-name")||"My Theme Park");
  const [simConfig,setSimConfig]=useState<SimConfig>(defaultSimConfig);
  const [simStatus,setSimStatus]=useState<"idle"|"running"|"paused">("idle");
  const engine=useRef<SimulationEngine>(null as unknown as SimulationEngine);
  if(!engine.current)engine.current=new SimulationEngine();
  const locked=simStatus!=="idle";
  const parkLabels=useMemo(()=>[...new Set(state.items.flatMap(i=>i.labels??[]))].sort(),[state.items]);
  const [showElevation,setShowElevation]=useState(true);
  const [tool,setTool]=useState<"select"|"entrance"|"tree">("select");
  const [draftKind,setDraftKind]=useState<"building"|"obstacle">("building");
  const rotating=useRef<{id:string;moved:boolean}|null>(null);
  const [editingId,setEditingId]=useState<string|null>(null);
  const [selection,setSelection]=useState<string[]>([]);
  const [marquee,setMarquee]=useState<{x:number;y:number;w:number;h:number}|null>(null);
  const setSelected=(id:string|null)=>setSelection(id?[id]:[]);
  const [draft,setDraft]=useState<LibraryBuilding|null>(null);
  const [shapeTool,setShapeTool]=useState<"rect"|"circle"|"freeform"|"entrance">("rect");
  const [drawing,setDrawing]=useState(false);
  const [draftStart,setDraftStart]=useState<Point|null>(null);
  const [freePoints,setFreePoints]=useState<Point[]>([]);
  const [shapePreview,setShapePreview]=useState<Shape|null>(null);
  const [showGrid,setShowGrid]=useState(true);
  const [view,setView]=useState(initialView);
  const [panning,setPanning]=useState(false);
  const svgRef=useRef<SVGSVGElement>(null);
  const drag=useRef<{start:Point;items:{id:string;x:number;y:number}[];moved:boolean}|null>(null);
  const marqueeRef=useRef<{start:Point;base:string[]}|null>(null);
  const selectionRef=useRef(selection);selectionRef.current=selection;
  const resize=useRef<{id:string;startX:number;startY:number;w:number;h:number;moved:boolean}|null>(null);
  const stateRef=useRef(state);stateRef.current=state;
  const past=useRef<ParkState[]>([]);
  const future=useRef<ParkState[]>([]);
  const lastKey=useRef<string|null>(null);
  // Snapshot the layout before a change; a repeated key (e.g. typing in one field) shares one undo step.
  const record=(key?:string)=>{
    if(key&&key===lastKey.current)return;
    lastKey.current=key??null;
    past.current=[...past.current.slice(-(HISTORY_LIMIT-1)),stateRef.current];
    future.current=[];
  };
  useEffect(()=>{
    const jump=(from:typeof past,to:typeof past)=>{
      const target=from.current.pop();
      if(!target)return;
      to.current.push(stateRef.current);
      lastKey.current=null;drag.current=null;resize.current=null;rotating.current=null;painting.current=null;marqueeRef.current=null;setMarquee(null);
      setState(target);
      setSelected(null);
    };
    const keydown=(e:KeyboardEvent)=>{
      if((tab!=="layout"&&tab!=="terrain")||e.altKey)return;
      const t=e.target as HTMLElement|null;
      if(t&&(t.tagName==="INPUT"||t.tagName==="TEXTAREA"||t.tagName==="SELECT"||t.isContentEditable))return;
      if(tab==="layout"&&(e.key==="Delete"||e.key==="Backspace")){
        const ids=selectionRef.current;
        if(ids.length){e.preventDefault();record();const gone=new Set(ids);setState(s=>({...s,items:s.items.filter(i=>!gone.has(i.id))}));setSelection([])}
        return;
      }
      if(!(e.ctrlKey||e.metaKey))return;
      const k=e.key.toLowerCase();
      if(k==="z"&&!e.shiftKey){e.preventDefault();jump(past,future)}
      else if(k==="y"||(k==="z"&&e.shiftKey)){e.preventDefault();jump(future,past)}
    };
    window.addEventListener("keydown",keydown);
    return ()=>window.removeEventListener("keydown",keydown);
  },[tab]);
  const pan=useRef<{x:number;y:number}|null>(null);
  const painting=useRef<Point|null>(null);
  useEffect(()=>{localStorage.setItem("parkfoundry-name",parkName)},[parkName]);
  useEffect(()=>{localStorage.setItem("parkfoundry-state",JSON.stringify(state))},[state]);
  useEffect(()=>{localStorage.setItem("parkfoundry-agents",JSON.stringify(agentSettings))},[agentSettings]);
  useEffect(()=>{
    const svg=svgRef.current;
    if((tab!=="layout"&&tab!=="terrain"&&tab!=="sim")||!svg)return;
    const wheel=(e:WheelEvent)=>{
      e.preventDefault();
      const anchor=canvasPoint(svg,e.clientX,e.clientY);
      const factor=Math.exp(Math.max(-1,Math.min(1,e.deltaY*0.001)));
      setView(v=>zoomView(v,factor,anchor));
    };
    svg.addEventListener("wheel",wheel,{passive:false});
    // Keep the visible area matching the element's shape so the canvas fills it with no letterboxing or clipping.
    const fit=()=>{const r=svg.getBoundingClientRect();if(r.width>0&&r.height>0)setView(v=>({...v,h:v.w*r.height/r.width}))};
    const observer=new ResizeObserver(fit);
    observer.observe(svg);fit();
    return ()=>{svg.removeEventListener("wheel",wheel);observer.disconnect()};
  },[tab]);
  const selectedSet=new Set(selection);
  const selectedItem=selection.length===1?state.items.find(i=>i.id===selection[0]):undefined;
  const mapPoint=(e:React.PointerEvent)=>canvasPoint(svgRef.current!,e.clientX,e.clientY);
  const updateItem=(id:string,patch:Partial<MapItem>,historyKey?:string)=>{if(historyKey)record(`${id}:${historyKey}`);setState(s=>({...s,items:s.items.map(i=>i.id===id?{...i,...patch}:i)}))};
  const addLibraryObstacle=(o:LibraryObstacle)=>{record();const x=view.x+view.w/2-o.width/2,y=view.y+view.h/2-o.height/2;setState(s=>({...s,items:[...s.items,{id:uid(),type:"obstacle",name:o.name,x,y,w:o.width,h:o.height,color:o.color,shapes:o.shapes}]}));setTab("layout")};
  const addLibraryBuilding=(b:LibraryBuilding)=>{record();const x=view.x+view.w/2-b.width/2,y=view.y+view.h/2-b.height/2;setState(s=>({...s,items:[...s.items,{id:uid(),type:"building",name:b.name,category:b.category,x,y,w:b.width,h:b.height,color:b.color,shapes:b.shapes,entrances:b.entrances}]}));setTab("layout")};
  const pointerDown=(e:React.PointerEvent<SVGSVGElement>)=>{
    if(tab==="workshop"){
      const p=mapPoint(e);
      if(shapeTool==="entrance"){
        // Clicking an existing entrance removes it; clicking elsewhere adds one.
        setDraft(d=>{if(!d)return d;const near=d.entrances.findIndex(en=>Math.hypot(en.x-p.x,en.y-p.y)<14);return {...d,entrances:near>=0?d.entrances.filter((_,n)=>n!==near):[...d.entrances,p]}});
        return;
      }
      if(shapeTool==="freeform"){setFreePoints(a=>[...a,p]);return}
      setDraftStart(p);setDrawing(true);return;
    }
    if(e.button===0&&tool==="select"&&e.shiftKey){
      e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);
      const start=mapPoint(e);marqueeRef.current={start,base:selection};setMarquee({x:start.x,y:start.y,w:0,h:0});
      return;
    }
    if(e.button===1||e.button===2||(e.button===0&&tool==="select")){
      e.preventDefault();pan.current={x:e.clientX,y:e.clientY};setPanning(true);e.currentTarget.setPointerCapture(e.pointerId);
      if(e.button===0)setSelection([]);
      return;
    }
    if(e.button!==0)return;
    const p=mapPoint(e);
    if(tool==="tree"){
      record();e.currentTarget.setPointerCapture(e.pointerId);painting.current=p;addTree(p);return;
    }
    if(tool==="entrance"){
      record();setState(s=>({...s,items:[...s.items,{id:uid(),type:"entrance",name:"Entrance",x:p.x-22,y:p.y-22,w:44,h:44,color:"#294c3b"}]}));setTool("select");
    }
  };
  const addTree=(p:Point)=>setState(s=>({...s,items:[...s.items,{id:uid(),type:"tree",name:"Tree",x:p.x-TREE_SIZE/2,y:p.y-TREE_SIZE/2,w:TREE_SIZE,h:TREE_SIZE,color:"#5b9a62"}]}));
  const item_min=(id:string)=>stateRef.current.items.find(i=>i.id===id)?.type==="obstacle"?OBSTACLE_MIN:24;
  const pointerMove=(e:React.PointerEvent<SVGSVGElement>)=>{
    if(pan.current){
      const previous=canvasPoint(e.currentTarget,pan.current.x,pan.current.y),current=mapPoint(e);
      const dx=current.x-previous.x,dy=current.y-previous.y;
      pan.current={x:e.clientX,y:e.clientY};
      setView(v=>({...v,x:v.x-dx,y:v.y-dy}));return;
    }
    if(marqueeRef.current){
      const {start,base}=marqueeRef.current,p=mapPoint(e);
      const box={x:Math.min(start.x,p.x),y:Math.min(start.y,p.y),w:Math.abs(p.x-start.x),h:Math.abs(p.y-start.y)};
      setMarquee(box);
      const hit=stateRef.current.items.filter(i=>i.x<box.x+box.w&&i.x+i.w>box.x&&i.y<box.y+box.h&&i.y+i.h>box.y).map(i=>i.id);
      setSelection([...new Set([...base,...hit])]);
      return;
    }
    if(rotating.current){
      const r=rotating.current,item=stateRef.current.items.find(i=>i.id===r.id);
      if(!item)return;
      const p=mapPoint(e);if(!r.moved){record();r.moved=true}
      let deg=Math.atan2(p.y-(item.y+item.h/2),p.x-(item.x+item.w/2))*180/Math.PI+90;
      if(!e.altKey)deg=Math.round(deg/ROTATE_SNAP)*ROTATE_SNAP;
      updateItem(r.id,{rotation:((Math.round(deg)%360)+360)%360});
      return;
    }
    if(painting.current){
      const p=mapPoint(e);
      if(Math.hypot(p.x-painting.current.x,p.y-painting.current.y)>=TREE_SPACING){painting.current=p;addTree(p)}
      return;
    }
    if(!drag.current&&!resize.current)return;const p=mapPoint(e);
    if(drag.current){
      const d=drag.current;if(!d.moved){record();d.moved=true}
      const raw={dx:p.x-d.start.x,dy:p.y-d.start.y},lead=d.items[0];
      // Snap the first item to the grid and move the rest of the group by the same amount; hold Alt for free movement.
      const dx=e.altKey?raw.dx:Math.round((lead.x+raw.dx)/SNAP_GRID)*SNAP_GRID-lead.x,dy=e.altKey?raw.dy:Math.round((lead.y+raw.dy)/SNAP_GRID)*SNAP_GRID-lead.y,origin=new Map(d.items.map(o=>[o.id,o]));
      setState(s=>({...s,items:s.items.map(i=>{const o=origin.get(i.id);return o?{...i,x:o.x+dx,y:o.y+dy}:i})}));
    }
    if(resize.current){const r=resize.current;if(!r.moved){record();r.moved=true}const min=item_min(r.id),a=(stateRef.current.items.find(i=>i.id===r.id)?.rotation||0)*Math.PI/180,ddx=p.x-r.startX,ddy=p.y-r.startY,lx=ddx*Math.cos(a)+ddy*Math.sin(a),ly=-ddx*Math.sin(a)+ddy*Math.cos(a);updateItem(r.id,{w:Math.max(min,r.w+lx),h:Math.max(min,r.h+ly)})}
  };
  const pointerUp=()=>{marqueeRef.current=null;setMarquee(null);pan.current=null;painting.current=null;rotating.current=null;setPanning(false);drag.current=null;resize.current=null;if(drawing&&draftStart){if(shapePreview&&draft)addShape(shapePreview);setShapePreview(null);setDrawing(false);setDraftStart(null)}};
  const beginDrag=(e:React.PointerEvent, item:MapItem)=>{if(tab!=="layout"||tool!=="select"||e.button!==0)return;e.stopPropagation();
    if(e.shiftKey){setSelection(s=>s.includes(item.id)?s.filter(id=>id!==item.id):[...s,item.id]);return}
    const ids=selectedSet.has(item.id)?selection:[item.id];
    setSelection(ids);
    const group=new Set(ids);
    drag.current={start:mapPoint(e),items:state.items.filter(i=>group.has(i.id)).map(i=>({id:i.id,x:i.x,y:i.y})),moved:false};
  };
  const startResize=(e:React.PointerEvent,item:MapItem)=>{if(e.button!==0)return;e.stopPropagation();const p=mapPoint(e);resize.current={id:item.id,startX:p.x,startY:p.y,w:item.w,h:item.h,moved:false}};
  const zoomCenter=(factor:number)=>setView(v=>zoomView(v,factor,{x:v.x+v.w/2,y:v.y+v.h/2}));
  const zoomControls=<div className="zoom-controls"><button className="ghost" aria-label="Zoom out" onClick={()=>zoomCenter(1.25)}>−</button><button className="ghost" aria-label="Reset view" onClick={()=>setView(initialView)}>{Math.round(W/view.w*100)}%</button><button className="ghost" aria-label="Zoom in" onClick={()=>zoomCenter(0.8)}>＋</button></div>;
  const setTerrain=(fn:(t:ParkState["terrain"])=>ParkState["terrain"])=>setState(s=>({...s,terrain:fn(s.terrain)}));
  // Non-interactive copy of the placed items, used as a backdrop in the terrain editor.
  const renderStaticItems=()=>state.items.map(i=><g key={i.id}>
    <g transform={rotationOf(i)}>
      {(i.type==="building"||i.type==="obstacle")&&i.shapes?.length?<g transform={`translate(${i.x},${i.y}) scale(${footprintScale(i).sx},${footprintScale(i).sy})`}>{previewShapes(i.shapes)}</g>:i.type==="tree"?<circle cx={i.x+i.w/2} cy={i.y+i.h/2} r={i.w*.47} fill="#5b9a62"/>:<rect x={i.x} y={i.y} width={i.w} height={i.h} rx="5" fill={i.color}/>}
      {i.type==="building"&&(i.entrances||[]).map((en,n)=>entranceMarker({x:i.x+en.x*footprintScale(i).sx,y:i.y+en.y*footprintScale(i).sy},n))}
    </g>
    {i.type==="building"&&<text x={i.x+i.w/2} y={i.y+i.h+16} textAnchor="middle" fontSize="13" fill="#35413a">{i.name} · {formatHeight(elevationOf(i))}</text>}
  </g>);
  const elevationOf=(i:MapItem)=>i.elevation??elevationAt(state.terrain,{x:i.x+i.w/2,y:i.y+i.h/2});
  const saveBuilding=()=>{
    if(!draft||!draft.shapes.length)return;
    if(draftKind==="obstacle"){
      const id=editingId&&state.obstacles.some(x=>x.id===editingId)?editingId:uid();
      const o=normalizeObstacle({id,name:draft.name,color:draft.color,width:0,height:0,shapes:draft.shapes});record();
      setState(s=>({...s,obstacles:s.obstacles.some(x=>x.id===id)?s.obstacles.map(x=>x.id===id?o:x):[...s.obstacles,o]}));
    }else{
      if(!draft.entrances.length)return;
      const id=editingId&&state.buildings.some(x=>x.id===editingId)?editingId:uid();
      const b=normalizeBuilding({...draft,id});record();
      setState(s=>({...s,buildings:s.buildings.some(x=>x.id===id)?s.buildings.map(x=>x.id===id?b:x):[...s.buildings,b]}));
    }
    setDraft(null);setEditingId(null);setFreePoints([]);setTab("layout");
  };
  const editLibraryBuilding=(b:LibraryBuilding)=>{setDraftKind("building");setShapeTool("rect");setDraft({...b});setEditingId(b.id);setFreePoints([]);setTab("workshop")};
  const editLibraryObstacle=(o:LibraryObstacle)=>{setDraftKind("obstacle");setShapeTool("rect");setDraft({...o,category:"",entrances:[]});setEditingId(o.id);setFreePoints([]);setTab("workshop")};
  const newDraft=(kind:"building"|"obstacle"=draftKind)=>{setEditingId(null);setDraftKind(kind);setShapeTool("rect");setDraft({id:"draft",name:kind==="obstacle"?"New obstacle":"New building",category:"Ride",color:kind==="obstacle"?"#8a8f98":palette[state.buildings.length%palette.length],width:160,height:120,shapes:[],entrances:[]});setFreePoints([])};
  const startRotate=(e:React.PointerEvent,item:MapItem)=>{if(e.button!==0)return;e.stopPropagation();rotating.current={id:item.id,moved:false}};
  const addShape=(shape:Shape)=>setDraft(d=>d?{...d,shapes:[...d.shapes,shape]}:d);
  const workshopMove=(e:React.PointerEvent<SVGSVGElement>)=>{if(tab!=="workshop"||!drawing||!draftStart||!draft)return;const p=mapPoint(e);const x=Math.min(p.x,draftStart.x),y=Math.min(p.y,draftStart.y),w=Math.abs(p.x-draftStart.x),h=Math.abs(p.y-draftStart.y);setShapePreview({kind:shapeTool==="circle"?"circle":"rect",x,y,w,h,fill:draft.color})};
  const removeItem=()=>{if(selection.length){record();setState(s=>({...s,items:s.items.filter(i=>!selectedSet.has(i.id))}))}setSelection([])};
  const exportJSON=()=>{const blob=new Blob([JSON.stringify(savePark(state,parkName,simConfig,agentSettings),null,2)],{type:"application/json"});const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=`${(parkName||"my-theme-park").trim().replace(/[^\w\- ]+/g,"").replace(/\s+/g,"-").toLowerCase()||"my-theme-park"}.json`;a.click();URL.revokeObjectURL(a.href)};
  const importJSON=(f:File)=>{const reader=new FileReader();reader.onload=()=>{try{const result=parseLayout(String(reader.result));record();setState(result.state);setSelected(null);setParkName(result.name);if(result.simulation)setSimConfig(result.simulation);if(result.agents)setAgentSettings(result.agents);setNotice([removedMessage(result.removed),...result.warnings.filter(w=>!w.startsWith("Imported an older"))].filter(Boolean).join(" "))}catch(error){console.error("Could not import park layout:",error);alert(error instanceof ParkFormatError?`Could not import this map:\n- ${error.problems.join("\n- ")}`:"That file is not a valid park layout.")}};reader.onerror=()=>alert("Could not read the park layout file.");reader.readAsText(f)};
  const entranceMarker=(p:Point,key:number)=><g key={key} transform={`translate(${p.x},${p.y})`} pointerEvents="none"><circle r="8" fill="#294c3b" stroke="#fff" strokeWidth="2"/><circle r="2.5" fill="#fff"/></g>;
  const obstacleCard=(o:LibraryObstacle)=><div className="library-card" key={o.id}><div className="building-thumb" style={{background:o.color}}><span>⬟</span></div><div className="lib-info"><b>{o.name}</b><small>{o.width} × {o.height} · {o.shapes.length} {o.shapes.length===1?"shape":"shapes"}</small><button onClick={()=>addLibraryObstacle(o)}>＋ Add to map</button><button onClick={()=>editLibraryObstacle(o)}>✎ {o.id.startsWith("preset-")?"Edit a copy":"Edit"}</button></div></div>;
  const libraryCard=(b:LibraryBuilding)=><div className="library-card" key={b.id}><div className="building-thumb" style={{background:b.color}}><span>▰</span></div><div className="lib-info"><b>{b.name}</b><small>{b.category} · {b.width} × {b.height} · {b.entrances.length} {b.entrances.length===1?"entrance":"entrances"}</small><button onClick={()=>addLibraryBuilding(b)}>＋ Add to map</button><button onClick={()=>editLibraryBuilding(b)}>✎ {b.id.startsWith("preset-")?"Edit a copy":"Edit"}</button></div></div>;
  const previewShapes=(shapes:Shape[])=>shapes.map((s,i)=>s.kind==="circle"?<ellipse key={i} cx={s.x+s.w/2} cy={s.y+s.h/2} rx={s.w/2} ry={s.h/2} fill={s.fill||"#f4a261"} stroke="#4d555b" strokeWidth="2"/>:s.kind==="polygon"?<polygon key={i} points={(s.points||[]).map(p=>`${p.x},${p.y}`).join(" ")} fill={s.fill||"#f4a261"} stroke="#4d555b" strokeWidth="2"/>:<rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} fill={s.fill||"#f4a261"} stroke="#4d555b" strokeWidth="2" rx="3"/>);
  return <div className="app">
    <header className="topbar"><div className="brand"><span className="brand-mark">✳</span><div><b>ParkFoundry</b><small>THEME PARK DESIGN STUDIO</small></div></div><div className="top-actions"><input className="park-name" aria-label="Park name" value={parkName} onChange={e=>setParkName(e.target.value)} disabled={locked}/><span className="save-status">● Saved locally</span><button className="ghost" disabled={locked} title={locked?"Stop the simulation to edit":undefined} onClick={()=>{if(confirm("Clear the current park layout?")){record();setState(starter);setSelected(null)}}}>Clear park</button><label className={`ghost import-map${locked?" disabled":""}`}>Import map<input type="file" accept="application/json,.json" disabled={locked} onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(f)importJSON(f)}}/></label><button className="primary" onClick={exportJSON}>Export map ↗</button></div></header>
    <nav className="tabs"><button disabled={locked} className={tab==="layout"?"active":""} onClick={()=>setTab("layout")}>▦　Layout builder</button><button disabled={locked} className={tab==="workshop"&&draftKind==="building"?"active":""} onClick={()=>{setTab("workshop");if(!draft||draftKind!=="building")newDraft("building")}}>✎　Building workshop</button><button disabled={locked} className={tab==="workshop"&&draftKind==="obstacle"?"active":""} onClick={()=>{setTab("workshop");if(!draft||draftKind!=="obstacle")newDraft("obstacle")}}>⬟　Obstacle editor</button><button disabled={locked} className={tab==="terrain"?"active":""} onClick={()=>setTab("terrain")}>⛰　Terrain & Elevation</button><button disabled={locked} className={tab==="agents"?"active":""} onClick={()=>setTab("agents")}>☺　Agent designer</button><button className={tab==="sim"?"active":""} onClick={()=>setTab("sim")}>▶　Simulation{locked&&<em className="live-dot"> ●</em>}</button>{locked&&<span className="future-label">EDITING LOCKED WHILE SIMULATING</span>}</nav>
    {tab==="layout"?<main className="workspace">
      <aside className="sidebar left"><div className="side-heading"><div><b>Build your park</b><small>Choose an element to place</small></div></div>
        <div className="section-label">TOOLS</div><div className="tool-grid">
          {(["select","entrance","tree"] as const).map(t=><button key={t} className={`tool ${tool===t?"chosen":""}`} onClick={()=>setTool(t)}><span>{({select:"↖",entrance:"⇥",tree:"♣"})[t]}</span>{({select:"Select / move",entrance:"Entrance",tree:"Paint trees"})[t]}</button>)}
        </div>
        <div className="hint">All areas except trees, obstacles and buildings are walkable. Place an entrance to mark where visitors enter.</div>
        {tool==="entrance"&&<div className="hint">Click the map to place an entrance.</div>}
        {notice&&<div className="hint" role="status">{notice}</div>}
        <div className="section-label spaced">PRESET BUILDINGS <span>{presetBuildings.length}</span></div>
        <div className="library">{presetBuildings.map(libraryCard)}</div>
        <div className="section-label spaced">MY BUILDINGS <span>{state.buildings.length}</span></div>
        <button className="new-building" onClick={()=>{setTab("workshop");newDraft("building")}}>＋ Create custom building</button>
        <div className="library">{state.buildings.length===0?<div className="empty-library">Your custom buildings will appear here. Create one in the workshop, then add it to the map.</div>:state.buildings.map(libraryCard)}</div>
        <div className="section-label spaced">PRESET OBSTACLES <span>{presetObstacles.length}</span></div>
        <div className="library">{presetObstacles.map(obstacleCard)}</div>
        <div className="section-label spaced">MY OBSTACLES <span>{state.obstacles.length}</span></div>
        <button className="new-building" onClick={()=>{setTab("workshop");newDraft("obstacle")}}>＋ Create custom obstacle</button>
        <div className="library">{state.obstacles.length===0?<div className="empty-library">Obstacles are things visitors can't walk through, like walls, lakes or statues. Draw your own in the obstacle editor.</div>:state.obstacles.map(obstacleCard)}</div>
        <div className="side-foot"><label className="toggle"><input type="checkbox" checked={showGrid} onChange={e=>setShowGrid(e.target.checked)}/> Show grid</label><label className="toggle"><input type="checkbox" checked={showElevation} onChange={e=>setShowElevation(e.target.checked)}/> Show elevation</label><label className="import-btn">Import layout<input type="file" accept="application/json" onChange={e=>e.target.files?.[0]&&importJSON(e.target.files[0])}/></label></div>
      </aside>
      <section className="canvas-area"><div className="canvas-top"><div><b>Park layout</b><small>Untitled park · Top-down view</small></div><div className="canvas-meta"><span>{state.items.length} placed elements</span>{zoomControls}</div></div>
        <div className="canvas-wrap"><svg ref={svgRef} viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} className="park-canvas fill-canvas" style={{cursor:panning?"grabbing":tool==="select"?"grab":"crosshair"}} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp} onPointerLeave={()=>{if(!pan.current)pointerUp()}} onContextMenu={e=>e.preventDefault()}>
          <rect x={view.x-view.w*100} y={view.y-view.h*100} width={view.w*201} height={view.h*201} fill="#e9eee7"/>{showGrid&&<defs><pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M 32 0 L 0 0 0 32" fill="none" stroke="#d7dfd5" strokeWidth="1"/></pattern></defs>}{showGrid&&<rect x={view.x-view.w*100} y={view.y-view.h*100} width={view.w*201} height={view.h*201} fill="url(#grid)"/>}
          {showElevation&&<TerrainLayer terrain={state.terrain}/>}
          {state.items.map(i=><g key={i.id} onPointerDown={e=>beginDrag(e,i)} className="map-item" style={{cursor:"move"}}>
            <g transform={rotationOf(i)}>
            {(i.type==="building"||i.type==="obstacle")&&i.shapes?.length?<g transform={`translate(${i.x},${i.y}) scale(${footprintScale(i).sx},${footprintScale(i).sy})`}>{previewShapes(i.shapes)}</g>:i.type==="tree"?<><circle cx={i.x+i.w/2} cy={i.y+i.h/2} r={i.w*.47} fill="#5b9a62"/><circle cx={i.x+i.w/2-7} cy={i.y+i.h/2-7} r={i.w*.22} fill="#78b47c"/></>:i.type==="entrance"?<g transform={`translate(${i.x},${i.y}) scale(${i.w/44},${i.h/44})`}><rect width="44" height="44" rx="8" fill={i.color}/><path d="M12 22h19m-7-7 7 7-7 7" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/></g>:<rect x={i.x} y={i.y} width={i.w} height={i.h} rx="5" fill={i.color}/>}
            {i.type==="building"&&<><rect x={i.x} y={i.y} width={i.w} height={i.h} fill="none" stroke={i.color} strokeWidth="3" rx="5"/>{(i.entrances||[]).map((en,n)=>entranceMarker({x:i.x+en.x*footprintScale(i).sx,y:i.y+en.y*footprintScale(i).sy},n))}</>}
            {selectedSet.has(i.id)&&<><rect x={i.x-4} y={i.y-4} width={i.w+8} height={i.h+8} fill="none" stroke="#3867d6" strokeWidth="2" strokeDasharray="5 4"/>{selectedItem?.id===i.id&&<rect x={i.x+i.w-7} y={i.y+i.h-7} width="14" height="14" fill="#fff" stroke="#3867d6" strokeWidth="2" onPointerDown={e=>startResize(e,i)}/>}{selectedItem?.id===i.id&&<g onPointerDown={e=>startRotate(e,i)} style={{cursor:"grab"}}><line x1={i.x+i.w/2} y1={i.y-4} x2={i.x+i.w/2} y2={i.y-ROTATE_HANDLE} stroke="#3867d6" strokeWidth="2"/><circle cx={i.x+i.w/2} cy={i.y-ROTATE_HANDLE} r="8" fill="#fff" stroke="#3867d6" strokeWidth="2"/><text x={i.x+i.w/2} y={i.y-ROTATE_HANDLE+4} textAnchor="middle" fontSize="11" fill="#3867d6" pointerEvents="none">↻</text></g>}</>}
            </g>
            {i.type==="building"&&<text x={i.x+i.w/2} y={i.y+i.h+16} textAnchor="middle" fontSize="13" fill="#35413a" pointerEvents="none">{i.name}{showElevation&&elevationOf(i)!==0?` · ${formatHeight(elevationOf(i))}`:""}{i.showArea?` · ${areaLabel(i)}`:""}</text>}
            {i.type==="obstacle"&&<text x={i.x+i.w/2} y={i.y+i.h/2+4} textAnchor="middle" fontSize="12" fill="#fff" stroke="#35413a" strokeWidth="3" paintOrder="stroke" pointerEvents="none">{i.name}{i.showArea?` · ${areaLabel(i)}`:""}</text>}
            {i.type==="entrance"&&<text x={i.x+i.w/2} y={i.y+i.h+16} textAnchor="middle" fontSize="13" fill="#35413a">{i.name}</text>}
          </g>)}
          {marquee&&<rect x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h} fill="rgba(56,103,214,.12)" stroke="#3867d6" strokeWidth="1.5" strokeDasharray="5 4" pointerEvents="none"/>}
        </svg></div><div className="canvas-footer"><span>Drag empty space to pan · Shift+click or Shift+drag to multi-select · Scroll to zoom · Middle-drag pans with any tool</span><span>Select an element to move or resize it</span></div>
      </section>
      <aside className="sidebar right"><div className="side-heading"><div><b>{selection.length>1?"Multiple selection":selectedItem?"Element properties":"Park inspector"}</b><small>{selection.length>1?`${selection.length} elements selected`:selectedItem?"Selected map element":"Your park at a glance"}</small></div></div>
        {selection.length>1?<div className="inspector-empty"><div>⧉</div><b>{selection.length} elements selected</b><p>Drag any selected element to move the group. Shift-click to add or remove elements.</p><button className="danger full" onClick={removeItem}>Delete {selection.length} elements</button></div>:selectedItem?<><div className="inspector-preview" style={{background:selectedItem.color}}><span>{selectedItem.type==="building"?"▰":selectedItem.type==="tree"?"♣":selectedItem.type==="obstacle"?"⬟":"⇥"}</span></div><div className="field"><label>Name / label</label><input value={selectedItem.name} onChange={e=>updateItem(selectedItem.id,{name:e.target.value},"name")}/></div>{selectedItem.type==="obstacle"&&<div className="field"><label>Color</label><div className="swatches">{["#8a8f98","#b5654a","#a8794a","#3f8a4f","#5aa9d6","#3a3f47"].map(c=><button key={c} style={{background:c}} className={selectedItem.color===c?"swatch active":"swatch"} onClick={()=>updateItem(selectedItem.id,{color:c,shapes:(selectedItem.shapes||[]).map(s=>({...s,fill:c}))},"color")}/>)}</div></div>}<div className="field"><label>Rotation (°)</label><div className="two-fields"><input type="number" value={Math.round(selectedItem.rotation||0)} onChange={e=>updateItem(selectedItem.id,{rotation:((+e.target.value%360)+360)%360},"rotation")}/><button className="ghost" onClick={()=>updateItem(selectedItem.id,{rotation:((selectedItem.rotation||0)+90)%360})}>↻ 90°</button></div></div><div className="field"><label>Elevation</label>{selectedItem.type==="building"?<div className="two-fields"><input type="number" step="0.5" placeholder={`${formatHeight(elevationAt(state.terrain,{x:selectedItem.x+selectedItem.w/2,y:selectedItem.y+selectedItem.h/2}))} (terrain)`} value={selectedItem.elevation??""} onChange={e=>updateItem(selectedItem.id,{elevation:e.target.value===""||!Number.isFinite(+e.target.value)?undefined:+e.target.value},"elevation")}/><button className="ghost" disabled={selectedItem.elevation===undefined} onClick={()=>updateItem(selectedItem.id,{elevation:undefined})}>Use terrain</button></div>:null}<small className="field-note">{formatHeight(elevationOf(selectedItem))} · {selectedItem.elevation!==undefined?"manual override":"inherited from terrain"}</small></div><div className="field"><label>Position</label><div className="two-fields"><input type="number" value={Math.round(selectedItem.x)} onChange={e=>updateItem(selectedItem.id,{x:+e.target.value},"x")}/><input type="number" value={Math.round(selectedItem.y)} onChange={e=>updateItem(selectedItem.id,{y:+e.target.value},"y")}/></div></div><div className="field"><label>Size</label><div className="two-fields"><input type="number" value={Math.round(selectedItem.w)} onChange={e=>updateItem(selectedItem.id,{w:Math.max(selectedItem.type==="obstacle"?OBSTACLE_MIN:20,+e.target.value)},"w")}/><input type="number" value={Math.round(selectedItem.h)} onChange={e=>updateItem(selectedItem.id,{h:Math.max(selectedItem.type==="obstacle"?OBSTACLE_MIN:20,+e.target.value)},"h")}/></div>{(selectedItem.type==="building"||selectedItem.type==="obstacle")&&<label className="toggle area-toggle"><input type="checkbox" checked={!!selectedItem.showArea} onChange={e=>updateItem(selectedItem.id,{showArea:e.target.checked})}/> Show size on map ({areaLabel(selectedItem)})</label>}</div>{selectedItem.type==="building"&&<LabelSection item={selectedItem} suggestions={parkLabels} onChange={labels=>updateItem(selectedItem.id,{labels:labels.length?labels:undefined},"labels")}/>}{selectedItem.type==="building"&&<VisitSection item={selectedItem} onChange={visit=>updateItem(selectedItem.id,{visit},"visit")}/>}<button className="danger full" onClick={removeItem}>Delete element</button></>:<div className="inspector-empty"><div>⌖</div><b>Nothing selected</b><p>Select an element on the map to edit its position, size, or name.</p><div className="stats"><div><b>{state.items.filter(i=>i.type==="building").length}</b><small>Buildings</small></div><div><b>{state.items.filter(i=>i.type==="entrance").length}</b><small>Entrances</small></div><div><b>{state.items.filter(i=>i.type==="tree").length}</b><small>Trees</small></div><div><b>{state.items.filter(i=>i.type==="obstacle").length}</b><small>Obstacles</small></div></div></div>}
        <div className="sim-placeholder"><span>◎</span><div><b>Crowd simulation</b><small>Planned module</small><p>The park layout you create here will become the input for a future crowd simulation.</p></div></div>
      </aside>
    </main>:tab==="sim"?<SimulationView engine={engine.current} park={state} config={simConfig} setConfig={setSimConfig} agents={agentSettings} setAgents={setAgentSettings} onStatus={setSimStatus} view={view} setView={setView} svgRef={svgRef} showGrid={showGrid} showElevation={showElevation} renderItems={renderStaticItems} zoomControls={zoomControls}/>:tab==="agents"?<AgentDesigner settings={agentSettings} setSettings={setAgentSettings} parkLabels={parkLabels}/>:tab==="terrain"?<TerrainEditor terrain={state.terrain} setTerrain={setTerrain} record={record} renderItems={renderStaticItems} view={view} setView={setView} svgRef={svgRef} showElevation={showElevation} setShowElevation={setShowElevation} showGrid={showGrid} zoomControls={zoomControls}/>:<main className="workshop"><aside className="workshop-tools"><b>{draftKind==="obstacle"?"Obstacle editor":"Building workshop"}</b><small>{draftKind==="obstacle"?"Draw an obstacle visitors can't walk through":"Draw a footprint from basic shapes"}</small><div className="section-label">DRAW TOOLS</div>{(draftKind==="obstacle"?["rect","circle","freeform"] as const:["rect","circle","freeform","entrance"] as const).map(t=><button className={`tool ${shapeTool===t?"chosen":""}`} onClick={()=>setShapeTool(t)} key={t}><span>{t==="rect"?"▱":t==="circle"?"◯":t==="freeform"?"⌁":"⇥"}</span>{t==="rect"?"Rectangle / square":t==="circle"?"Circle / ellipse":t==="freeform"?"Freeform polygon":"Entrance"}</button>)}<p className="hint">{shapeTool==="entrance"?"Click the edge of your footprint to add an entrance. Click an existing entrance to remove it. At least one is required.":shapeTool==="freeform"?"Click points on the canvas to create a polygon. Click Finish polygon to close it.": "Click and drag on the canvas to draw a shape. You can layer multiple shapes."}</p>{shapeTool==="freeform"&&<button className="primary full" disabled={freePoints.length<3} onClick={()=>{addShape({kind:"polygon",x:0,y:0,w:0,h:0,points:freePoints,fill:draft?.color});setFreePoints([])}}>Finish polygon</button>}<div className="section-label spaced">{draftKind==="obstacle"?"OBSTACLE DETAILS":"BUILDING DETAILS"}</div><div className="field"><label>{draftKind==="obstacle"?"Obstacle name":"Building name"}</label><input value={draft?.name||""} onChange={e=>setDraft(d=>d?{...d,name:e.target.value}:d)}/></div>{draftKind==="building"&&<div className="field"><label>Category</label><select value={draft?.category||"Ride"} onChange={e=>setDraft(d=>d?{...d,category:e.target.value}:d)}>{["Ride","Restaurant","Shop","Toilet","Service","Other"].map(v=><option>{v}</option>)}</select></div>}<div className="field"><label>Footprint color</label><div className="swatches">{palette.map(c=><button key={c} style={{background:c}} className={draft?.color===c?"swatch active": "swatch"} onClick={()=>setDraft(d=>d?{...d,color:c,shapes:d.shapes.map(s=>({...s,fill:c}))}:d)}/>)}</div></div><button className="primary full save-building" onClick={saveBuilding} disabled={!draft?.shapes.length||(draftKind==="building"&&!draft?.entrances.length)}>{draftKind==="obstacle"?"Save to obstacle library":"Save to building library"}</button>{draftKind==="building"&&!!draft?.shapes.length&&!draft.entrances.length&&<p className="hint">Add at least one entrance to save this building.</p>}<button className="ghost full" onClick={()=>{setDraft(null);setTab("layout")}}>Cancel</button></aside><section className="workshop-main"><div className="canvas-top"><div><b>{draftKind==="obstacle"?"Obstacle shape editor":"Footprint editor"}</b><small>Draw multiple shapes to compose a {draftKind==="obstacle"?"complex obstacle":"building footprint"}</small></div><span className="canvas-meta">Click + drag to draw · Freeform: click points</span></div><div className="canvas-wrap"><svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="park-canvas workshop-canvas" onPointerDown={pointerDown} onPointerMove={workshopMove} onPointerUp={pointerUp} onPointerLeave={pointerUp}><rect width={W} height={H} fill="#f5f6f2"/><defs><pattern id="wgrid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="#e1e5df"/></pattern></defs><rect width={W} height={H} fill="url(#wgrid)"/>{draft&&previewShapes(draft.shapes)}{draft?.entrances.map(entranceMarker)}{shapePreview&&previewShapes([shapePreview])}{freePoints.length>0&&<><polyline points={freePoints.map(p=>`${p.x},${p.y}`).join(" ")} fill="none" stroke="#3867d6" strokeWidth="3" strokeDasharray="6 4"/>{freePoints.map((p,i)=><circle key={i} cx={p.x} cy={p.y} r="5" fill="#3867d6"/>)}</>}</svg></div><div className="canvas-footer"><span>{draft?.shapes.length||0} shapes in this footprint</span><span>Shapes are combined into one reusable building asset</span></div></section></main>}
    <footer className="app-footer"><span>ParkFoundry <i>v0.1 starter</i></span><span>Layout builder only · Crowd simulation is intentionally not implemented</span></footer>
  </div>
}
