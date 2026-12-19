import { useState,useEffect } from "react";
import { asRecord,bytesRate,text } from "../format";
import { useI18n } from "../context";
import type { SnapshotDto } from "../bridge/types";

type Point={time:number;values:(number|null)[]};
type History={key:string;radio:Point[];rates:Point[]};
function append(rows:Point[],time:number|undefined,values:unknown[]){
  if(!time || (rows.at(-1)?.time??0)>=time)return rows;
  return [...rows.slice(-119),{time,values:values.map(x=>typeof x==="number"&&Number.isFinite(x)?x:null)}];
}
export function sample(prev:History,d:SnapshotDto):History{
  const at=d.checks?.find(x=>x.id==="AtControl");
  const key=JSON.stringify([d.snapshot.device?.epoch,d.sim_epoch]);
  const cell=at?.state==="passed"?d.snapshot.cellular:null;
  const radio=asRecord(cell?.serving_cell);
  const net=d.snapshot.network;
  const old=prev.key===key?prev:{radio:[],rates:[]};
  return {key,radio:append(old.radio,at?.finished_at,[cell?.temperature_celsius,radio?.rsrp_dbm,radio?.rsrq_db,radio?.rssi_dbm,radio?.sinr_db]),
    rates:append(old.rates,d.rates_sampled_at,[net?.down_bytes_per_sec,net?.up_bytes_per_sec])};
}
export function useHistory(data:SnapshotDto|null){
  const [history,set]=useState<History>({key:"",radio:[],rates:[]});
  useEffect(()=>{if(data)set(prev=>sample(prev,data))},[data]);
  return history;
}
function Chart({name,rows,index,unit}:{name:string;rows:Point[];index:number;unit?:string}){
  const values=rows.map(r=>r.values[index]);
  const live=values.at(-1);
  const valid=values.filter((v):v is number=>v!==null);
  const min=Math.min(...valid),max=Math.max(...valid);
  const x=(i:number)=>4+292*i/Math.max(1,rows.length-1);
  const y=(v:number)=>max===min?34:60-52*(v-min)/(max-min);
  return <article><div><strong>{name}</strong><span>{live==null?"—":unit===undefined?bytesRate(live):live+unit}</span></div>
    <svg viewBox="0 0 300 70" role="img" aria-label={name}>
      <path d="M0 8H300 M0 34H300 M0 60H300" stroke="currentColor" opacity=".13"/>
      {values.map((v,i)=>v===null?null:<g key={rows[i].time}>
        {values[i-1]!=null&&<line x1={x(i-1)} x2={x(i)} y1={y(values[i-1]!)} y2={y(v)} stroke="currentColor" strokeWidth="1.7"/>}
        <circle cx={x(i)} cy={y(v)} r={rows.length>30?1:2.5} fill="currentColor"><title>{new Date(rows[i].time).toLocaleTimeString()} · {v}</title></circle></g>)}
    </svg>
    <small>{rows.length?new Date(rows[0].time).toLocaleTimeString():"—"} · {valid.length}/{rows.length} · {rows.length?new Date(rows.at(-1)!.time).toLocaleTimeString():"—"}</small></article>;
}
export function Trends({history:h}:{history:History}){
  const {copy}=useI18n();
  return <div className="telemetry"><Chart rows={h.rates} index={0} name={copy.overview.down}/><Chart rows={h.rates} index={1} name={copy.overview.up}/><Chart rows={h.radio} index={0} name={copy.overview.temp} unit=" °C"/></div>
}
export function Radio({history:h,data}:{history:History;data:SnapshotDto}){
  const c=asRecord(data.snapshot.cellular?.serving_cell);
  return <section className="section"><h2>{"无线观测"}</h2>
    <p className="muted">{"最近 120 次 AT 查询 · 更换设备或 SIM 后清空 · 空白表示缺少读数"}</p>
    <dl className="data-list">{Object.entries({RAT:c?.rat,状态:c?.state,双工方式:c?.duplex,MCC:c?.mcc,MNC:c?.mnc,频段:c?.band,PCI:c?.pci,EARFCN:c?.earfcn,"小区 ID":typeof c?.cell_id==="number"?c.cell_id.toString(16).toUpperCase():null,TAC:c?.tac,"上行 MHz":c?.ul_mhz,"下行 MHz":c?.dl_mhz}).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{text(v,"—")}</dd></div>)}</dl>
    <div className="telemetry">{["RSRP","RSRQ","RSSI","SINR 原始值"].map((label,i)=><Chart key={label} name={label} rows={h.radio} index={i+1} unit={[" dBm"," dB"," dBm",""][i]}/>)}</div></section>
}
