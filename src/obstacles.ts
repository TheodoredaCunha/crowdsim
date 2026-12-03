import { normalizeBuilding } from "./buildings";
import type { LibraryObstacle, Point, Shape } from "./types";

// Obstacles reuse the building footprint geometry but have no category or entrances.
export function normalizeObstacle(o:LibraryObstacle):LibraryObstacle{
  const {category:_c,entrances:_e,...rest}=normalizeBuilding({...o,category:"",entrances:[]});
  return rest;
}

// Converts the single-shape obstacles from earlier versions into a footprint.
export function legacyObstacleShapes(shape:string|undefined,w:number,h:number,fill:string):Shape[]{
  const poly=(points:Point[]):Shape[]=>[{kind:"polygon",x:0,y:0,w:0,h:0,points,fill}];
  switch(shape){
    case "circle":return [{kind:"circle",x:0,y:0,w,h,fill}];
    case "triangle":return poly([{x:w/2,y:0},{x:w,y:h},{x:0,y:h}]);
    case "diamond":return poly([{x:w/2,y:0},{x:w,y:h/2},{x:w/2,y:h},{x:0,y:h/2}]);
    case "hexagon":return poly([{x:w*.25,y:0},{x:w*.75,y:0},{x:w,y:h/2},{x:w*.75,y:h},{x:w*.25,y:h},{x:0,y:h/2}]);
    default:return [{kind:"rect",x:0,y:0,w,h,fill}];
  }
}

const rect=(x:number,y:number,w:number,h:number,fill:string):Shape=>({kind:"rect",x,y,w,h,fill});
const circle=(x:number,y:number,w:number,h:number,fill:string):Shape=>({kind:"circle",x,y,w,h,fill});
const polygon=(points:Point[],fill:string):Shape=>({kind:"polygon",x:0,y:0,w:0,h:0,points,fill});

const preset=(id:string,name:string,color:string,shapes:Shape[]):LibraryObstacle=>
  normalizeObstacle({id:`preset-${id}`,name,color,width:0,height:0,shapes});

export const presetObstacles:LibraryObstacle[]=[
  preset("wall","Wall","#8a8f98",[rect(0,0,200,14,"#8a8f98")]),
  preset("corner-wall","Corner wall","#b5654a",[rect(0,0,120,14,"#b5654a"),rect(0,14,14,106,"#b5654a")]),
  preset("lake","Lake","#5aa9d6",[circle(0,20,220,120,"#5aa9d6"),circle(110,0,110,90,"#5aa9d6"),circle(40,60,90,70,"#7cc0e4")]),
  preset("fountain","Fountain","#6fb7d9",[circle(0,0,100,100,"#b8c0c8"),circle(10,10,80,80,"#6fb7d9"),circle(38,38,24,24,"#b8c0c8")]),
  preset("statue","Statue","#9a8f86",[rect(0,40,50,20,"#9a8f86"),polygon([{x:25,y:0},{x:40,y:40},{x:10,y:40}],"#c4b9ae")]),
];
