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
