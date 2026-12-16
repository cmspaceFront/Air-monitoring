/** Contract of the existing Forecast Backend v1; no historical service calls. */
export interface FieldMeta { units: string; description: string; shape: number[]; dimensions: string[]; bytes: number; model: string; palette?: {min:number; max:number; colors:string[]}; statistics?: {min:number;max:number;p95:number} }
export interface Grid { width:number; height:number; longitude:number[]; latitude:number[]; dx:number; dy:number; bounds:[number,number,number,number]; crs:string; row_order:string; column_order:string }
export interface Catalog { schema_version:number; run_id:string; test:boolean; times_utc:string[]; grid:Grid; fields:Record<string,FieldMeta>; pollutants:string[]; wind:{pressure_levels_hpa:number[]; '100m_available':boolean}; binary:{dtype:string;endianness:string;order:string;nodata:string}; warnings:string[] }
export const GAS = ['so2','no2','no','co','o3','hcho','pm25','pm10'];
export const FORMULAS:Record<string,string> = {so2:'SO₂',no2:'NO₂',no:'NO',co:'CO',o3:'O₃',hcho:'HCHO',pm25:'PM2.5',pm10:'PM10'};
export function validateCatalog(m:Catalog):Catalog {
  if (!m || m.schema_version!==1 || !/^[0-9]{8}T[0-9]{4}Z-[a-f0-9]{16}$/.test(m.run_id)) throw Error('Unsupported forecast catalog');
  const g=m.grid, t=m.times_utc;
  if (!g || g.crs!=='EPSG:4326' || g.row_order!=='north_to_south' || g.column_order!=='west_to_east' || !Number.isInteger(g.width) || !Number.isInteger(g.height) || g.width<2 || g.height<2 || g.width*g.height>2000000 || g.longitude?.length!==g.width || g.latitude?.length!==g.height || !g.longitude.every(Number.isFinite) || !g.latitude.every(Number.isFinite) || !Number.isFinite(g.dx) || !Number.isFinite(g.dy) || g.dx<=0 || g.dy<=0 || g.bounds?.length!==4 || !g.bounds.every(Number.isFinite) || g.bounds[0]>=g.bounds[2] || g.bounds[1]>=g.bounds[3]) throw Error('Invalid forecast grid');
  if (!g.longitude.every((v,i)=>!i || Math.abs(v-g.longitude[i-1]-g.dx)<1e-3) || !g.latitude.every((v,i)=>!i || Math.abs(g.latitude[i-1]-v-g.dy)<1e-3)) throw Error('Invalid coordinate order');
  if (!Array.isArray(t) || !t.length || t.length>1000 || !t.every((v,i)=>Number.isFinite(Date.parse(v)) && (!i || Date.parse(v)-Date.parse(t[i-1])===3600000))) throw Error('Invalid forecast times');
  if (m.binary?.dtype!=='float32' || m.binary.endianness!=='little' || m.binary.order!=='C' || m.binary.nodata!=='NaN' || !m.fields || !Array.isArray(m.pollutants)) throw Error('Invalid binary format');
  return m;
}
export function isHourly(m:Catalog,k:string):boolean {const f=m.fields[k];return !!f && f.shape?.join(',')===[m.times_utc.length,m.grid.height,m.grid.width].join(',') && f.dimensions?.join(',')==='valid_time,latitude,longitude' && f.bytes===4*m.times_utc.length*m.grid.width*m.grid.height;}
export async function loadCatalog(base:string, signal:AbortSignal):Promise<Catalog> {const r=await fetch(base+'/api/forecast',{signal,cache:'no-cache'}); if(!r.ok) throw Error('Forecast catalog: HTTP '+r.status); return validateCatalog(await r.json());}
const cache=new Map<string,Float32Array>(); let used=0; const MAX=48*1024*1024;
function key(base:string,m:Catalog,k:string){return base+'/api/forecast/'+encodeURIComponent(m.run_id)+'/'+encodeURIComponent(k);}
export function cached(base:string,m:Catalog,k:string){const id=key(base,m,k), a=cache.get(id); if(a){cache.delete(id);cache.set(id,a);} return a;}
export function decode(buffer:ArrayBuffer, expected:number):Float32Array {if(buffer.byteLength!==expected || expected%4) throw Error('Invalid decoded Float32 byte length: '+buffer.byteLength+' / '+expected); if(new Uint8Array(new Uint32Array([1]).buffer)[0]===1) return new Float32Array(buffer);const v=new DataView(buffer),a=new Float32Array(expected/4);for(let i=0;i<a.length;i++)a[i]=v.getFloat32(i*4,true);return a;}
export class FieldLoader {
  private pending=new Map<string,Promise<Float32Array>>();
  private controller=new AbortController();
  constructor(private base:string,private m:Catalog){}
  close(){this.controller.abort();this.pending.clear();}
  get(k:string):Promise<Float32Array>{
    const old=cached(this.base,this.m,k); if(old)return Promise.resolve(old);
    const p=this.pending.get(k);if(p)return p;
    if(!isHourly(this.m,k))return Promise.reject(Error('Unsupported hourly field: '+k));
    const id=key(this.base,this.m,k), signal=this.controller.signal;
    const task=(async()=>{const r=await fetch(id,{signal});if(!r.ok)throw Error(k+': HTTP '+r.status); // Browser removes HTTP Content-Encoding gzip automatically.
      const a=decode(await r.arrayBuffer(),this.m.fields[k].bytes); if(signal.aborted)throw Error('Cancelled');
      if(a.byteLength<=MAX){while(used+a.byteLength>MAX && cache.size){const first=cache.keys().next().value as string; used-=cache.get(first)!.byteLength;cache.delete(first);}cache.set(id,a);used+=a.byteLength;}return a;
    })().finally(()=>this.pending.delete(k));this.pending.set(k,task);return task;
  }
}
export function slice(a:Float32Array,h:number,g:Grid){const n=g.width*g.height;return a.subarray(h*n,(h+1)*n);}
export function sample(a:Float32Array|undefined,h:number,g:Grid,lon:number,lat:number):number {if(!a||!Number.isFinite(lon)||!Number.isFinite(lat)||lon<g.bounds[0]||lon>=g.bounds[2]||lat<=g.bounds[1]||lat>g.bounds[3])return NaN;const x=Math.floor((lon-g.bounds[0])/g.dx), y=Math.floor((g.bounds[3]-lat)/g.dy);return x>=0&&x<g.width&&y>=0&&y<g.height?a[(h*g.height+y)*g.width+x]:NaN;}
export function validBounds(a:Float32Array,g:Grid):Grid['bounds'] {let x0=g.width,y0=g.height,x1=-1,y1=-1;const n=g.width*g.height;for(let i=0;i<a.length;i++)if(Number.isFinite(a[i])){const j=i%n,x=j%g.width,y=Math.floor(j/g.width);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}return x1<0?g.bounds:[g.bounds[0]+x0*g.dx,g.bounds[3]-(y1+1)*g.dy,g.bounds[0]+(x1+1)*g.dx,g.bounds[3]-y0*g.dy];}
export function localStamp(t:string){return new Date(Date.parse(t)+5*3600000).toISOString().slice(0,16).replace('T',' ');}
export function nearestHour(t:string[],now=Date.now()){let best=0;for(let i=1;i<t.length;i++)if(Math.abs(Date.parse(t[i])-now)<Math.abs(Date.parse(t[best])-now))best=i;return best;}
