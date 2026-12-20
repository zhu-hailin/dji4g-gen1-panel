import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "../bridge/native";
import { Button, Notice } from "./ui";

interface ArchiveInfo {
  status:string; enabled:boolean; busy:boolean; count:number;
  rows:{sender:string;body:string;time?:string;captured:number;context:string;incomplete:boolean}[];
}
export function Archive(){
  const [data,set]=useState<ArchiveInfo>();
  const [error,fail]=useState("");
  const [query,search]=useState("");
  const [show,view]=useState(false);
  async function load(enabled?:boolean){
    try {set(await invoke<ArchiveInfo>("archive_status",{enabled,includeRows:show}));fail("")}
    catch(e){fail(String(e))}
  }
  useEffect(()=>{void load()},[show]);
  useEffect(()=>{if(data?.busy){const t=setTimeout(()=>void load(),500);return()=>clearTimeout(t)}},[data]);
  return <section className="section">
    <div className="extra-controls">
      <label><input type="checkbox" checked={!!data?.enabled} disabled={!data||data.busy} onChange={e=>void load(e.target.checked)}/>
      {"保存来信到本机加密历史（90 天，最多 5000 条）"}</label>
      <Button onClick={()=>view(!show)}>{show?("收起"):("查看")} ({data?.count??"—"})</Button>
      <Button disabled={!data?.count||data.busy} onClick={async()=>{
        if(!window.confirm("导出的明文文件包含号码和短信正文，继续吗？"))return;
        try{if(await invoke("archive_export"))await load()}catch(e){fail(String(e))}
      }}>{"导出明文"}</Button>
      <Button disabled={!data?.count||data.busy} onClick={async()=>{
        if(!confirm("清空本地加密历史？此操作无法恢复，不影响模组短信。"))return;
        try{await invoke("archive_clear");await load()}catch(e){fail(String(e))}
      }}>{"清空本地历史"}</Button>
      <span>{data?.status}</span>
    </div>
    {error&&<Notice kind="error">{error}</Notice>}
    {show&&<div style={{maxHeight:300,overflow:"auto"}}><input placeholder={"搜索历史"} value={query} onChange={e=>search(e.target.value)}/>
      {data?.rows.filter(r=>(r.sender+" "+r.body).includes(query)).map((r,i)=><p key={i}><strong>{r.sender}</strong> · {r.context} · {r.time||new Date(r.captured*1000).toLocaleString()} {r.incomplete?"⚠":""}<br/>{r.body}</p>)}</div>}
  </section>
}

const updateDetails:Record<string,string>={NotChecked:"尚未检查",Checking:"正在检查",UpToDate:"已是最新版本",Available:"有新版本",Failed:"检查失败",Release:"无法读取版本信息",Assets:"更新文件不完整",Source:"更新来源不受信任",Checksum:"校验码异常",Network:"网络异常",Download:"下载失败",Integrity:"文件校验失败",Updater:"更新器异常",Unsupported:"当前环境不支持更新",Startup:"启动失败"};
type Update={phase:string;detail:string;portable:boolean};
export function PortableUpdates(){
  const [state,set]=useState<Update>();
  const [error,fail]=useState("");
  async function request(action="status"){
    try{set(await invoke<Update>("update_control",{action}));fail("")}catch(e){fail(String(e))}
  }
  useEffect(()=>{
    if(!isTauriRuntime())return;
    void request();const timer=setInterval(()=>void request(),2000);
    return()=>clearInterval(timer)
  },[]);
  if(!state&&!error)return null;
  const labels:Record<string,string>={idle:"后台检查",checking:"正在检查",available:"可用更新",downloading:"下载中",verifying:"校验中",ready:"校验完成",installing:"正在安装",failed:"更新失败"};
  return <section className="section"><h2>{"便携包更新"}</h2>
    <p>{state && (labels[state.phase])} {state && (updateDetails[state.detail] ?? state.detail)}</p>
    {error&&<Notice kind="error">{error}</Notice>}
    {!state?.portable&&<p className="muted">{"开发版不支持原位安装，需使用匹配的正式便携包。"}</p>}
    {state?.phase==="available"&&<Button onClick={()=>void request("download")}>{"下载并校验"}</Button>}
    {state?.phase==="ready"&&state.portable&&<Button onClick={()=>{if(confirm("安装官方便携包并重启？发布包可能包含旧版界面。"))void request("install")}}>{"安装并重启"}</Button>}
    <div className="extra-controls"><Button onClick={()=>void invoke("open_official",{site:"project"}).catch(e=>fail(String(e)))}>GitHub</Button>
    <Button onClick={()=>{if(confirm("完全退出面板？"))void invoke("quit_panel")}}>{"退出面板"}</Button></div>
    {state?.phase==="failed"&&<Button onClick={()=>void request("check")}>{"重试"}</Button>}
  </section>
}

export function Guide({connected,registered,diagnose}:{connected:boolean;registered:boolean;diagnose:()=>void}){
  const [open,show]=useState(false);
  const [note,info]=useState("");
  const [busy,lock]=useState(false);
  async function guide(finish:boolean){
    try{show(!(await invoke<boolean>("guide",{finish})))}catch(e){info(String(e))}
  }
  useEffect(()=>{if(isTauriRuntime())void guide(false)},[]);
  async function driver(install:boolean){
    if(install&&!confirm("退出面板并启动官方驱动安装助手？"))return;
    lock(true);
    try{await invoke("driver_setup",{install});info("驱动助手检查通过")}catch(e){info(String(e))}finally{lock(false)}
  }
  return <section className="section"><details open={open} onToggle={e=>show(e.currentTarget.open)}>
    <summary>{"首次连接与驱动检查"}</summary>
    <ol><li>{"插入 SIM 卡并使用 USB 数据线连接模组"} · {connected?"✓":"—"}</li>
    <li>{"确认 SIM 和蜂窝注册"} · {registered?"✓":"—"}</li>
    <li>{"检查模组通路和电脑默认路由。只有驱动缺失时才需安装。"}</li></ol>
    <div className="extra-controls"><Button onClick={diagnose}>{"前往诊断"}</Button>
    <Button disabled={busy} onClick={()=>void driver(false)}>{"检查驱动"}</Button>
    <Button disabled={busy} onClick={()=>void driver(true)}>{"安装驱动"}</Button>
    <Button onClick={()=>void guide(true)}>{"完成引导"}</Button></div>
    {note&&<p>{note}</p>}
  </details></section>
}
