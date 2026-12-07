export type Point = { x:number; y:number };
import type { VisitDurationConfig } from "./visitDuration";
export type Shape = { kind:"rect"|"circle"|"polygon"; x:number; y:number; w:number; h:number; points?:Point[]; fill?:string };
export type LibraryBuilding = { id:string; name:string; category:string; color:string; shapes:Shape[]; width:number; height:number; entrances:Point[] };
export type MapItem = { id:string; type:"building"|"tree"|"entrance"|"obstacle"|"wall"; shape?:string; groupId?:string; rotation?:number; elevation?:number; wallType?:string; name:string; category?:string; showArea?:boolean; labels?:string[]; visit?:VisitDurationConfig; x:number; y:number; w:number; h:number; color:string; shapes?:Shape[]; entrances?:Point[] };
export type LibraryObstacle = { id:string; name:string; color:string; shapes:Shape[]; width:number; height:number };
export type ElevationZone = { id:string; name:string; height:number; polygon:Point[]; color:string };
// Only straight ramps exist today; `kind` leaves room for curved or switchback geometry later.
export type Ramp = { id:string; name:string; kind:"straight"; points:[Point,Point]; width:number; startHeight:number; endHeight:number; slope:number };
export type Staircase = { id:string; name:string; kind:"straight"; points:[Point,Point]; width:number; steps:number; startHeight:number; endHeight:number };
export type ElevationCell = { cx:number; cy:number; height:number };
export type Terrain = { zones:ElevationZone[]; ramps:Ramp[]; stairs:Staircase[]; paint:ElevationCell[] };
export type ParkState = { items:MapItem[]; buildings:LibraryBuilding[]; obstacles:LibraryObstacle[]; labels:string[]; terrain:Terrain };
