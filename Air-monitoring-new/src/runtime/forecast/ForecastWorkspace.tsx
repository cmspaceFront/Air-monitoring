/** @jsx jsx */
/** @jsxFrag React.Fragment */
import {jsx} from 'jimu-core';
import React,{useState,useEffect,useMemo,useRef,useCallback} from 'react';
import ForecastMap,{Coord,MapRuntime,fitView} from './ForecastMap';
import {Catalog,FieldLoader,FORMULAS,GAS,cached,isHourly,loadCatalog,localStamp,nearestHour,sample,validBounds} from './data';
import {palette} from './palette';
import {forecastLabels} from './labels';
import './forecast.css';
const logo = require('../assets/uzcosmos logo white.png');
interface Props {apiBaseUrl:string;locale:string;initialGas:string;initialWind:boolean;initial3d:boolean;initialOpacity:number;onClose:()=>void}
const weather=['temperature_c','cloud_pct','precip_mm','rh2m','pressure_hpa','wind_speed_10m'];
const historical:Record<string,string>={SO2:'so2',NO2:'no2',NO:'no',CO:'co',O3:'o3',HCHO:'hcho',PM25:'pm25',PM10:'pm10'};
const fmt=(v:number)=>Number.isFinite(v)?(Math.abs(v)<1&&v!==0?v.toPrecision(3):v.toFixed(1)):'—';
export function ForecastIcon(){return <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.7"/><path d="M12 7v5l3.5 2M4 4l3 1M20 4l-3 1" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg>;}
export default function ForecastWorkspace(p:Props){
 const L=forecastLabels(p.locale),base=p.apiBaseUrl.replace(/\/+$/,'');
 const [m,setM]=useState<Catalog|null>(null),[error,setError]=useState(''),[retry,setRetry]=useState(0),[mapError,setMapError]=useState(''),[mapRetry,setMapRetry]=useState(0),[bordersError,setBordersError]=useState(false);
 const [gas,setGas]=useState(historical[p.initialGas]||'no2'),[surface,setSurface]=useState('gas'),[hour,setHour]=useState(0),[play,setPlay]=useState(false),[rate,setRate]=useState(5),[opacity,setOpacity]=useState(p.initialOpacity??72),[wind,setWind]=useState(p.initialWind),[height,setHeight]=useState('10'),[windSpeed,setWindSpeed]=useState(1),[mode,setMode]=useState<'2d'|'3d'>(p.initial3d?'3d':'2d');
 const [arrays,setArrays]=useState<Record<string,Float32Array>>({}),[errors,setErrors]=useState<Record<string,string>>({}),[point,setPoint]=useState<Coord|null>(null),[runtime,setRuntime]=useState<MapRuntime|null>(null);
 const loader=useRef<FieldLoader|null>(null), root=useRef<HTMLDivElement>(null), firstFit=useRef('');
 useEffect(()=>{root.current?.focus();},[]);
 useEffect(()=>{const c=new AbortController();setM(null);setError('');setArrays({});setErrors({});setPlay(false);loadCatalog(base,c.signal).then(v=>{if(c.signal.aborted)return;const allowed=GAS.filter(k=>v.pollutants.includes(k)&&isHourly(v,k));if(!allowed.length)throw Error('No supported pollutant fields');setGas(g=>allowed.includes(g)?g:allowed[0]);setHour(nearestHour(v.times_utc));setM(v);}).catch(e=>{if(!c.signal.aborted)setError(String(e?.message||e));});return()=>c.abort();},[base,retry]);
 useEffect(()=>{if(!m)return;const l=new FieldLoader(base,m);loader.current=l;return()=>{l.close();if(loader.current===l)loader.current=null;};},[m,base]);
 const gases=useMemo(()=>m?GAS.filter(k=>m.pollutants.includes(k)&&isHourly(m,k)):[],[m]);
 const field=surface==='gas'?gas:surface,uKey=height==='10'?'u10':'pl_u_'+height,vKey=height==='10'?'v10':'pl_v_'+height;
 const get=useCallback((k:string)=>{if(!m)return;const l=loader.current;if(!l)return;const old=cached(base,m,k);if(old){setArrays(a=>a[k]===old?a:{...a,[k]:old});return;}setErrors(e=>e[k]?{...e,[k]:''}:e);l.get(k).then(a=>{if(loader.current===l)setArrays(v=>v[k]===a?v:{...v,[k]:a});}).catch(e=>{if(loader.current===l)setErrors(v=>({...v,[k]:String(e?.message||e)}));});},[m,base]);
 useEffect(()=>{if(m)get(field);},[m,field,get]);
 useEffect(()=>{if(m&&wind){get(uKey);get(vKey);}},[m,wind,uKey,vKey,get]);
 // Once the first selected pollutant is ready, warm the other seven in small batches.
 useEffect(()=>{if(!m||!arrays[gas]||!loader.current)return;const l=loader.current;let stop=false;let timer=window.setTimeout(async()=>{const todo=gases.filter(k=>k!==gas);for(let i=0;i<todo.length&&!stop;i+=2){await Promise.all(todo.slice(i,i+2).map(k=>l.get(k).catch(()=>undefined)));}},300);return()=>{stop=true;clearTimeout(timer);};},[m,!!arrays[gas],gas,gases]);
 const active=arrays[field];
 useEffect(()=>{if(m&&active&&field!=='temperature_c'&&isHourly(m,'temperature_c'))get('temperature_c');},[m,!!active,field,get]);
 useEffect(()=>{if(!play||!m||!active||mapError)return;const id=window.setInterval(()=>setHour(h=>(h+1)%m.times_utc.length),1000/rate);return()=>clearInterval(id);},[play,m,active,rate,mapError]);
 const colors=useMemo(()=>m?palette(m,field):null,[m,field]);
 const stamps=useMemo(()=>m?m.times_utc.map(localStamp):[],[m]);
 const days=useMemo(()=>Array.from(new Set(stamps.map(s=>s.slice(0,10)))),[stamps]);
 const stamp=stamps[hour]||'',day=stamp.slice(0,10),clock=stamp.slice(11);const dayHours=stamps.map((s,i)=>({s,i})).filter(x=>x.s.slice(0,10)===day);
 const bounds=useMemo(()=>m?(arrays[gas]?validBounds(arrays[gas],m.grid):m.grid.bounds):null,[m,arrays[gas]]);
 useEffect(()=>{if(!runtime||!m||!bounds||!arrays[gas])return;const id=m.run_id+mode+mapRetry;if(firstFit.current===id)return;firstFit.current=id;void fitView(runtime,bounds);},[runtime,m,bounds,mode,mapRetry,!!arrays[gas]]);
 const close=()=>p.onClose();const fit=()=>{if(runtime&&m&&bounds)void fitView(runtime,surface==='gas'?bounds:m.grid.bounds);};
 const zoom=(f:number)=>{if(runtime)void Promise.resolve(runtime.view.goTo({scale:runtime.view.scale*f},{duration:200})).catch(()=>{});};
 const onDate=(v:string)=>{setPlay(false);const same=stamps.findIndex(s=>s===v+' '+clock),first=stamps.findIndex(s=>s.startsWith(v));if(same>=0)setHour(same);else if(first>=0)setHour(first);};
 const label=(k:string)=>FORMULAS[k]||(L as any)[k]||k;
 const val=(k:string)=>m&&point?sample(arrays[k],hour,m.grid,point.lon,point.lat):NaN;
 const currentValue=val(field),wu=val(uKey),wv=val(vKey),speed=Math.hypot(wu,wv);
 return <div className="air-forecast-workspace" ref={root} tabIndex={-1} role="region" aria-label={L.forecast} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();close();}}}>
  {m&&colors&&bounds&&<ForecastMap catalog={m} mode={mode} field={field} values={active} hour={hour} palette={colors} opacity={opacity} windU={wind?arrays[uKey]:undefined} windV={wind?arrays[vKey]:undefined} windSpeed={windSpeed} fitBounds={bounds} onRuntime={setRuntime} onPointer={setPoint} onError={setMapError} onBordersError={setBordersError} retry={mapRetry}/>}
  <div className="af-top af-panel"><img src={logo} alt="UZCOSMOS"/><strong>{L.title}</strong><span className="af-test">{L.test}</span><span className="af-source">{L.source}</span></div>
  <div className="af-left">
   <div className="af-panel af-field"><label>{L.gas}<select value={gas} disabled={!m} onChange={e=>{setGas(e.target.value);setSurface('gas');}}>{(gases.length?gases:[gas]).map(k=><option value={k} key={k}>{label(k)}</option>)}</select></label></div>
   <button className="af-round af-active" type="button" title={L.back} aria-label={L.back} aria-pressed={true} onClick={close}><ForecastIcon/></button>
   <div className="af-panel af-field"><label>{L.weather}<select value={surface} disabled={!m} onChange={e=>setSurface(e.target.value)}><option value="gas">{L.gasLayer}</option>{m&&weather.filter(k=>isHourly(m,k)).map(k=><option value={k} key={k}>{label(k)}</option>)}</select></label></div>
   <button className={'af-round'+(wind?' af-active':'')} type="button" title={L.wind} aria-label={L.wind} aria-pressed={wind} disabled={!m} onClick={()=>setWind(w=>!w)}><svg width="23" height="23" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 8h13a3 3 0 1 0-3-3M3 12h17a2 2 0 1 1-2 2M3 16h9a3 3 0 1 1-3 3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg></button>
   {wind&&m&&<div className="af-panel af-field"><label>{L.height}<select value={height} onChange={e=>setHeight(e.target.value)}><option value="10">{L.wind10}</option>{(m.wind?.pressure_levels_hpa||[]).filter(k=>isHourly(m,'pl_u_'+k)&&isHourly(m,'pl_v_'+k)).map(k=><option value={k} key={k}>{k} hPa</option>)}</select></label><label>{L.speed} ×{windSpeed.toFixed(1)}<input type="range" min="0.5" max="2" step="0.1" value={windSpeed} onChange={e=>setWindSpeed(+e.target.value)}/></label>{(!arrays[uKey]||!arrays[vKey])&&<small>{errors[uKey]||errors[vKey]||L.loading}</small>}{(errors[uKey]||errors[vKey])&&<button onClick={()=>{get(uKey);get(vKey);}}>{L.retry}</button>}</div>}
   {m&&<div className="af-panel af-field"><label>{L.date}<select value={day} onChange={e=>onDate(e.target.value)}>{days.map(d=><option value={d} key={d}>{d}</option>)}</select></label><label>{L.time}<select value={hour} onChange={e=>{setPlay(false);setHour(+e.target.value);}}>{dayHours.map(x=><option value={x.i} key={x.i}>{x.s.slice(11)}</option>)}</select></label></div>}
  </div>
  <div className="af-right"><button className="af-round" title={L.fit} aria-label={L.fit} onClick={fit}>⌖</button><button className="af-round" title={mode==='2d'?'3D':'2D'} onClick={()=>{setMode(v=>v==='2d'?'3d':'2d');setMapError('');setRuntime(null);setPoint(null);firstFit.current='';}}>{mode==='2d'?'3D':'2D'}</button><button className="af-round" aria-label="Zoom in" onClick={()=>zoom(.5)}>+</button><button className="af-round" aria-label="Zoom out" onClick={()=>zoom(2)}>−</button></div>
  <div className="af-top-right af-panel"><div>{L.test} · {m?.run_id.slice(0,13)||'SILAM / WRF'}</div><small>{L.warning}</small>{bordersError&&<small>{L.layerError}: borders</small>}</div>
  {error&&<div className="af-center af-panel" role="alert">{error}<button onClick={()=>setRetry(r=>r+1)}>{L.retry}</button><button onClick={close}>{L.back}</button></div>}
  {!m&&!error&&<div className="af-center af-panel" role="status">{L.loading}</div>}
  {mapError&&<div className="af-center af-panel" role="alert">{L.layerError}: {mapError}<button onClick={()=>{setMapRetry(r=>r+1);firstFit.current='';}}>{L.retry}</button></div>}
  {m&&!active&&!mapError&&<div className="af-center af-panel" role="status">{errors[field]||L.loading}{errors[field]&&<button onClick={()=>get(field)}>{L.retry}</button>}</div>}
  {m&&colors&&<><div className="af-legend af-panel"><strong>{label(field)} · {colors.unit}</strong><div className="af-gradient" style={{background:field==='cloud_pct'?'linear-gradient(90deg, rgba(255,255,255,0), #fff)':`linear-gradient(90deg, ${colors.colors.join(',')})`}}/><div className="af-ticks">{[0,.25,.5,.75,1].map(x=><span key={x}>{+(colors.min+(colors.max-colors.min)*x).toFixed(2)}{x===1?'+':''}</span>)}</div><small>{L.nodata}: ▫ {surface==='gas'?'SILAM':'WRF'}</small></div>
    {point&&<div className="af-pointer af-panel"><span>{point.lat.toFixed(3)}° N · {point.lon.toFixed(3)}° E</span><strong>{label(field)}: {Number.isFinite(currentValue)?`${fmt(currentValue)} ${colors.unit}`:L.nodata}</strong>{field!=='temperature_c'&&Number.isFinite(val('temperature_c'))&&<span>{L.temperature_c}: {fmt(val('temperature_c'))} °C</span>}{wind&&Number.isFinite(speed)&&<span>{L.wind}: {fmt(speed)} m/s · {height==='10'?L.wind10:height+' hPa'}</span>}</div>}
    <div className="af-bottom"><div className="af-timeline af-panel"><div className="af-time-head"><button className="af-play" type="button" disabled={!active} title={play?L.pause:L.play} onClick={()=>setPlay(v=>!v)}>{play?'❚❚':'▶'}</button><button type="button" onClick={()=>{setPlay(false);setHour(h=>Math.max(0,h-1));}}>‹</button><strong>{stamp} · {L.utc}</strong><button type="button" onClick={()=>{setPlay(false);setHour(h=>Math.min(m.times_utc.length-1,h+1));}}>›</button><select aria-label={L.speed} value={rate} onChange={e=>setRate(+e.target.value)}>{[1,2,5,10].map(v=><option key={v} value={v}>{v} h/s</option>)}</select><span>{hour+1}/{m.times_utc.length}</span></div><input type="range" aria-label={L.time} min="0" max={m.times_utc.length-1} step="1" value={hour} onChange={e=>{setPlay(false);setHour(+e.target.value);}}/><div className="af-days">{days.map(d=><button key={d} className={day===d?'af-day-active':''} onClick={()=>onDate(d)}>{d.slice(8)}.{d.slice(5,7)}</button>)}</div></div><div className="af-panel af-opacity"><label>{L.opacity} {opacity}%<input type="range" min="0" max="100" value={opacity} onChange={e=>setOpacity(+e.target.value)}/></label></div></div>
  </>}
 </div>;
}
