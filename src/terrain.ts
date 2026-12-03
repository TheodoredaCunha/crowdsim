import type { ElevationCell, ElevationZone, Point, Ramp, Staircase, Terrain } from "./types";

// Heights are in meters, map coordinates are in map units. 1 unit = 0.1 m, so the 32-unit grid is 3.2 m.
export const UNIT_METERS=0.1;
export const CELL=16;
export const CONNECT_TOLERANCE=12;
export const GROUND_COLOR="#e9eee7";
export const GROUND="ground";
const EPS=0.01;

export const emptyTerrain=():Terrain=>({zones:[],ramps:[],stairs:[],paint:[]});
export const formatHeight=(h:number)=>h===0?"0m":`${h>0?"+":""}${+h.toFixed(2)}m`;

// 0 m is normal ground; higher terrain gets progressively darker greens.
export function zoneShade(h:number){
  if(h===0)return GROUND_COLOR;
  if(h<0)return "#e4e0cd";
  if(h<=2)return "#cfe8c8";
  if(h<=5)return "#9fd09b";
  if(h<=10)return "#5fa86a";
  return "#2f7a45";
}

/* ---------- geometry ---------- */
export const dist=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y);
export const connectorLength=(points:[Point,Point])=>dist(points[0],points[1]);
export const connectorMeters=(points:[Point,Point])=>connectorLength(points)*UNIT_METERS;
export const orientationOf=(points:[Point,Point])=>{const d=Math.atan2(points[1].y-points[0].y,points[1].x-points[0].x)*180/Math.PI;return ((Math.round(d*10)/10)+360)%360};
export const rampSlope=(points:[Point,Point],startHeight:number,endHeight:number)=>{const run=connectorMeters(points);return run>0?(endHeight-startHeight)/run*100:0};
export const withSlope=(r:Omit<Ramp,"slope">&{slope?:number}):Ramp=>({...r,slope:rampSlope(r.points,r.startHeight,r.endHeight)});
export const defaultSteps=(startHeight:number,endHeight:number)=>Math.max(1,Math.round(Math.abs(endHeight-startHeight)/0.17));

// Keeps the start point and length, rotating the end point to the given orientation (degrees).
export function withOrientation(points:[Point,Point],degrees:number):[Point,Point]{
  const len=connectorLength(points),a=degrees*Math.PI/180;
  return [points[0],{x:points[0].x+Math.cos(a)*len,y:points[0].y+Math.sin(a)*len}];
}

export function pointInPolygon(p:Point,poly:Point[]){
  let inside=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const a=poly[i],b=poly[j];
    if((a.y>p.y)!==(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)inside=!inside;
  }
  return inside;
}
export function distToSegment(p:Point,a:Point,b:Point){
  const dx=b.x-a.x,dy=b.y-a.y,l2=dx*dx+dy*dy;
  const t=l2===0?0:Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/l2));
  return Math.hypot(p.x-(a.x+t*dx),p.y-(a.y+t*dy));
}
const distToEdges=(p:Point,poly:Point[])=>Math.min(...poly.map((a,i)=>distToSegment(p,a,poly[(i+1)%poly.length])));
export const nearZone=(p:Point,poly:Point[],tol=CONNECT_TOLERANCE)=>pointInPolygon(p,poly)||distToEdges(p,poly)<=tol;
export const centroid=(poly:Point[])=>({x:poly.reduce((s,p)=>s+p.x,0)/poly.length,y:poly.reduce((s,p)=>s+p.y,0)/poly.length});
const samples=(poly:Point[])=>poly.flatMap((a,i)=>{
  const b=poly[(i+1)%poly.length],n=Math.max(1,Math.ceil(dist(a,b)/10));
  return Array.from({length:n},(_,k)=>({x:a.x+(b.x-a.x)*k/n,y:a.y+(b.y-a.y)*k/n}));
});
const zonesTouch=(a:Point[],b:Point[])=>samples(a).some(p=>nearZone(p,b))||samples(b).some(p=>nearZone(p,a));

