/** Display-only bounded bicubic interpolation of scalar forecast fields.
 * Coordinates are sampled at output pixel centers, not cell edges.
 * The nearest original cell defines the NoData mask; no invented coverage.
 */
import type {Grid} from './data';
import type {Palette} from './palette';

type Axis = { indices:Int32Array; weights:Float32Array; lo:Int32Array; hi:Int32Array; frac:Float32Array; nearest:Int32Array };
export type ResamplePlan = {width:number;height:number;sourceWidth:number;sourceHeight:number;x:Axis;y:Axis};
const R=6378137;
const mercY=(lat:number)=>R*Math.log(Math.tan(Math.PI/4+lat*Math.PI/360));
const invMercY=(y:number)=>(2*Math.atan(Math.exp(y/R))-Math.PI/2)*180/Math.PI;
const clamp=(v:number,lo:number,hi:number)=>Math.min(hi,Math.max(lo,v));
function axis(n:number,sourceSize:number,coordinate:(i:number)=>number):Axis {
 const indices=new Int32Array(n*4),weights=new Float32Array(n*4),lo=new Int32Array(n),hi=new Int32Array(n),frac=new Float32Array(n),nearest=new Int32Array(n);
 for(let i=0;i<n;i++){
  const q=clamp(coordinate(i),0,sourceSize-1),j=Math.floor(q),t=q-j,t2=t*t,t3=t2*t,k=i*4;
  lo[i]=j;hi[i]=Math.min(j+1,sourceSize-1);frac[i]=t;nearest[i]=Math.min(sourceSize-1,Math.floor(q+.5));
  for(let a=0;a<4;a++)indices[k+a]=clamp(j+a-1,0,sourceSize-1);
  // Catmull-Rom cubic convolution (a = -0.5).
  weights[k]=-.5*t+t2-.5*t3;weights[k+1]=1-2.5*t2+1.5*t3;
  weights[k+2]=.5*t+2*t2-1.5*t3;weights[k+3]=-.5*t2+.5*t3;
 }
 return {indices,weights,lo,hi,frac,nearest};
}
export function makeResamplePlan(g:Grid,mercator:boolean):ResamplePlan {
 // 8x for the current 49x38 forecast; bounded texture size on larger grids.
 const width=Math.max(g.width,Math.min(g.width*8,1024)),height=Math.max(g.height,Math.min(g.height*8,1024));
 const top=mercY(g.bounds[3]),bottom=mercY(g.bounds[1]);
 const x=axis(width,g.width,i=>(i+.5)*g.width/width-.5);
 const y=axis(height,g.height,i=>mercator?(g.bounds[3]-invMercY(top-(i+.5)*(top-bottom)/height))/g.dy-.5:(i+.5)*g.height/height-.5);
 return {width,height,sourceWidth:g.width,sourceHeight:g.height,x,y};
}
export function resampleColors(values:Float32Array,plan:ResamplePlan,p:Palette,table:Uint8ClampedArray,field:string):Uint8ClampedArray {
 const {width:w,height:h,sourceWidth:sw,sourceHeight:sh,x,y}=plan;
 const horizontal=new Float32Array(w*sh),out=new Uint8ClampedArray(w*h*4);
 // Separable convolution: horizontal pass is computed once per original row.
 for(let r=0;r<sh;r++)for(let i=0;i<w;i++){
  const k=i*4,s=r*sw,a=values[s+x.indices[k]],b=values[s+x.indices[k+1]],c=values[s+x.indices[k+2]],d=values[s+x.indices[k+3]];
  horizontal[r*w+i]=Number.isFinite(a)&&Number.isFinite(b)&&Number.isFinite(c)&&Number.isFinite(d)?a*x.weights[k]+b*x.weights[k+1]+c*x.weights[k+2]+d*x.weights[k+3]:NaN;
 }
 const cloud=field==='cloud_pct',rain=field==='precip_mm',scale=255/(p.max-p.min);
 for(let j=0;j<h;j++){
  const k=j*4,r0=y.indices[k]*w,r1=y.indices[k+1]*w,r2=y.indices[k+2]*w,r3=y.indices[k+3]*w;
  const a0=y.lo[j]*sw,a1=y.hi[j]*sw,near=y.nearest[j]*sw,fy=y.frac[j],wy0=y.weights[k],wy1=y.weights[k+1],wy2=y.weights[k+2],wy3=y.weights[k+3];
  for(let i=0;i<w;i++){
   const center=values[near+x.nearest[i]];if(!Number.isFinite(center))continue;
   const l=x.lo[i],r=x.hi[i],fx=x.frac[i],a=values[a0+l],b=values[a0+r],c=values[a1+l],d=values[a1+r];
   let v=horizontal[r0+i]*wy0+horizontal[r1+i]*wy1+horizontal[r2+i]*wy2+horizontal[r3+i]*wy3;
   if(Number.isFinite(v)&&Number.isFinite(a)&&Number.isFinite(b)&&Number.isFinite(c)&&Number.isFinite(d)){
    // Prevent cubic ringing: no new extrema or negative concentrations.
    v=clamp(v,Math.min(a,b,c,d),Math.max(a,b,c,d));
   }else{
    // Missing neighbors: normalized bilinear on valid samples, no fill across mask.
    let sum=0,weight=0,t=(1-fx)*(1-fy);
    if(Number.isFinite(a)){sum+=a*t;weight+=t;}
    t=fx*(1-fy);if(Number.isFinite(b)){sum+=b*t;weight+=t;}
    t=(1-fx)*fy;if(Number.isFinite(c)){sum+=c*t;weight+=t;}
    t=fx*fy;if(Number.isFinite(d)){sum+=d*t;weight+=t;}
    v=weight>0?sum/weight:center;
   }
   const idx=Math.round(clamp((v-p.min)*scale,0,255))*4,dst=(j*w+i)*4;
   out[dst]=table[idx];out[dst+1]=table[idx+1];out[dst+2]=table[idx+2];
   out[dst+3]=cloud?Math.round(clamp(v/100,0,1)*255):rain&&v<=0?0:255;
  }
 }
 return out;
}
