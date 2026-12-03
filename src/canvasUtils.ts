import type { Point } from "./types";

export const W=1200, H=760;
export const initialView={x:0,y:0,w:W,h:H};
export type View=typeof initialView;

export function canvasPoint(svg:SVGSVGElement, clientX:number, clientY:number):Point{
  const matrix=svg.getScreenCTM();
  if(!matrix)throw new Error("Cannot determine canvas coordinates");
  return new DOMPoint(clientX,clientY).matrixTransform(matrix.inverse());
}

export function zoomView(view:View, factor:number, anchor:Point):View{
  const w=Math.min(W*10,Math.max(W/8,view.w*factor));
  const scale=w/view.w;
  return {x:anchor.x+(view.x-anchor.x)*scale,y:anchor.y+(view.y-anchor.y)*scale,w,h:view.h*scale};
}