/* ---------- elevation lookup ---------- */
const paintCache=new WeakMap<ElevationCell[],Map<string,number>>();
const cellKey=(cx:number,cy:number)=>`${cx},${cy}`;
function paintIndex(paint:ElevationCell[]){
  let index=paintCache.get(paint);
  if(!index){index=new Map(paint.map(c=>[cellKey(c.cx,c.cy),c.height]));paintCache.set(paint,index)}
  return index;
}

// Elevation at any map position: brush paint wins, then the topmost elevation zone, else ground (0 m).
export function elevationAt(t:Terrain,p:Point):number{
  const painted=paintIndex(t.paint).get(cellKey(Math.floor(p.x/CELL),Math.floor(p.y/CELL)));
  if(painted!==undefined)return painted;
  for(let i=t.zones.length-1;i>=0;i--)if(pointInPolygon(p,t.zones[i].polygon))return t.zones[i].height;
  return 0;
}

/* ---------- connectivity (for a future simulation) ---------- */
export type Connector={id:string;kind:"ramp"|"stairs";name:string;width:number;from:{point:Point;height:number};to:{point:Point;height:number};verticalDistance:number;slope:number};

export function connectors(t:Terrain):Connector[]{
  const make=(kind:Connector["kind"],c:Ramp|Staircase):Connector=>({
    id:c.id,kind,name:c.name,width:c.width,
    from:{point:c.points[0],height:c.startHeight},to:{point:c.points[1],height:c.endHeight},
    verticalDistance:Math.abs(c.endHeight-c.startHeight),
    slope:rampSlope(c.points,c.startHeight,c.endHeight),
  });
  return [...t.ramps.map(r=>make("ramp",r)),...t.stairs.map(s=>make("stairs",s))];
}

// Region a point belongs to: an elevated zone, or the ground. Flat (0 m) zones count as ground.
export function regionAt(t:Terrain,p:Point):string{
  for(let i=t.zones.length-1;i>=0;i--){const z=t.zones[i];if(z.height!==0&&pointInPolygon(p,z.polygon))return z.id}
  for(let i=t.zones.length-1;i>=0;i--){const z=t.zones[i];if(z.height!==0&&nearZone(p,z.polygon))return z.id}
  return GROUND;
}

export type Graph={regions:{id:string;height:number}[];edges:{id:string;kind:"ramp"|"stairs"|"level";from:string;to:string;verticalDistance:number}[]};

// Regions are connected by explicit ramps/stairs; adjacent zones at the same height are walkable into each other.
export function connectivity(t:Terrain):Graph{
  const regions=[{id:GROUND,height:0},...t.zones.filter(z=>z.height!==0).map(z=>({id:z.id,height:z.height}))];
  const edges:Graph["edges"]=connectors(t).map(c=>({id:c.id,kind:c.kind,from:regionAt(t,c.from.point),to:regionAt(t,c.to.point),verticalDistance:c.verticalDistance}));
  const elevated=t.zones.filter(z=>z.height!==0);
  for(let i=0;i<elevated.length;i++)for(let j=i+1;j<elevated.length;j++){
    if(elevated[i].height===elevated[j].height&&zonesTouch(elevated[i].polygon,elevated[j].polygon))edges.push({id:`${elevated[i].id}~${elevated[j].id}`,kind:"level",from:elevated[i].id,to:elevated[j].id,verticalDistance:0});
  }
  return {regions,edges};
}
export function reachableRegions(g:Graph,start=GROUND){
  const seen=new Set([start]);let grew=true;
  while(grew){grew=false;for(const e of g.edges){
    if(seen.has(e.from)&&!seen.has(e.to)){seen.add(e.to);grew=true}
    else if(seen.has(e.to)&&!seen.has(e.from)){seen.add(e.from);grew=true}
  }}
  return seen;
}

/* ---------- validation ---------- */
export type Issue={id:string;targetId:string;message:string;point:Point};

