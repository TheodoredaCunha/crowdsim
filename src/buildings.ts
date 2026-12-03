import type { LibraryBuilding, Point, Shape } from "./types";

export function shapeBounds(shapes:Shape[]){
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  const include=(x:number,y:number)=>{minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y)};
  for(const s of shapes){
    if(s.kind==="polygon")(s.points||[]).forEach(p=>include(p.x,p.y));
    else{include(s.x,s.y);include(s.x+s.w,s.y+s.h)}
  }
  return minX===Infinity?{minX:0,minY:0,maxX:0,maxY:0}:{minX,minY,maxX,maxY};
}

// Fallback door for buildings saved before entrances existed: bottom centre of the footprint.
export function defaultEntrances(shapes:Shape[]):Point[]{
  const b=shapeBounds(shapes);
  return [{x:(b.minX+b.maxX)/2,y:b.maxY}];
}

// Moves a drawn footprint (and its entrances) to the origin and sizes the building to fit.
export function normalizeBuilding(b:LibraryBuilding):LibraryBuilding{
  const {minX,minY,maxX,maxY}=shapeBounds(b.shapes);
  const shift=(p:Point)=>({x:p.x-minX,y:p.y-minY});
  return {
    ...b,
    width:Math.max(1,Math.ceil(maxX-minX)),
    height:Math.max(1,Math.ceil(maxY-minY)),
    shapes:b.shapes.map(s=>s.kind==="polygon"?{...s,points:(s.points||[]).map(shift)}:{...s,x:s.x-minX,y:s.y-minY}),
    entrances:b.entrances.map(shift),
  };
}

const rect=(x:number,y:number,w:number,h:number,fill:string):Shape=>({kind:"rect",x,y,w,h,fill});
const circle=(x:number,y:number,w:number,h:number,fill:string):Shape=>({kind:"circle",x,y,w,h,fill});
const polygon=(points:Point[],fill:string):Shape=>({kind:"polygon",x:0,y:0,w:0,h:0,points,fill});

const preset=(id:string,name:string,category:string,color:string,shapes:Shape[],entrances:Point[]):LibraryBuilding=>
  normalizeBuilding({id:`preset-${id}`,name,category,color,width:0,height:0,shapes,entrances});

// Entrances sit on the outer edge of each footprint.
export const presetBuildings:LibraryBuilding[]=[
  preset("ride","Ride","Ride","#cdb4db",[
    polygon([{x:50,y:0},{x:150,y:0},{x:200,y:87},{x:150,y:174},{x:50,y:174},{x:0,y:87}],"#cdb4db"),
    circle(55,42,90,90,"#e5d4ee"),circle(88,75,24,24,"#8e6fa6"),
  ],[{x:100,y:174}]),
  preset("restaurant","Restaurant","Restaurant","#f4a261",[
    rect(0,30,140,90,"#f4a261"),circle(95,0,105,105,"#f7b77f"),circle(135,40,25,25,"#c9763a"),
  ],[{x:70,y:120}]),
  preset("gift-shop","Gift Shop","Shop","#90be6d",[
    polygon([{x:0,y:30},{x:60,y:0},{x:120,y:30},{x:120,y:90},{x:0,y:90}],"#90be6d"),rect(5,90,110,12,"#5f9a45"),circle(50,40,20,20,"#d8f3c4"),
  ],[{x:60,y:102}]),
  preset("toilet","Toilet","Toilet","#adb5bd",[
    rect(0,0,100,40,"#adb5bd"),rect(35,40,30,40,"#adb5bd"),circle(38,8,24,24,"#6c757d"),
  ],[{x:50,y:80}]),
];
