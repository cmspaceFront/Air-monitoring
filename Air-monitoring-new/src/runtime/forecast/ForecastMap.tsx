/** @jsx jsx */
import { jsx } from 'jimu-core';
import React,{useEffect,useRef,useState} from 'react';
import {loadArcGISJSAPIModules} from 'jimu-arcgis';
import {loadAdminBoundaries} from '../utils/adminBoundaries';
import {Catalog,Grid,slice} from './data';
import {Palette,lut} from './palette';
import {makeResamplePlan,resampleColors} from './resample';
import {useForecastWind} from './ForecastWind';
export type Coord={lon:number;lat:number};
export type MapRuntime={view:any;layer:any;element:any;ImageElement:any;Geo:any;extent:any;Extent:any;Point:any;rows?:number[];height:number;map:any};
const R=6378137, mx=(x:number)=>R*x*Math.PI/180, my=(y:number)=>R*Math.log(Math.tan(Math.PI/4+y*Math.PI/360));
export function mercatorRows(g:Grid){const top=my(g.bounds[3]), bottom=my(g.bounds[1]), h=g.height*4;return Array.from({length:h},(_,i)=>{const lat=(2*Math.atan(Math.exp((top-(i+.5)*(top-bottom)/h)/R))-Math.PI/2)*180/Math.PI;return Math.max(0,Math.min(g.height-1,Math.floor((g.bounds[3]-lat)/g.dy)));});}
export function fitView(rt:MapRuntime,b:Grid['bounds']) {const ex=new rt.Extent({xmin:b[0],ymin:b[1],xmax:b[2],ymax:b[3],spatialReference:{wkid:4326}});return Promise.resolve(rt.view.goTo(ex.expand(1.12),{animate:false})).catch(()=>{});}
interface Props {catalog:Catalog;mode:'2d'|'3d';field:string;values?:Float32Array;hour:number;palette:Palette;opacity:number;windU?:Float32Array;windV?:Float32Array;windSpeed:number;fitBounds:Grid['bounds'];onRuntime:(rt:MapRuntime|null)=>void;onPointer:(p:Coord|null)=>void;onError:(s:string)=>void;onBordersError:(s:boolean)=>void;retry:number}
export default function ForecastMap(p:Props){
 const host=useRef<HTMLDivElement>(null), windCanvas=useRef<HTMLCanvasElement>(null);const [rt,setRt]=useState<MapRuntime|null>(null);const latest=useRef(p);latest.current=p;
 useEffect(()=>{let alive=true;let map:any,view:any;let handles:any[]=[];let last=0;let timer=0;setRt(null);latest.current.onRuntime(null);latest.current.onPointer(null);latest.current.onError('');latest.current.onBordersError(false);
  const init=async()=>{const [ArcMap,View,MediaLayer,ImageElement,Geo,Extent,GraphicsLayer,Graphic,Point]=await loadArcGISJSAPIModules(['esri/Map',p.mode==='3d'?'esri/views/SceneView':'esri/views/MapView','esri/layers/MediaLayer','esri/layers/support/ImageElement','esri/layers/support/ExtentAndRotationGeoreference','esri/geometry/Extent','esri/layers/GraphicsLayer','esri/Graphic','esri/geometry/Point']);
   if(!alive||!host.current)return;const g=p.catalog.grid,b=g.bounds,rows=p.mode==='2d'?mercatorRows(g):undefined,height=rows?.length||g.height;
   const ex=p.mode==='2d'?new Extent({xmin:mx(b[0]),ymin:my(b[1]),xmax:mx(b[2]),ymax:my(b[3]),spatialReference:{wkid:3857}}):new Extent({xmin:b[0],ymin:b[1],xmax:b[2],ymax:b[3],spatialReference:{wkid:4326}});
   const blank=document.createElement('canvas');blank.width=g.width;blank.height=height;
   const element=new ImageElement({image:blank,georeference:new Geo({extent:ex})});
   const layer=new MediaLayer({source:[element],title:'Forecast raster',opacity:latest.current.opacity/100,listMode:'hide'});
   const borders=new GraphicsLayer({title:'Administrative borders',listMode:'hide'});
   map=new ArcMap({basemap:'hybrid',ground:'world-elevation',layers:[layer,borders]});
   void Promise.resolve(map.basemap.when()).then(()=>{if(alive)map.basemap.referenceLayers.forEach((l:any)=>l.visible=false);}).catch(()=>{});
   const common={map,container:host.current,ui:{components:['attribution']},popupEnabled:false,padding:{left:60,right:55,top:65,bottom:100}};
   view=new View(p.mode==='2d'?{...common,center:[(b[0]+b[2])/2,(b[1]+b[3])/2],zoom:6,constraints:{snapToZoom:false,minZoom:2,maxZoom:15,rotationEnabled:false}}:{...common,viewingMode:'global',qualityProfile:'medium',camera:{position:{longitude:(b[0]+b[2])/2,latitude:(b[1]+b[3])/2,z:1700000},tilt:0,heading:0},environment:{starsEnabled:true,atmosphereEnabled:true,lighting:{type:'virtual',directShadowsEnabled:false}}});
   timer=window.setTimeout(()=>{if(alive&&!view.ready)latest.current.onError('ArcGIS view initialization timed out');},30000);
   await view.when();if(!alive)return;clearTimeout(timer);
   const runtime={view,layer,element,ImageElement,Geo,extent:ex,Extent,Point,rows,height,map};setRt(runtime);latest.current.onRuntime(runtime);
   await fitView(runtime,latest.current.fitBounds);
   if(!alive)return;
   void view.whenLayerView(layer).catch((e:any)=>{if(alive)latest.current.onError('MediaLayer: '+String(e?.message||e));});
   handles.push(view.on('pointer-move',(e:any)=>{if(Date.now()-last<90)return;last=Date.now();if(view.interacting){latest.current.onPointer(null);return;}try{const pt=view.toMap({x:e.x,y:e.y});latest.current.onPointer(pt&&Number.isFinite(pt.longitude)&&Number.isFinite(pt.latitude)?{lon:pt.longitude,lat:pt.latitude}:null);}catch{latest.current.onPointer(null);}}));
   handles.push(view.on('pointer-leave',()=>latest.current.onPointer(null)));
   void loadAdminBoundaries().then(data=>{if(!alive)return;if(!data){latest.current.onBordersError(true);return;}for(const f of data.features){if(f.attributes.shapeGroup!=='UZB')continue;borders.add(new Graphic({geometry:{type:'polyline',paths:f.geometry.rings,spatialReference:data.spatialReference},symbol:{type:'simple-line',color:[255,255,255,.87],width:1.15}}));}}).catch(()=>{if(alive)latest.current.onBordersError(true);});
  };init().catch(e=>{if(alive)latest.current.onError(String(e?.message||e));});
  return()=>{alive=false;clearTimeout(timer);handles.forEach(h=>h.remove());if(view){try{view.destroy();}catch{}}else if(map){try{map.destroy();}catch{}}};
 },[p.catalog,p.mode,p.retry]);
 const colorTable=React.useMemo(()=>lut(p.palette),[p.palette]);
 const resamplePlan=React.useMemo(()=>makeResamplePlan(p.catalog.grid,p.mode==='2d'),[p.catalog.grid,p.mode]);
 useEffect(()=>{if(!rt||rt.view.destroyed)return;rt.layer.opacity=p.opacity/100;},[rt,p.opacity]);
 // Replace the actual MediaElement, rather than mutating its already uploaded texture.
 // One layer and one current element: ArcGIS observes collection add/remove in both views.
 useEffect(()=>{
  if(!rt||rt.view.destroyed)return;
  if(!p.values){rt.layer.visible=false;return;}
  const g=p.catalog.grid;
  const frame=requestAnimationFrame(()=>{
   if(rt.view.destroyed)return;
   try{
    const rgba=resampleColors(slice(p.values!,p.hour,g),resamplePlan,p.palette,colorTable,p.field);
    const canvas=document.createElement('canvas');canvas.width=resamplePlan.width;canvas.height=resamplePlan.height;
    const ctx=canvas.getContext('2d');if(!ctx)throw Error('Cannot create forecast frame canvas');
    ctx.putImageData(new ImageData(rgba,resamplePlan.width,resamplePlan.height),0,0);
    const next=new rt.ImageElement({image:canvas,georeference:new rt.Geo({extent:rt.extent.clone()})});
    const elements=rt.layer.source.elements;
    elements.add(next);
    if(rt.element)elements.remove(rt.element);
    rt.element=next;rt.layer.visible=true;
    if(host.current){host.current.dataset.forecastField=p.field;host.current.dataset.forecastHour=String(p.hour);}
   }catch(e){rt.layer.visible=false;latest.current.onError(String(e));}
  });
  return()=>cancelAnimationFrame(frame);
 },[rt,p.values,p.hour,p.field,p.palette,colorTable,p.catalog,resamplePlan]);
 useForecastWind(rt,windCanvas,p.catalog.grid,p.windU,p.windV,p.hour,p.windSpeed);
 return <div className="af-map-shell"><div className="af-map" ref={host}/><canvas className="af-wind" ref={windCanvas}/></div>;
}