export function validateTerrain(t:Terrain):Issue[]{
  const issues:Issue[]=[];
  for(const c of connectors(t)){
    (["from","to"] as const).forEach(side=>{
      const end=c[side],actual=elevationAt(t,end.point);
      if(Math.abs(actual-end.height)>EPS)issues.push({id:`${c.id}:${side}`,targetId:c.id,point:end.point,message:`${c.name}: ${side==="from"?"start":"end"} is set to ${formatHeight(end.height)} but the terrain there is ${formatHeight(actual)}.`});
    });
    if(c.verticalDistance<EPS)issues.push({id:`${c.id}:flat`,targetId:c.id,point:c.from.point,message:`${c.name} does not change elevation.`});
  }
  const graph=connectivity(t),reachable=reachableRegions(graph),elevated=t.zones.filter(z=>z.height!==0);
  for(const z of elevated){
    if(!reachable.has(z.id))issues.push({id:`${z.id}:unreachable`,targetId:z.id,point:centroid(z.polygon),message:`${z.name} (${formatHeight(z.height)}) is not connected to ground level by a ramp or stairs.`});
  }
  const linked=(a:string,b:string)=>graph.edges.some(e=>(e.from===a&&e.to===b)||(e.from===b&&e.to===a));
  for(const z of elevated){
    for(const other of elevated){
      if(other.id<=z.id||other.height===z.height||!zonesTouch(z.polygon,other.polygon)||linked(z.id,other.id))continue;
      issues.push({id:`${z.id}|${other.id}`,targetId:z.id,point:centroid(z.polygon),message:`${z.name} (${formatHeight(z.height)}) borders ${other.name} (${formatHeight(other.height)}) with no ramp or stairs between them.`});
    }
  }
  return issues;
}

/* ---------- loading ---------- */
const num=(v:unknown,fallback=0)=>typeof v==="number"&&Number.isFinite(v)?v:fallback;
const pt=(p:unknown):Point=>({x:num((p as Point|undefined)?.x),y:num((p as Point|undefined)?.y)});
const pair=(v:unknown):[Point,Point]|null=>Array.isArray(v)&&v.length>=2?[pt(v[0]),pt(v[1])]:null;

// Older layouts have no terrain: everything stays at 0 m. Malformed entries are dropped.
export function normalizeTerrain(raw:unknown):Terrain{
  const r=(raw&&typeof raw==="object"?raw:{}) as Partial<Record<keyof Terrain,unknown[]>>;
  const list=<T,>(v:unknown[]|undefined,map:(x:Record<string,unknown>)=>T|null)=>(Array.isArray(v)?v:[]).map(x=>x&&typeof x==="object"?map(x as Record<string,unknown>):null).filter((x):x is T=>x!==null);
  return {
    zones:list<ElevationZone>(r.zones,z=>Array.isArray(z.polygon)&&z.polygon.length>=3?{id:String(z.id),name:String(z.name??"Elevation area"),height:num(z.height),polygon:z.polygon.map(pt),color:String(z.color??zoneShade(num(z.height)))}:null),
    ramps:list<Ramp>(r.ramps,x=>{const points=pair(x.points);return points?withSlope({id:String(x.id),name:String(x.name??"Ramp"),kind:"straight",points,width:Math.max(4,num(x.width,48)),startHeight:num(x.startHeight),endHeight:num(x.endHeight)}):null}),
    stairs:list<Staircase>(r.stairs,x=>{const points=pair(x.points);return points?{id:String(x.id),name:String(x.name??"Staircase"),kind:"straight",points,width:Math.max(4,num(x.width,48)),steps:Math.max(1,Math.round(num(x.steps,defaultSteps(num(x.startHeight),num(x.endHeight))))),startHeight:num(x.startHeight),endHeight:num(x.endHeight)}:null}),
    paint:list<ElevationCell>(r.paint,c=>({cx:Math.round(num(c.cx)),cy:Math.round(num(c.cy)),height:num(c.height)})),
  };
}
