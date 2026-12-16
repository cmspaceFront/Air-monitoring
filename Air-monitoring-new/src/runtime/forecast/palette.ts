import { Catalog, FORMULAS } from './data';
export interface Palette {min:number;max:number;colors:string[];unit:string;label:string;clamp:boolean}
const gasColors=['#172b91','#2465ce','#19b9c9','#56c56c','#e3dc45','#ef9029','#b51e29'];
const maxima:Record<string,number>={so2:40,no2:60,no:15,co:500,o3:110,hcho:3,pm25:50,pm10:60};
const weather:Record<string,[number,number,string[],string]>={
 temperature_c:[-40,20,['#24145e','#2758bd','#66c6e7','#e8f4f5','#f8d751','#f67c36','#af1835'],'°C'],
 cloud_pct:[0,100,['#ffffff','#eff5ff','#d5e2f4','#f9fcff'],'%'],
 precip_mm:[0,2.5,['#d8eff7','#52b6df','#207bcb','#3744a5','#b12b90'],'mm/h'],
 rh2m:[0,100,['#b76225','#e9ca73','#dce8b2','#62b9bd','#194c94'],'%'],
 pressure_hpa:[500,1050,['#513484','#3a92c8','#e1e6c3','#efb34b','#bd4b30'],'hPa'],
 wind_speed_10m:[0,15,['#152d7a','#2ba6d0','#73c66f','#ead74e','#d14632'],'m/s']
};
export function palette(m:Catalog,k:string):Palette {const p=m.fields[k]?.palette;if(FORMULAS[k])return {min:p?.min??0,max:p?.max??maxima[k],colors:p?.colors??gasColors,unit:'µg/m³',label:FORMULAS[k],clamp:true};const w=weather[k];return {min:w?.[0]??0,max:w?.[1]??1,colors:w?.[2]??gasColors,unit:w?.[3]??m.fields[k]?.units??'',label:k,clamp:true};}
export function lut(p:Palette){const colors=p.colors.map(s=>[parseInt(s.slice(1,3),16),parseInt(s.slice(3,5),16),parseInt(s.slice(5,7),16)]);const out=new Uint8ClampedArray(1024);for(let i=0;i<256;i++){const t=i/255*(colors.length-1), j=Math.min(colors.length-2,Math.floor(t)),f=t-j;for(let c=0;c<3;c++)out[i*4+c]=colors[j][c]*(1-f)+colors[j+1][c]*f;out[i*4+3]=255;}return out;}
export function colorize(values:Float32Array,w:number,h:number,p:Palette,table:Uint8ClampedArray,rows?:number[],field?:string){const out=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++){const r=rows?rows[y]:y;for(let x=0;x<w;x++){const v=values[r*w+x];if(!Number.isFinite(v))continue;const idx=Math.round(Math.max(0,Math.min(1,(v-p.min)/(p.max-p.min)))*255)*4,j=(y*w+x)*4;out[j]=table[idx];out[j+1]=table[idx+1];out[j+2]=table[idx+2];out[j+3]=field==='cloud_pct'?Math.round(Math.min(1,Math.max(0,v/100))*255):field==='precip_mm'&&v<=0?0:255;}}return out;}
