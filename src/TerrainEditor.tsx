import { useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, PointerEvent as ReactPointerEvent, ReactNode, RefObject, SetStateAction } from "react";
import type { ElevationZone, Point, Ramp, Staircase, Terrain } from "./types";
import { canvasPoint, W } from "./canvasUtils";
import { BellSlider } from "./BellSlider";
import type { View } from "./canvasUtils";
import {
  CELL, UNIT_METERS, centroid, connectorLength, connectorMeters, defaultSteps, elevationAt, formatHeight, orientationOf,
  rampSlope, validateTerrain, withOrientation, withSlope, zoneShade, GROUND_COLOR,
} from "./terrain";

const SNAP=16;
const uid=()=>Math.random().toString(36).slice(2,9);
const pts=(poly:Point[])=>poly.map(p=>`${p.x},${p.y}`).join(" ");
const snapPoint=(p:Point,free:boolean):Point=>free?p:{x:Math.round(p.x/SNAP)*SNAP,y:Math.round(p.y/SNAP)*SNAP};
const mid=(a:Point,b:Point):Point=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
const angleOf=(points:[Point,Point])=>Math.atan2(points[1].y-points[0].y,points[1].x-points[0].x)*180/Math.PI;
const SELECT_COLOR="#2f7a45";

/* ---------- shapes shared by the layout canvas and the editor ---------- */
export function ZoneShape({z,showFill,flagged,selected}:{z:ElevationZone;showFill:boolean;flagged:boolean;selected:boolean}){
  const c=centroid(z.polygon);
  return <g>
    <polygon points={pts(z.polygon)} fill={showFill?z.color:"none"} fillOpacity={showFill?.85:0} stroke={flagged?"#d64545":selected?SELECT_COLOR:"#4c8b5a"} strokeWidth={selected?3:2} strokeDasharray={flagged?"8 5":showFill?undefined:"6 4"} strokeLinejoin="round"/>
    <text x={c.x} y={c.y+4} textAnchor="middle" fontSize="13" fontWeight="600" fill="#1f3d2a" stroke="#fff" strokeWidth="3" paintOrder="stroke" pointerEvents="none">{z.name} — {formatHeight(z.height)}</text>
  </g>;
}

