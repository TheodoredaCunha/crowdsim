import polygonClipping from "polygon-clipping";
import type { Polygon, Pair } from "polygon-clipping";
import { shapeBounds } from "./buildings";
import { UNIT_METERS } from "./terrain";
import type { MapItem, Point, Shape } from "./types";

const ellipse = (x:number,y:number,w:number,h:number):Point[] =>
  Array.from({length:128},(_,n)=>({x:x+w/2+Math.cos(n*Math.PI/64)*w/2,y:y+h/2+Math.sin(n*Math.PI/64)*h/2}));

function shapePoints(s:Shape):Point[] {
  if(s.kind==="polygon") return s.points ?? [];
  if(s.kind==="circle") return ellipse(s.x,s.y,s.w,s.h);
  return [{x:s.x,y:s.y},{x:s.x+s.w,y:s.y},{x:s.x+s.w,y:s.y+s.h},{x:s.x,y:s.y+s.h}];
}

export function measureSelection(items:MapItem[]) {
  const polygons:Polygon[]=[];
  for(const item of items){
    const b=shapeBounds(item.shapes??[]);
    const sx=b.maxX>0?item.w/b.maxX:1, sy=b.maxY>0?item.h/b.maxY:1;
    const shapes=item.type==="tree"
      ? [ellipse(item.x+item.w*.03,item.y+item.h/2-item.w*.47,item.w*.94,item.w*.94)]
      : item.shapes?.length
        ? item.shapes.map(s=>shapePoints(s).map(p=>({x:item.x+p.x*sx,y:item.y+p.y*sy})))
        : [shapePoints({kind:"rect",x:item.x,y:item.y,w:item.w,h:item.h})];
    const angle=(item.rotation??0)*Math.PI/180, cos=Math.cos(angle), sin=Math.sin(angle);
    const cx=item.x+item.w/2,cy=item.y+item.h/2;
    for(const points of shapes){
      if(points.length<3)continue;
      const ring:Pair[]=points.map(p=>[cx+(p.x-cx)*cos-(p.y-cy)*sin,cy+(p.x-cx)*sin+(p.y-cy)*cos]);
      ring.push(ring[0]);
      polygons.push([ring]);
    }
  }
  if(!polygons.length)return null;
  const merged=polygonClipping.union(polygons[0],...polygons.slice(1));
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity,area=0;
  for(const polygon of merged)for(const [index,ring] of polygon.entries()){
    let signed=0;
    for(let i=0;i<ring.length-1;i++){
      const [x,y]=ring[i], [nx,ny]=ring[i+1];
      minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);
      signed+=x*ny-nx*y;
    }
    area+=(index===0?1:-1)*Math.abs(signed)/2;
  }
  if(!Number.isFinite(minX))return null;
  return {x:minX,y:minY,w:maxX-minX,h:maxY-minY,area:area*UNIT_METERS**2};
}
