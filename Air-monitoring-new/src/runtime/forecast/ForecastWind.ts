/** Forecast adapter of the portal's active globe/wind.ts particle renderer.
 * Same particle advection, lifetime, fade, density and strokes; WRF data only.
 * Projection is cached for a stationary camera and recomputed on camera changes,
 * while hourly updates only resample the U/V arrays (no ImageServer, no fetch).
 */
import {useEffect,useRef} from 'react';
import {sampleBilinear} from '../hooks/useWindCanvas';
import type {MapRuntime} from './ForecastMap';
import {Grid,slice} from './data';

type Projection={nx:number;ny:number;dx:number;dy:number;gx:Float32Array;gy:Float32Array;ex:Float32Array;ey:Float32Array;nxv:Float32Array;nyv:Float32Array};
function projectGeometry(view:any,g:Grid,Point:any):Projection {
 const w=view.width,h=view.height,pitch=Math.max(44,Math.sqrt(w*h/850));
 const nx=Math.max(2,Math.ceil(w/pitch)+1),ny=Math.max(2,Math.ceil(h/pitch)+1),dx=w/(nx-1),dy=h/(ny-1),n=nx*ny;
 const gx=new Float32Array(n).fill(NaN),gy=new Float32Array(n).fill(NaN),ex=new Float32Array(n),ey=new Float32Array(n),nxv=new Float32Array(n),nyv=new Float32Array(n);
 const stride=Math.max(.2,Math.min(4000,view.scale*.0015));
 const east=new Point({x:0,y:0,spatialReference:{wkid:4326}}),north=new Point({x:0,y:0,spatialReference:{wkid:4326}});
 for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
  const pt=view.toMap({x:Math.min(w-1,i*dx),y:Math.min(h-1,j*dy)});if(!pt)continue;
  const lon=pt.longitude,lat=pt.latitude,x=(lon-g.longitude[0])/g.dx,y=(g.latitude[0]-lat)/g.dy;
  if(!Number.isFinite(x+y)||x<0||y<0||x>=g.width-1||y>=g.height-1)continue;
  east.x=lon+stride/(111320*Math.max(.1,Math.cos(lat*Math.PI/180)));east.y=lat;
  north.x=lon;north.y=lat+stride/111320;
  if(view.type==='3d'){east.z=pt.z||0;north.z=pt.z||0;}
  const a=view.toScreen(pt),b=view.toScreen(east),c=view.toScreen(north);if(!a||!b||!c)continue;
  if(!Number.isFinite(a.x+a.y+b.x+b.y+c.x+c.y))continue;
  const k=j*nx+i;gx[k]=x;gy[k]=y;ex[k]=b.x-a.x;ey[k]=b.y-a.y;nxv[k]=c.x-a.x;nyv[k]=c.y-a.y;
 }
 return {nx,ny,dx,dy,gx,gy,ex,ey,nxv,nyv};
}
export function resampleWind(p:Projection,u:Float32Array,v:Float32Array,g:Grid){
 const {nx,ny,dx,dy,gx,gy,ex,ey,nxv,nyv}=p,n=nx*ny,vx=new Float32Array(n).fill(NaN),vy=new Float32Array(n).fill(NaN),cells:number[]=[];
 for(let k=0;k<n;k++){
  if(!Number.isFinite(gx[k]+gy[k]))continue;
  const a=sampleBilinear(u,gx[k],gy[k],g.width,g.height),b=sampleBilinear(v,gx[k],gy[k],g.width,g.height),speed=Math.hypot(a,b);
  if(!Number.isFinite(speed)||speed<.01||speed>200)continue;
  const sx=a*ex[k]+b*nxv[k],sy=a*ey[k]+b*nyv[k],len=Math.hypot(sx,sy);if(!Number.isFinite(len)||len<.001)continue;
  const rate=(34+Math.min(98,8*speed))/len;vx[k]=sx*rate;vy[k]=sy*rate;
  if(k%nx&&k>=nx&&Number.isFinite(vx[k-1]+vx[k-nx]+vx[k-nx-1]))cells.push(k-nx-1);
 }
 return {vx,vy,cells,nx,ny,dx,dy};
}
export function useForecastWind(rt:MapRuntime|null,canvasRef:React.RefObject<HTMLCanvasElement>,g:Grid,u?:Float32Array,v?:Float32Array,hour=0,speed=1){
 const opts=useRef({u,v,hour,speed});opts.current={u,v,hour,speed};
 const enabled=!!u&&!!v;
 useEffect(()=>{
  const host=canvasRef.current;if(!rt||!host)return;
  const context=host.getContext('2d');if(!context)return;
  const canvas=host,ctx=context,Point=rt.Point;
  if(!enabled){ctx.clearRect(0,0,canvas.width,canvas.height);return;}
  const scene=rt.view,particles=Array.from({length:4200},()=>({x:0,y:0,age:0}));
  let raf=0,last=0,retryAt=0,projection:Projection|undefined,field:ReturnType<typeof resampleWind>|undefined;
  let lastU:Float32Array|undefined,lastV:Float32Array|undefined,lastHour=-1;
  let previous:{w:number;h:number;dpr:number;x:number;y:number;z:number;scale:number;heading:number;tilt:number;fov:number}|undefined;
  const clear=()=>{ctx.clearRect(0,0,canvas.width,canvas.height);};
  function frame(now:number){
   if(scene.destroyed||!scene.container)return;
   raf=requestAnimationFrame(frame);if(now-last<31)return;
   const dt=Math.min(55,now-last)*.001;last=now;
   const w=scene.width,h=scene.height,cam=scene.type==='3d'?scene.camera:null,pos=cam?cam.position:scene.center,scale=scene.scale;
   if(document.hidden)return;
   if(!w||!h||!pos||!(scale>0)||(cam&&pos.z>7000000)){if(field)clear();field=undefined;projection=undefined;return;}
   const dpr=Math.min(1.5,window.devicePixelRatio||1),x=pos.x,y=pos.y,z=cam?pos.z:0,heading=scene.type==='2d'?scene.rotation:cam?.heading??0,tilt=cam?.tilt??0,fov=cam?.fov??0;
   const epsilon=scale*.00006,tolerance=pos.spatialReference?.isGeographic?epsilon/111320:epsilon;
   const moved=!previous||previous.w!==w||previous.h!==h||previous.dpr!==dpr||Math.abs(previous.x-x)>tolerance||Math.abs(previous.y-y)>tolerance||Math.abs(previous.z-z)>epsilon||Math.abs(previous.scale-scale)>scale*.0001||Math.abs(previous.heading-heading)>.002||Math.abs(previous.tilt-tilt)>.002||Math.abs(previous.fov-fov)>.002;
   if(!projection||moved||(!field?.cells.length&&now>retryAt)){
    if(!scene.stationary||scene.interacting||scene.animation){if(field)clear();projection=undefined;field=undefined;return;}
    const width=Math.round(w*dpr),height=Math.round(h*dpr);if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
    projection=projectGeometry(scene,g,Point);field=undefined;previous={w,h,dpr,x,y,z,scale,heading,tilt,fov};retryAt=now+2000;
    particles.forEach(p=>p.age=0);
   }
   const cur=opts.current;if(!cur.u||!cur.v){clear();return;}
   if(!field||cur.u!==lastU||cur.v!==lastV||cur.hour!==lastHour){
    field=resampleWind(projection,slice(cur.u,cur.hour,g),slice(cur.v,cur.hour,g),g);
    lastU=cur.u;lastV=cur.v;lastHour=cur.hour;
    if(!field.cells.length){clear();return;}
   }
   const {cells,vx,vy,nx,ny,dx,dy}=field;if(!cells.length)return;
   const density=scene.scale<1200000?520:720,count=Math.max(120,Math.min(particles.length,Math.round(cells.length*dx*dy/density)));
   ctx.globalCompositeOperation='destination-out';ctx.fillStyle='rgba(0,0,0,.22)';ctx.fillRect(0,0,w,h);ctx.globalCompositeOperation='source-over';ctx.beginPath();
   for(let i=0;i<count;i++){
    const p=particles[i];if(p.age<=0){const k=cells[Math.floor(Math.random()*cells.length)];p.x=(k%nx+Math.random())*dx;p.y=(Math.floor(k/nx)+Math.random())*dy;p.age=25+Math.random()*65;}
    const a=sampleBilinear(vx,p.x/dx,p.y/dy,nx,ny),b=sampleBilinear(vy,p.x/dx,p.y/dy,nx,ny);
    if(!Number.isFinite(a+b)){p.age=0;continue;}
    ctx.moveTo(p.x,p.y);p.x+=a*dt*cur.speed;p.y+=b*dt*cur.speed;ctx.lineTo(p.x,p.y);p.age--;
   }
   ctx.lineCap='round';ctx.globalCompositeOperation='destination-over';ctx.lineWidth=3.1;ctx.strokeStyle='rgba(3,22,45,.61)';ctx.stroke();ctx.globalCompositeOperation='source-over';ctx.lineWidth=1.65;ctx.strokeStyle='#edffff';ctx.stroke();
  }
  raf=requestAnimationFrame(frame);return()=>{cancelAnimationFrame(raf);clear();};
 },[rt,enabled,g,canvasRef]);
}