export function RampShape({r,selected,flagged}:{r:Ramp;selected:boolean;flagged:boolean}){
  const [a,b]=r.points,L=connectorLength(r.points),w=r.width,up=r.endHeight>=r.startHeight,m=mid(a,b);
  const chevrons:string[]=[];
  for(let x=16;x<L-8;x+=24){const h=w*.28;chevrons.push(up?`M${x-5},${-h} L${x+5},0 L${x-5},${h}`:`M${x+5},${-h} L${x-5},0 L${x+5},${h}`)}
  const steep=Math.abs(r.slope)>8.33;
  return <g>
    <g transform={`translate(${a.x},${a.y}) rotate(${angleOf(r.points)})`}>
      <rect x="0" y={-w/2} width={L} height={w} rx="3" fill="#f6d58e" stroke={flagged?"#d64545":selected?SELECT_COLOR:"#b8862b"} strokeWidth={selected||flagged?3:2} strokeDasharray="10 5"/>
      {chevrons.map((d,i)=><path key={i} d={d} fill="none" stroke="#b8862b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>)}
    </g>
    <text x={m.x} y={m.y+4} textAnchor="middle" fontSize="12" fontWeight="600" fill={steep?"#b3261e":"#5e4411"} stroke="#fff" strokeWidth="3" paintOrder="stroke" pointerEvents="none">{r.name} · {Math.abs(r.slope).toFixed(1)}%</text>
    <text x={a.x} y={a.y-w/2-4} textAnchor="middle" fontSize="11" fill="#5e4411" stroke="#fff" strokeWidth="3" paintOrder="stroke" pointerEvents="none">{formatHeight(r.startHeight)}</text>
    <text x={b.x} y={b.y-w/2-4} textAnchor="middle" fontSize="11" fill="#5e4411" stroke="#fff" strokeWidth="3" paintOrder="stroke" pointerEvents="none">{formatHeight(r.endHeight)}</text>
  </g>;
}

export function StairShape({s,selected,flagged}:{s:Staircase;selected:boolean;flagged:boolean}){
  const [a,b]=s.points,L=connectorLength(s.points),w=s.width,m=mid(a,b),n=Math.min(s.steps,80);
  return <g>
    <g transform={`translate(${a.x},${a.y}) rotate(${angleOf(s.points)})`}>
      <rect x="0" y={-w/2} width={L} height={w} fill="#e8e4d8" stroke={flagged?"#d64545":selected?SELECT_COLOR:"#8a8272"} strokeWidth={selected||flagged?3:2}/>
      {Array.from({length:n-1},(_,k)=><line key={k} x1={L*(k+1)/n} x2={L*(k+1)/n} y1={-w/2} y2={w/2} stroke="#8a8272" strokeWidth="1.5"/>)}
    </g>
    <text x={m.x} y={m.y+4} textAnchor="middle" fontSize="12" fontWeight="600" fill="#4a4538" stroke="#fff" strokeWidth="3" paintOrder="stroke" pointerEvents="none">{s.name} · {s.steps} steps</text>
    <text x={a.x} y={a.y-w/2-4} textAnchor="middle" fontSize="11" fill="#4a4538" stroke="#fff" strokeWidth="3" paintOrder="stroke" pointerEvents="none">{formatHeight(s.startHeight)}</text>
    <text x={b.x} y={b.y-w/2-4} textAnchor="middle" fontSize="11" fill="#4a4538" stroke="#fff" strokeWidth="3" paintOrder="stroke" pointerEvents="none">{formatHeight(s.endHeight)}</text>
  </g>;
}

function PaintCells({terrain}:{terrain:Terrain}){
  return <g pointerEvents="none">{terrain.paint.map(c=><rect key={`${c.cx},${c.cy}`} x={c.cx*CELL} y={c.cy*CELL} width={CELL} height={CELL} fill={zoneShade(c.height)} fillOpacity=".85"/>)}</g>;
}

function IssueMarkers({issues}:{issues:ReturnType<typeof validateTerrain>}){
  return <g pointerEvents="none">{issues.map(i=><g key={i.id} transform={`translate(${i.point.x},${i.point.y})`}><circle r="10" fill="#d64545" stroke="#fff" strokeWidth="2"/><text y="4" textAnchor="middle" fontSize="12" fontWeight="700" fill="#fff">!</text><title>{i.message}</title></g>)}</g>;
}

// Read-only elevation overlay drawn underneath the layout builder's items.
export function TerrainLayer({terrain}:{terrain:Terrain}){
  const issues=useMemo(()=>validateTerrain(terrain),[terrain]);
  const flagged=new Set(issues.map(i=>i.targetId));
  return <g pointerEvents="none">
    {terrain.zones.map(z=><ZoneShape key={z.id} z={z} showFill flagged={flagged.has(z.id)} selected={false}/>)}
    <PaintCells terrain={terrain}/>
    {terrain.stairs.map(s=><StairShape key={s.id} s={s} selected={false} flagged={flagged.has(s.id)}/>)}
    {terrain.ramps.map(r=><RampShape key={r.id} r={r} selected={false} flagged={flagged.has(r.id)}/>)}
    <IssueMarkers issues={issues}/>
  </g>;
}

/* ---------- editor ---------- */
type Tool="select"|"zone"|"brush"|"ramp"|"stairs";
type Sel={kind:"zone"|"ramp"|"stairs";id:string}|null;
type Drag=
  |{kind:"move";start:Point;orig:ElevationZone|Ramp|Staircase;moved:boolean}
  |{kind:"vertex";index:number;orig:ElevationZone;moved:boolean}
  |{kind:"endpoint";index:0|1;id:string;moved:boolean}
  |{kind:"width";id:string;moved:boolean};

type Props={
  terrain:Terrain;
  setTerrain:(fn:(t:Terrain)=>Terrain)=>void;
  record:(key?:string)=>void;
  renderItems:()=>ReactNode;
  view:View;
  setView:Dispatch<SetStateAction<View>>;
  svgRef:RefObject<SVGSVGElement|null>;
  showElevation:boolean;
  setShowElevation:(v:boolean)=>void;
  showGrid:boolean;
  zoomControls:ReactNode;
};

export function TerrainEditor({terrain,setTerrain,record,renderItems,view,setView,svgRef,showElevation,setShowElevation,showGrid,zoomControls}:Props){
  const [tool,setTool]=useState<Tool>("select");
  const [sel,setSel]=useState<Sel>(null);
  const [points,setPoints]=useState<Point[]>([]);
  const [connStart,setConnStart]=useState<Point|null>(null);
  const [cursor,setCursor]=useState<Point|null>(null);
  const [newHeight,setNewHeight]=useState(3);
  const [brushSize,setBrushSize]=useState(2);
  const [erase,setErase]=useState(false);
  const [panning,setPanning]=useState(false);
  const drag=useRef<Drag|null>(null);
  const pan=useRef<{x:number;y:number}|null>(null);
  const brushing=useRef<string|null>(null);
  const terrainRef=useRef(terrain);terrainRef.current=terrain;

  const issues=useMemo(()=>validateTerrain(terrain),[terrain]);
  const flagged=new Set(issues.map(i=>i.targetId));
  const zone=sel?.kind==="zone"?terrain.zones.find(z=>z.id===sel.id):undefined;
  const ramp=sel?.kind==="ramp"?terrain.ramps.find(r=>r.id===sel.id):undefined;
  const stair=sel?.kind==="stairs"?terrain.stairs.find(s=>s.id===sel.id):undefined;
  const connector=ramp||stair;
  const point=(e:ReactPointerEvent)=>canvasPoint(svgRef.current!,e.clientX,e.clientY);

  const chooseTool=(t:Tool)=>{setTool(t);setPoints([]);setConnStart(null);if(t!=="select")setSel(null)};
  const finishZone=(poly:Point[]=points)=>{
    if(poly.length<3)return;
    record();
    const id=uid();
    setTerrain(t=>({...t,zones:[...t.zones,{id,name:`Elevation area ${t.zones.length+1}`,height:newHeight,polygon:poly,color:zoneShade(newHeight)}]}));
    setPoints([]);setTool("select");setSel({kind:"zone",id});
  };
  const removeSelected=()=>{
    if(!sel)return;
    record();
    setTerrain(t=>({...t,zones:t.zones.filter(z=>z.id!==sel.id),ramps:t.ramps.filter(r=>r.id!==sel.id),stairs:t.stairs.filter(s=>s.id!==sel.id)}));
    setSel(null);
  };
  const removeRef=useRef(removeSelected);removeRef.current=removeSelected;
  const finishRef=useRef(finishZone);finishRef.current=finishZone;
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      const t=e.target as HTMLElement|null;
      if(t&&(t.tagName==="INPUT"||t.tagName==="TEXTAREA"||t.tagName==="SELECT"||t.isContentEditable))return;
      if(e.key==="Escape"){setPoints([]);setConnStart(null);drag.current=null}
      else if(e.key==="Enter")finishRef.current();
      else if(e.key==="Delete"||e.key==="Backspace"){e.preventDefault();removeRef.current()}
    };
    window.addEventListener("keydown",key);
    return ()=>window.removeEventListener("keydown",key);
  },[]);

  // Soft brush: each stamp moves cells toward the target height (or toward ground with Shift),
  // weighted by a smooth falloff from the brush centre, so repeated strokes build gentle slopes.
  const paintAt=(p:Point,lower=false)=>{
    const cx=Math.floor(p.x/CELL),cy=Math.floor(p.y/CELL),stamp=`${cx},${cy},${lower}`;
    if(brushing.current===stamp)return;
    brushing.current=stamp;
    const radius=brushSize+1;
    setTerrain(t=>{
      const cells=new Map(t.paint.map(c=>[`${c.cx},${c.cy}`,c]));
      for(let dx=-brushSize-1;dx<=brushSize+1;dx++)for(let dy=-brushSize-1;dy<=brushSize+1;dy++){
        const dist=Math.hypot(dx,dy);
        if(dist>radius)continue;
        const key=`${cx+dx},${cy+dy}`;
        if(erase){if(dist<=brushSize+.5)cells.delete(key);continue}
        const w=(1+Math.cos(Math.PI*dist/(radius+.01)))/2;
        const cur=cells.get(key)?.height??elevationAt(t,{x:(cx+dx+.5)*CELL,y:(cy+dy+.5)*CELL});
        const target=lower?0:newHeight;
        let next=cur+(target-cur)*w*.35;
        if(Math.abs(target-next)<.05)next=target;
        next=Math.round(next*20)/20;
        if(next===cur)continue;
        if(next===0&&lower)cells.delete(key);else cells.set(key,{cx:cx+dx,cy:cy+dy,height:next});
      }
      return {...t,paint:[...cells.values()]};
    });
  };

  const patchConnector=(id:string,fn:<T extends Ramp|Staircase>(c:T)=>T)=>setTerrain(t=>({...t,ramps:t.ramps.map(r=>r.id===id?withSlope(fn(r)):r),stairs:t.stairs.map(s=>s.id===id?fn(s):s)}));
  const patchZone=(id:string,patch:Partial<ElevationZone>)=>setTerrain(t=>({...t,zones:t.zones.map(z=>z.id===id?{...z,...patch}:z)}));
  const edit=(key:string,fn:()=>void)=>{if(sel)record(`${sel.id}:${key}`);fn()};

  const addConnector=(kind:"ramp"|"stairs",a:Point,b:Point)=>{
    const startHeight=elevationAt(terrain,a),endHeight=elevationAt(terrain,b),id=uid();
    record();
    if(kind==="ramp")setTerrain(t=>({...t,ramps:[...t.ramps,withSlope({id,name:`Ramp ${t.ramps.length+1}`,kind:"straight",points:[a,b],width:48,startHeight,endHeight})]}));
    else setTerrain(t=>({...t,stairs:[...t.stairs,{id,name:`Staircase ${t.stairs.length+1}`,kind:"straight",points:[a,b],width:48,steps:defaultSteps(startHeight,endHeight),startHeight,endHeight}]}));
    setSel({kind:kind==="ramp"?"ramp":"stairs",id});setTool("select");setConnStart(null);
  };

  const beginMove=(e:ReactPointerEvent,kind:"zone"|"ramp"|"stairs",id:string)=>{
    if(tool!=="select"||e.button!==0)return;
    e.stopPropagation();
    const orig=kind==="zone"?terrain.zones.find(z=>z.id===id):kind==="ramp"?terrain.ramps.find(r=>r.id===id):terrain.stairs.find(s=>s.id===id);
    if(!orig)return;
    setSel({kind,id});
    e.preventDefault();svgRef.current?.setPointerCapture(e.pointerId);
    drag.current={kind:"move",start:point(e),orig,moved:false};
  };
  const beginHandle=(e:ReactPointerEvent,d:Drag)=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();svgRef.current?.setPointerCapture(e.pointerId);drag.current=d};

  const onDown=(e:ReactPointerEvent<SVGSVGElement>)=>{
    if(e.button===2){
      e.preventDefault();pan.current={x:e.clientX,y:e.clientY};setPanning(true);e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if(e.button===0&&tool==="select"){setSel(null);return}
    if(e.button===0&&tool==="brush"){
      e.preventDefault();record();e.currentTarget.setPointerCapture(e.pointerId);brushing.current="";paintAt(point(e),e.shiftKey);return;
    }
    if(e.button!==0)return;
    const p=snapPoint(point(e),e.altKey);
    if(tool==="zone"){
      if(points.length>=3&&Math.hypot(p.x-points[0].x,p.y-points[0].y)<=SNAP)finishZone();
      else setPoints(a=>[...a,p]);
    }else if(tool==="ramp"||tool==="stairs"){
      if(!connStart)setConnStart(p);
      else if(Math.hypot(p.x-connStart.x,p.y-connStart.y)>=SNAP)addConnector(tool,connStart,p);
    }
  };

  const onMove=(e:ReactPointerEvent<SVGSVGElement>)=>{
    if(pan.current){
      const previous=canvasPoint(e.currentTarget,pan.current.x,pan.current.y),current=point(e);
      pan.current={x:e.clientX,y:e.clientY};
      setView(v=>({...v,x:v.x-(current.x-previous.x),y:v.y-(current.y-previous.y)}));
      return;
    }
    const raw=point(e);
    setCursor(raw);
    if(brushing.current!==null&&tool==="brush"){paintAt(raw,e.shiftKey);return}
    const d=drag.current;
    if(!d)return;
    if(!d.moved){record();d.moved=true}
    const free=e.altKey;
    if(d.kind==="move"){
      const first=d.orig as ElevationZone|Ramp|Staircase;
      const anchor="polygon" in first?first.polygon[0]:first.points[0];
      const target=snapPoint({x:anchor.x+raw.x-d.start.x,y:anchor.y+raw.y-d.start.y},free);
      const dx=target.x-anchor.x,dy=target.y-anchor.y,shift=(p:Point)=>({x:p.x+dx,y:p.y+dy});
      if("polygon" in first)patchZone(first.id,{polygon:first.polygon.map(shift)});
      else patchConnector(first.id,c=>({...c,points:[shift(first.points[0]),shift(first.points[1])]}));
    }else if(d.kind==="vertex"){
      const p=snapPoint(raw,free);
      patchZone(d.orig.id,{polygon:d.orig.polygon.map((v,i)=>i===d.index?p:v)});
    }else if(d.kind==="endpoint"){
      const p=snapPoint(raw,free);
      patchConnector(d.id,c=>({...c,points:d.index===0?[p,c.points[1]]:[c.points[0],p]}));
    }else{
      const c=terrainRef.current.ramps.find(r=>r.id===d.id)||terrainRef.current.stairs.find(s=>s.id===d.id);
      if(!c)return;
      const [a,b]=c.points,L=connectorLength(c.points)||1,ux=(b.x-a.x)/L,uy=(b.y-a.y)/L,m=mid(a,b);
      const perp=Math.abs((raw.x-m.x)*-uy+(raw.y-m.y)*ux);
      const width=Math.max(8,free?perp*2:Math.round(perp*2/8)*8);
      patchConnector(d.id,x=>({...x,width}));
    }
  };

  const onUp=()=>{drag.current=null;pan.current=null;brushing.current=null;setPanning(false)};

  /* ---------- handles for the selection ---------- */
  const connectorHandles=(c:Ramp|Staircase)=>{
    const [a,b]=c.points,L=connectorLength(c.points)||1,ux=(b.x-a.x)/L,uy=(b.y-a.y)/L,m=mid(a,b),wh={x:m.x-uy*c.width/2,y:m.y+ux*c.width/2};
    return <g>
      {([a,b] as const).map((p,i)=><rect key={i} x={p.x-7} y={p.y-7} width="14" height="14" fill="#fff" stroke={SELECT_COLOR} strokeWidth="2" style={{cursor:"crosshair"}} onPointerDown={e=>beginHandle(e,{kind:"endpoint",index:i as 0|1,id:c.id,moved:false})}/>)}
      <circle cx={wh.x} cy={wh.y} r="7" fill="#fff" stroke={SELECT_COLOR} strokeWidth="2" style={{cursor:"ew-resize"}} onPointerDown={e=>beginHandle(e,{kind:"width",id:c.id,moved:false})}><title>Drag to change width</title></circle>
    </g>;
  };
  const zoneHandles=(z:ElevationZone)=><g>
    {z.polygon.map((p,i)=>{const q=z.polygon[(i+1)%z.polygon.length],m=mid(p,q);return <g key={i}>
      <circle cx={m.x} cy={m.y} r="5" fill="#dff1dc" stroke={SELECT_COLOR} strokeWidth="1.5" style={{cursor:"copy"}} onPointerDown={e=>{if(e.button!==0)return;e.stopPropagation();record();patchZone(z.id,{polygon:[...z.polygon.slice(0,i+1),snapPoint(m,false),...z.polygon.slice(i+1)]})}}><title>Click to add a vertex</title></circle>
    </g>})}
    {z.polygon.map((p,i)=><circle key={`v${i}`} cx={p.x} cy={p.y} r="7" fill="#fff" stroke={SELECT_COLOR} strokeWidth="2" style={{cursor:"move"}}
      onPointerDown={e=>beginHandle(e,{kind:"vertex",index:i,orig:z,moved:false})}
      onDoubleClick={()=>{if(z.polygon.length>3){record();patchZone(z.id,{polygon:z.polygon.filter((_,k)=>k!==i)})}}}><title>Drag to move · double-click to remove</title></circle>)}
  </g>;

  const num=(v:string,fallback=0)=>{const n=parseFloat(v);return Number.isFinite(n)?n:fallback};
  const background={x:view.x-view.w*100,y:view.y-view.h*100,width:view.w*201,height:view.h*201};
  const cursorStyle=panning?"grabbing":tool==="select"?"grab":"crosshair";
  const previewEnd=cursor&&snapPoint(cursor,false);

  return <main className="workspace">
    <aside className="sidebar left">
      <div className="side-heading"><div><b>Terrain & Elevation</b><small>Shape the height of your park</small></div></div>
      <div className="section-label">TOOLS</div>
      <div className="tool-grid">
        {([["select","↖","Select / edit"],["zone","⬠","Draw Elevation Area"],["ramp","◿","Ramp"],["stairs","☰","Staircase"],["brush","✎","Elevation brush"]] as const).map(([t,icon,label])=>
          <button key={t} className={`tool ${tool===t?"chosen":""}`} onClick={()=>chooseTool(t)}><span>{icon}</span>{label}</button>)}
      </div>
      <div className="hint">{tool==="select"?"Left-click an area, ramp or staircase to select it, and left-drag to move it. Right-drag to pan.":tool==="zone"?"Click to add corners. Click the first point, press Enter, or use Finish area to close the shape. Esc cancels.":tool==="ramp"||tool==="stairs"?`Click the start point, then the end point. Start and end elevations are read from the terrain.`:"Left-drag to sculpt. Hold Shift to lower. Use Erase to remove painted elevation."}</div>
      {tool==="zone"&&<button className="primary full" disabled={points.length<3} onClick={()=>finishZone()}>Finish area ({points.length} points)</button>}
      {(tool==="zone"||tool==="brush")&&<div className="field"><label>{tool==="zone"?"Height for new areas (m)":"Brush height (m)"}</label><input type="number" step="0.5" value={newHeight} onChange={e=>setNewHeight(num(e.target.value))}/></div>}
      {tool==="brush"&&<>
        <div className="field"><label>Brush size ({brushSize*2+1} cells)</label><BellSlider min={0} max={6} value={brushSize} onChange={e=>setBrushSize(+e.target.value)}/></div>
        <label className="toggle"><input type="checkbox" checked={erase} onChange={e=>setErase(e.target.checked)}/> Erase painted elevation</label>
      </>}
      <div className="section-label spaced">VISUALIZATION</div>
      <label className="toggle"><input type="checkbox" checked={showElevation} onChange={e=>setShowElevation(e.target.checked)}/> Show elevation shading</label>
      <div className="elevation-legend">
        {([[0,"0 m · ground"],[1,"0–2 m"],[3,"2–5 m"],[7,"5–10 m"],[12,"Above 10 m"]] as const).map(([h,label])=><div key={label}><i style={{background:zoneShade(h),border:h===0?"1px solid #c9d3c6":undefined}}/>{label}</div>)}
      </div>
      <div className="section-label spaced">TERRAIN <span>{terrain.zones.length+terrain.ramps.length+terrain.stairs.length}</span></div>
      <div className="library">
        {terrain.zones.map(z=><button key={z.id} className={`terrain-row ${sel?.id===z.id?"chosen":""}`} onClick={()=>{chooseTool("select");setSel({kind:"zone",id:z.id})}}><i style={{background:z.color}}/>{z.name}<small>{formatHeight(z.height)}</small></button>)}
        {terrain.ramps.map(r=><button key={r.id} className={`terrain-row ${sel?.id===r.id?"chosen":""}`} onClick={()=>{chooseTool("select");setSel({kind:"ramp",id:r.id})}}><i style={{background:"#f6d58e"}}/>{r.name}<small>{Math.abs(r.slope).toFixed(1)}%</small></button>)}
        {terrain.stairs.map(s=><button key={s.id} className={`terrain-row ${sel?.id===s.id?"chosen":""}`} onClick={()=>{chooseTool("select");setSel({kind:"stairs",id:s.id})}}><i style={{background:"#e8e4d8"}}/>{s.name}<small>{s.steps} steps</small></button>)}
        {terrain.zones.length+terrain.ramps.length+terrain.stairs.length===0&&<div className="empty-library">Everything is at ground level (0 m). Draw an elevation area to raise part of the park.</div>}
      </div>
    </aside>
    <section className="canvas-area">
      <div className="canvas-top"><div><b>Terrain & Elevation</b><small>Top-down view · heights in meters</small></div><div className="canvas-meta"><span>{issues.length?`${issues.length} connection ${issues.length===1?"issue":"issues"}`:"All transitions connected"}</span>{zoomControls}</div></div>
      <div className="canvas-wrap"><svg ref={svgRef} viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} className="park-canvas fill-canvas" style={{cursor:cursorStyle}} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={()=>{if(!pan.current&&!drag.current)setCursor(null)}} onContextMenu={e=>e.preventDefault()}>
        <rect {...background} fill={GROUND_COLOR}/>
        {showGrid&&<><defs><pattern id="tgrid" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M 32 0 L 0 0 0 32" fill="none" stroke="#d7dfd5" strokeWidth="1"/></pattern></defs><rect {...background} fill="url(#tgrid)"/></>}
        {terrain.zones.map(z=><g key={z.id} onPointerDown={e=>beginMove(e,"zone",z.id)} style={{cursor:tool==="select"?"move":undefined}}><ZoneShape z={z} showFill={showElevation} flagged={flagged.has(z.id)} selected={sel?.id===z.id}/></g>)}
        {showElevation&&<PaintCells terrain={terrain}/>}
        <g opacity=".75" pointerEvents="none">{renderItems()}</g>
        {terrain.stairs.map(s=><g key={s.id} onPointerDown={e=>beginMove(e,"stairs",s.id)} style={{cursor:tool==="select"?"move":undefined}}><StairShape s={s} selected={sel?.id===s.id} flagged={flagged.has(s.id)}/></g>)}
        {terrain.ramps.map(r=><g key={r.id} onPointerDown={e=>beginMove(e,"ramp",r.id)} style={{cursor:tool==="select"?"move":undefined}}><RampShape r={r} selected={sel?.id===r.id} flagged={flagged.has(r.id)}/></g>)}
        <IssueMarkers issues={issues}/>
        {tool==="select"&&zone&&zoneHandles(zone)}
        {tool==="select"&&connector&&connectorHandles(connector)}
        {points.length>0&&<g pointerEvents="none">
          <polyline points={pts([...points,...(previewEnd?[previewEnd]:[])])} fill="none" stroke={SELECT_COLOR} strokeWidth="3" strokeDasharray="6 4"/>
          {points.map((p,i)=><circle key={i} cx={p.x} cy={p.y} r={i===0&&points.length>=3?9:5} fill={i===0?"#fff":SELECT_COLOR} stroke={SELECT_COLOR} strokeWidth="2"/>)}
        </g>}
        {connStart&&previewEnd&&<g pointerEvents="none"><line x1={connStart.x} y1={connStart.y} x2={previewEnd.x} y2={previewEnd.y} stroke={SELECT_COLOR} strokeWidth="3" strokeDasharray="6 4"/><circle cx={connStart.x} cy={connStart.y} r="6" fill={SELECT_COLOR}/><text x={previewEnd.x+10} y={previewEnd.y-10} fontSize="12" fill="#1f3d2a" stroke="#fff" strokeWidth="3" paintOrder="stroke">{(connectorMeters([connStart,previewEnd])).toFixed(1)} m</text></g>}
        {tool==="brush"&&cursor&&<circle cx={cursor.x} cy={cursor.y} r={(brushSize+.5)*CELL} fill={erase?"rgba(214,69,69,.15)":"rgba(47,122,69,.18)"} stroke={erase?"#d64545":SELECT_COLOR} strokeWidth="1.5" pointerEvents="none"/>}
      </svg></div>
      <div className="canvas-footer"><span>Scroll to zoom · Hold Alt to disable grid snapping · {Math.round(W/view.w*100)}% zoom</span><span>Ramps and stairs are the only way to change level — areas never connect on their own</span></div>
    </section>
    <aside className="sidebar right">
      <div className="side-heading"><div><b>{zone?"Elevation area":ramp?"Ramp":stair?"Staircase":"Terrain inspector"}</b><small>{sel?"Selected terrain element":"Elevation at a glance"}</small></div></div>
      {zone&&<>
        <div className="inspector-preview" style={{background:zone.color}}><span>⬠</span></div>
        <div className="field"><label>Name</label><input value={zone.name} onChange={e=>edit("name",()=>patchZone(zone.id,{name:e.target.value}))}/></div>
        <div className="field"><label>Height (m)</label><input type="number" step="0.5" value={zone.height} onChange={e=>{const h=num(e.target.value);edit("height",()=>patchZone(zone.id,{height:h,color:zoneShade(h)}))}}/></div>
        <div className="field"><label>Color</label><div className="two-fields"><input type="color" value={/^#[0-9a-f]{6}$/i.test(zone.color)?zone.color:"#9fd09b"} onChange={e=>edit("color",()=>patchZone(zone.id,{color:e.target.value}))}/><button className="ghost" onClick={()=>edit("color",()=>patchZone(zone.id,{color:zoneShade(zone.height)}))}>Auto</button></div></div>
        <div className="hint">{zone.polygon.length} corners. Left-drag corners to reshape, click the small dots to add corners, double-click a corner to remove it.</div>
        <button className="danger full" onClick={removeSelected}>Delete area</button>
      </>}
      {connector&&<>
        <div className="inspector-preview" style={{background:ramp?"#f6d58e":"#e8e4d8"}}><span>{ramp?"◿":"☰"}</span></div>
        <div className="field"><label>Name</label><input value={connector.name} onChange={e=>edit("name",()=>patchConnector(connector.id,c=>({...c,name:e.target.value})))}/></div>
        <div className="field"><label>Width (m)</label><input type="number" min="1" step="0.5" value={+(connector.width*UNIT_METERS).toFixed(2)} onChange={e=>edit("width",()=>patchConnector(connector.id,c=>({...c,width:Math.max(4,num(e.target.value,1)/UNIT_METERS)})))}/></div>
        <div className="field"><label>Length (m, automatic)</label><input readOnly value={connectorMeters(connector.points).toFixed(1)}/></div>
        <div className="field"><label>Start / end elevation (m)</label><div className="two-fields">
          <input type="number" step="0.5" value={connector.startHeight} onChange={e=>{const v=num(e.target.value);edit("start",()=>patchConnector(connector.id,c=>({...c,startHeight:v})))}}/>
          <input type="number" step="0.5" value={connector.endHeight} onChange={e=>{const v=num(e.target.value);edit("end",()=>patchConnector(connector.id,c=>({...c,endHeight:v})))}}/>
        </div></div>
        {ramp&&<div className="field"><label>Slope (%, automatic)</label><input readOnly value={rampSlope(ramp.points,ramp.startHeight,ramp.endHeight).toFixed(1)}/></div>}
        {stair&&<div className="field"><label>Number of steps</label><input type="number" min="1" value={stair.steps} onChange={e=>edit("steps",()=>patchConnector(stair.id,c=>({...c,steps:Math.max(1,Math.round(num(e.target.value,1)))})))}/></div>}
        <div className="field"><label>Orientation (°)</label><input type="number" value={Math.round(orientationOf(connector.points))} onChange={e=>edit("orientation",()=>patchConnector(connector.id,c=>({...c,points:withOrientation(c.points,num(e.target.value))})))}/></div>
        <button className="ghost full" onClick={()=>{record();patchConnector(connector.id,c=>({...c,startHeight:elevationAt(terrain,c.points[0]),endHeight:elevationAt(terrain,c.points[1])}))}}>Match terrain elevations</button>
        <button className="ghost full" onClick={()=>{record();patchConnector(connector.id,c=>({...c,points:[c.points[1],c.points[0]],startHeight:c.endHeight,endHeight:c.startHeight}))}}>Reverse direction</button>
        <button className="danger full" onClick={removeSelected}>Delete {ramp?"ramp":"staircase"}</button>
      </>}
      {!sel&&<>
        <div className="inspector-empty"><div>⛰</div><b>Nothing selected</b><p>Select an elevation area, ramp or staircase to edit it.</p>
          <div className="stats"><div><b>{terrain.zones.length}</b><small>Areas</small></div><div><b>{terrain.ramps.length}</b><small>Ramps</small></div><div><b>{terrain.stairs.length}</b><small>Stairs</small></div></div>
          {terrain.paint.length>0&&<button className="ghost full" onClick={()=>{record();setTerrain(t=>({...t,paint:[]}))}}>Clear painted elevation ({terrain.paint.length} cells)</button>}
        </div>
        <div className="section-label spaced">CONNECTION CHECK</div>
        {issues.length===0?<div className="hint">Every elevation change is connected by a ramp or staircase.</div>:<ul className="issue-list">{issues.map(i=><li key={i.id}><button onClick={()=>{const z=terrain.zones.find(x=>x.id===i.targetId);const r=terrain.ramps.find(x=>x.id===i.targetId);setSel(z?{kind:"zone",id:z.id}:r?{kind:"ramp",id:r.id}:{kind:"stairs",id:i.targetId});setTool("select")}}>⚠ {i.message}</button></li>)}</ul>}
      </>}
      {sel&&issues.filter(i=>i.targetId===sel.id).map(i=><div key={i.id} className="hint issue-hint">⚠ {i.message}</div>)}
    </aside>
  </main>;
}
