import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { bridge,errorInfo } from "../bridge";
import type { PlanDto,SnapshotDto } from "../bridge/types";
import { asRecord,text,actionLabel } from "../format";
import { useI18n } from "../context";
import { Button, Notice,PlanBox } from "./ui";

const names:Record<string,string>={UsbDevice:"USB 设备",AtControl:"AT 通信",Cellular:"蜂窝注册",WindowsAdapter:"网卡",BoundRoute:"模组路由",BoundPublic:"公网",BoundDns:"域名解析",SystemRoute:"系统路由",Hotspot:"热点"};
const labels:Record<string,string>={passed:"通过",failed:"失败",unavailable:"不可用",expired:"已过期",running:"检查中",unexecuted:"未执行"};
const statuses:Record<string,string>={
  NotChecked:"尚未检查",Checking:"检查中",Ready:"检查完成",Preparing:"准备中",AwaitingConfirmation:"等待确认",Applying:"应用中",AwaitingRestart:"等待重启",Restoring:"恢复中",Failed:"失败",
  NoKnownProblem:"未发现已知问题",MissingBoundInterface:"绑定网卡不存在",BoundInterfaceDown:"绑定网卡未连接",BindingAmbiguous:"绑定不明确",EvidenceIncomplete:"信息不完整",
  Queued:"排队中",Running:"执行中",Finished:"已完成",Stale:"已过期",Inconclusive:"无法判断",Usable:"连接可用",DeviceMissing:"未找到设备",AdapterIssue:"网卡异常",AddressRouteIssue:"地址或路由异常",LinkDown:"链路断开",BoundRouteIssue:"模组路由异常",PublicProbeFailed:"公网探测失败",DnsIssue:"域名解析异常",
  "hotspot:source_profile_ambiguous":"无法唯一确定热点来源","hotspot:source_profile_unavailable":"未找到热点来源"
};
function status(value:unknown){const raw=text(value,""); return statuses[raw]??raw}
const fixes:[string,string,Record<string,unknown>?][]=[
  ["更新 DHCP","renew_dhcp"],
  ["恢复自动 DNS","apply_dns_profile",{target:"automatic"}],
  ["重启网卡","restart_adapter"],
  ["重新枚举设备","reenumerate_device"],
  ["重启模组","restart_module"],
  ["开启热点","toggle_hotspot",{enabled:true}],
  ["关闭热点","toggle_hotspot",{enabled:false}],
  ["切换 DJI NDIS","set_usb_network_profile",{profile:"dji_ndis"}],
  ["切换 ECM","set_usb_network_profile",{profile:"ecm"}]
];
export function Checks({data,disconnected}:{data:SnapshotDto;disconnected:boolean}){
  const {lang,copy}=useI18n();
  const [plan,set]=useState<PlanDto>();
  const [pending,lock]=useState(false);
  const [error,fail]=useState("");
  const [message,info]=useState("");
  const [dns,change]=useState("");
  async function request(request?:Record<string,unknown>,confirm=false){
    if(pending)return;
    lock(true);fail("");info("");
    try{
      if(request)set(await bridge.prepareAction(request));
      else if(plan){
        const result=await (confirm?bridge.confirmAction(plan.plan_id):bridge.cancelPlan(plan.plan_id));
        if(!result.accepted)throw new Error(copy.common.unknownError);
        set(undefined);
        info(confirm?("已提交，等待设备复检"):copy.actions.cancel);
      }
    }catch(e){fail(errorInfo(e).message);if(!request)set(undefined)}
    finally{lock(false)}
  }
  const host=data.host_network,op=data.operation,check=data.module_network_check;
  const preview=asRecord(host?.preview);
  async function proxy(action:string,id:unknown){
    if(!id||pending)return;
    lock(true);fail("");
    try{await invoke("proxy_action",{action,id})}catch(e){fail(String(e))}finally{lock(false)}
  }
  return <section className="section">
    <h2>{"逐项检查与修复"}</h2>
    <dl className="data-list">{data.checks?.map(c=>{
      const [key,...detail]=c.state.split(":");
      return <div key={c.id}><dt>{names[c.id]??c.id}</dt><dd style={{color:key==="failed"?"var(--bad)":undefined}}>
        {labels[key]??key} {detail.join(":")==="hotspot:source_profile_ambiguous"?" · 无法唯一确定热点来源":status(detail.join(":"))}
        {c.finished_at&&<small> · {new Date(c.finished_at).toLocaleTimeString()}</small>}</dd></div>
    })}</dl>
    {host&&<p>{"主机网络"} · {status(host.phase)} {status(host.finding)} {status(host.error_code)}</p>}
    {host?.finding==="MissingBoundInterface" && !preview && <Button disabled={pending||disconnected} onClick={()=>void proxy("prepare",host.finding_id)}>{"预览代理修复"}</Button>}
    {preview && <PlanBox item={{plan_id:String(preview.plan_id),expires_in_secs:Number(preview.expires_in_secs),summary:("修复代理绑定 ")+text(preview.interface)}} busy={pending} danger confirmLabel={copy.actions.confirm} onCancel={()=>void proxy("cancel",preview.plan_id)} onConfirm={()=>void proxy("confirm",preview.plan_id)}/>}
    {host?.backup_id!=null && <Button disabled={pending||disconnected} onClick={()=>{if(confirm("恢复代理配置备份？"))void proxy("restore",host.backup_id)}}>{"恢复备份"}</Button>}
    {check&&<p>{"模组检查"} · {status(check.phase)} {status(check.verdict)}</p>}
    <details><summary>{"连接修复与维护"}</summary>
      <p>{"先检查 USB 驱动和 SIM 注册，再检查网卡、地址、DNS。维护可能断网，申请后需再次确认。"}</p>
      <div className="extra-controls">{fixes.map(([cn,action,params])=><Button key={cn} disabled={pending||disconnected||!!plan} onClick={()=>void request({action,...params})}>{cn}</Button>)}
      <input placeholder="DNS · IP, IP" value={dns} onChange={e=>change(e.target.value)}/>
      <Button disabled={pending||disconnected||!!plan||!dns.trim()} onClick={()=>void request({action:"apply_dns_profile",target:dns.trim()})}>{"自定义 DNS"}</Button></div>
    </details>
    {plan&&<PlanBox item={plan} busy={pending} danger confirmLabel={copy.actions.confirm} onCancel={()=>void request()} onConfirm={()=>void request(undefined,true)}/>}
    {error&&<Notice kind="error">{error}</Notice>}
    {message&&<Notice kind="info">{message}</Notice>}
    {op&&<p>{actionLabel(op.action,lang)} · {status(op.state)}</p>}
    {data.feedback&&<p>{data.feedback.message}</p>}
  </section>
}
