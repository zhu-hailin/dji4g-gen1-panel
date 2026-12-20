import { Icon } from "./Icon";
import { useEffect, useMemo, useRef, useState } from "react";
import { bridge, errorInfo } from "../bridge";
import type { PlanDto, ToolViewDto } from "../bridge/types";
import { useI18n } from "../context";
import { actionLabel, asRecord, formatTime, tagFor, text } from "../format";
import { Badge, Button, Field, Notice, PageHead, PlanBox } from "./ui";

const READS: { id: string; zh: string; en: string; noteZh: string; noteEn: string }[] = [
  { id: "attention", zh: "通信状态", en: "Attention", noteZh: "检查模组是否响应 AT 指令", noteEn: "Check whether the modem answers AT commands" },
  { id: "manufacturer", zh: "模组制造商", en: "Manufacturer", noteZh: "读取厂商标识", noteEn: "Read vendor identity" },
  { id: "model", zh: "模组型号", en: "Model", noteZh: "读取硬件型号", noteEn: "Read hardware model" },
  { id: "revision", zh: "固件版本", en: "Firmware revision", noteZh: "读取固件修订号", noteEn: "Read firmware revision" },
  { id: "sim_state", zh: "SIM 卡状态", en: "SIM state", noteZh: "检查就绪与 PIN 状态", noteEn: "Check readiness and PIN state" },
  { id: "signal_quality", zh: "信号质量", en: "Signal quality", noteZh: "读取信号强度及质量指标", noteEn: "Read signal strength and quality" },
  { id: "operator", zh: "运营商名称", en: "Operator", noteZh: "读取当前已注册运营商", noteEn: "Read the registered operator" },
  { id: "eps_registration", zh: "EPS 网络注册", en: "EPS registration", noteZh: "检查 LTE 注册状态", noteEn: "Check LTE registration state" },
  { id: "packet_attach", zh: "分组域附着", en: "Packet attach", noteZh: "检查分组数据附着状态", noteEn: "Check packet-domain attachment" },
  { id: "pdp_contexts", zh: "PDP 上下文", en: "PDP contexts", noteZh: "读取承载配置", noteEn: "Read bearer configuration" },
  { id: "pdp_activation", zh: "PDP 激活状态", en: "PDP activation", noteZh: "检查数据承载是否激活", noteEn: "Check whether a data bearer is active" },
  { id: "pdp_addresses", zh: "PDP 地址", en: "PDP addresses", noteZh: "读取模组分配的地址", noteEn: "Read addresses assigned to the modem" },
  { id: "usb_net", zh: "USB 网络模式", en: "USB network mode", noteZh: "读取模组当前 USB 网络模式", noteEn: "Read the modem's USB network mode" },
  { id: "temperature", zh: "模组温度", en: "Temperature", noteZh: "读取模组温度报告", noteEn: "Read the modem temperature report" },
  { id: "serving_cell", zh: "服务小区", en: "Serving cell", noteZh: "读取频段与无线测量参数", noteEn: "Read band and radio measurements" },
  { id: "sms_format", zh: "短信格式", en: "SMS format", noteZh: "读取短信编码模式", noteEn: "Read message encoding mode" },
  { id: "sms_storage", zh: "短信存储", en: "SMS storage", noteZh: "读取存储与容量信息", noteEn: "Read storage and capacity information" },
];
type Pending = { plan: PlanDto; mode: "expert" | "apn" | "repair" | "general"; kind?: string; raw?: string };
type ToolField = "cid" | "apn" | "expert";
type CidIssue = "cidRequired" | "cidInvalid";

/** Keep the input constraint and request-time validation on the same bounds. */
function cidIssueOf(value: string): CidIssue | null {
  const raw = value.trim();
  if (!raw) return "cidRequired";
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 16 ? null : "cidInvalid";
}

/** The note stays in the DOM so aria-describedby always resolves to the current guidance. */
function FieldNote({ id, error, hint }: { id: string; error: string | null; hint: string }) {
  return error
    ? <small id={id} className="field-error" role="alert" style={{ color: "var(--bad)" }}>{error}</small>
    : <small id={id}>{hint}</small>;
}

export function Tools({ tools, disconnected, demo, onAction }: { tools?: ToolViewDto | null; disconnected: boolean; demo: boolean; onAction: () => Promise<boolean> }) {
  const { copy, lang } = useI18n(); const t = copy.tools;  const c = copy.common;
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<{ kind: "info" | "ok" | "warn" | "error"; text: string } | null>(null);
  const [expert, setExpert] = useState(""); const [cid, setCid] = useState("1"); const [apn, setApn] = useState("");
  const [touched, setTouched] = useState<Partial<Record<ToolField, boolean>>>({});
  const [submitted, setSubmitted] = useState<Partial<Record<ToolField, boolean>>>({});
  const [cancelState, setCancelState] = useState<{ id: string; text: string } | null>(null);
  const planRef = useRef<HTMLDivElement>(null);
  const bayRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const restoreConfirmFocus = useRef(false);
  const returnFocusTo = useRef<Pending["mode"] | null>(null);
  const focusAfterRequest = useRef<HTMLButtonElement | null>(null);
  const capsRoot = asRecord(tools?.capabilities);
  const capabilityItems = useMemo(() => {
    const rows = Array.isArray(tools?.capabilities) ? tools.capabilities : asRecord(capsRoot?.rows) ? Object.values(capsRoot!.rows as object) : [];
    return rows as unknown[];
  }, [tools?.capabilities, capsRoot]);
  const hist = Array.isArray(tools?.history) ? tools.history : asRecord(tools?.history) && Array.isArray((tools!.history as Record<string, unknown>).entries) ? (tools!.history as { entries: unknown[] }).entries : [];
  const task = asRecord(tools?.task); const activeExpert = asRecord(tools?.pending_expert);
  const expertId = text(activeExpert?.id ?? activeExpert?.plan_id); const expertCommand = text(activeExpert?.command ?? activeExpert?.line);
  const refusal = tools?.last_refusal;
  const taskActive = !!task && ["queued", "running", "cancelling"].includes(String(task?.phase ?? task?.status).toLowerCase());
  const profile = asRecord(tools?.profile);
  const working = taskActive || !!pending || !!busy;
  const cidIssue = cidIssueOf(cid);
  const cidError = touched.cid || submitted.cid ? cidIssue : null;
  const apnError = (touched.apn || submitted.apn) && !apn.trim() ? ("填写接入点名称 APN。") : null;
  const expertError = (touched.expert || submitted.expert) && !expert.trim() ? ("填写要申请的受限指令。") : null;
  const cidText = (issue: CidIssue) => issue === "cidRequired"
    ? ("填写承载标识 CID。")
    : ("CID 须为 1–16 的整数。");
  const currentPlanId = pending ? String(pending.plan.plan_id) : activeExpert && expertId !== "—" ? expertId : null;
  // Never carry a receipt for one plan over to another or to the idle state.
  useEffect(() => {
    if (!currentPlanId || cancelState?.id !== currentPlanId) setCancelState(null);
  }, [currentPlanId, cancelState]);
  useEffect(() => {
    // Keep DOM handles to the controls PlanBox already owns; no replacement controls.
    confirmRef.current = planRef.current?.querySelector<HTMLButtonElement>(".plan-expiry > button:first-child, .row.wrap > button:first-child") ?? null;
    cancelRef.current = planRef.current?.querySelector<HTMLButtonElement>(".plan-expiry > button:last-child, .row.wrap > button:last-child") ?? null;
    if (!currentPlanId || !restoreConfirmFocus.current || !busy) return;
    if (busy !== "cancelPlan" && busy !== "cancelBackend") return;
    // PlanBox disables both buttons while busy. Keep keyboard context on the named plan.
    const panel = planRef.current?.querySelector<HTMLElement>(".plan-box");
    if (panel) { panel.tabIndex = -1; panel.focus(); }
  }, [currentPlanId, busy]);
  const action = (key: string, fn: () => Promise<boolean | void>) => { void (async () => { if (busy) return; setBusy(key); setNotice(null); try { const ok = await fn(); if (ok === false) setNotice({ kind: "error", text: c.unknownError }); } catch (e) { setNotice({ kind: "error", text: errorInfo(e).message }); } finally {
    setBusy(null);
    const clicked = focusAfterRequest.current;
    if (clicked) {
      focusAfterRequest.current = null;
      window.setTimeout(() => {
        const mode = returnFocusTo.current;
        const trigger = mode && bayRef.current?.querySelector<HTMLButtonElement>(`[data-command="${mode}"] button`);
        const target = clicked.isConnected && !clicked.disabled ? clicked : trigger;
        if (target && !target.disabled) { returnFocusTo.current = null; target.focus(); }
      }, 30);
    }
  } })(); };
  const read = (id: string) => action(`read:${id}`, async () => { const r = await bridge.sendAction({ kind: "run_tool_read", id }); if (r.accepted !== true) throw r; setNotice({ kind: "info", text: t.accepted }); if (demo) await onAction(); });
  const probe = () => action("probe", async () => { const r = await bridge.sendAction({ kind: "probe_device_tools" }); if (r.accepted !== true) throw r; setNotice({ kind: "info", text: t.accepted }); if (demo) await onAction(); });
  const clear = () => action("clear", async () => { const r = await bridge.sendAction({ kind: "clear_tool_history" }); if (r.accepted !== true) throw r; if (demo) await onAction(); });
  const prepExpert = () => action("prepExpert", async () => { returnFocusTo.current = "expert"; setSubmitted(prev => ({ ...prev, expert: true })); if (!expert.trim()) throw { code: "INVALID_INPUT", message: t.expertPlaceholder }; const plan = await bridge.prepareExpertTool(expert.trim()); setPending({ plan, mode: "expert", raw: expert.trim() }); });
  const prepApn = () => action("prepApn", async () => {
    returnFocusTo.current = "apn"; setSubmitted(prev => ({ ...prev, cid: true, apn: true }));
    const issue = cidIssueOf(cid);
    if (issue || !apn.trim()) throw { code: "INVALID_INPUT", message: issue ? cidText(issue) : "CID 为 1–16 的整数，APN 必填。" };
    const plan = await bridge.prepareAction({ action: "edit_apn", cid: Number(cid.trim()), apn: apn.trim() });
    setSubmitted({});
    setPending({ plan, mode: "apn" });
  });
  const prepRepair = () => action("prepRepair", async () => { returnFocusTo.current = "repair"; const plan = await bridge.prepareAction({ action: "restart_adapter" }); setPending({ plan, mode: "repair", kind: "restart_adapter" }); });
  const confirm = () => { if (!pending) return; const p = pending; action("confirmPlan", async () => { const r = p.mode === "expert" ? await bridge.confirmExpertTool(p.plan.plan_id) : await bridge.confirmAction(p.plan.plan_id); if (r.accepted !== true) throw r; setPending(null); if (p.mode === "expert") setExpert(""); setNotice({ kind: "info", text: t.accepted }); }); };
  // cancel_plan returns only an accepted receipt. An active tool can still be cancelling,
  // and another plan can be gone already: never report either as confirmed cancelled.
  const cancel = () => { if (!pending) return; const p = pending; restoreConfirmFocus.current = true; focusAfterRequest.current = cancelRef.current; returnFocusTo.current = p.mode; action("cancelPlan", async () => {
    let receipt;
    try { receipt = await bridge.cancelPlan(p.plan.plan_id); } finally { restoreConfirmFocus.current = false; }
    if (receipt?.accepted !== true) throw { code: "CANCEL_NOT_ACCEPTED", message: "取消请求未获受理，请查看最新计划状态。" };
    setPending(null);
    setNotice({ kind: "info", text: "取消请求已受理，不表示操作已取消。" });
  }); };
  const confirmBackendPlan = () => action("confirmBackend", async () => { const r = await bridge.confirmExpertTool(expertId); if (r.accepted !== true) throw r; setNotice({ kind: "info", text: t.accepted }); });
  const cancelBackendPlan = () => action("cancelBackend", async () => {
    returnFocusTo.current = "expert";
    restoreConfirmFocus.current = true;
    focusAfterRequest.current = cancelRef.current;
    const receipt = await bridge.cancelPlan(expertId);
    if (receipt?.accepted !== true) throw { code: "CANCEL_NOT_ACCEPTED", message: "取消请求未获受理，请查看最新计划状态。" };
    const text = "取消请求已受理，待确认计划状态。";
    setCancelState({ id: expertId, text });
    restoreConfirmFocus.current = false;
    if (demo) await onAction();
  });
  const expertCancelNotice = cancelState?.id === expertId ? cancelState : null;
  return <>
    <PageHead title={t.title} actions={<Button icon={<Icon name="activity" size={15} />} variant="primary" onClick={probe} busy={busy === "probe"} disabled={!!busy || disconnected || working}>{t.probeAll}</Button>} />
    {notice && !(notice.text === t.accepted && task && !taskActive) && <Notice kind={notice.kind}>{notice.text}</Notice>}
    {task && (() => { const phase = text(task.phase ?? task.status, "unknown"); const state = tagFor("phase", phase, lang); const busyTask = phase === "running" || phase === "queued" || phase === "cancelling"; const operation = actionLabel(task.operation ?? task.kind ?? task.id, lang); return <section className="panel task-banner"><div className="panel-label"><span><Icon name="refresh" size={15} className={busyTask ? "spin" : ""} />{"工具任务"} · <strong>{operation}</strong></span><Badge tone={state.tone}>{state.label}</Badge></div>{task.total_items !== undefined && <p className="small mono">{text(task.completed_items, "0")} / {text(task.total_items)}</p>}{task.outcome !== undefined && task.outcome !== null && <p className="small">{tagFor("outcome", task.outcome, lang).label}</p>}</section>; })()}
    {refusal !== null && refusal !== undefined && <Notice kind="warn"><strong>{"上一次工具请求被拒绝"}</strong> · {text(asRecord(refusal)?.message ?? asRecord(refusal)?.reason ?? asRecord(refusal)?.code ?? refusal)}</Notice>}
    {(pending || activeExpert) && <div className="tools-command-rail" ref={planRef} data-command="confirm">
      {pending ? <PlanBox item={pending.plan} onConfirm={confirm} onCancel={cancel} confirmLabel={t.confirm} busy={!!busy} note={pending.mode === "expert" && pending.raw ? (`待执行原文：${pending.raw}`) : t.pendingHint} /> : <section className="plan-box">
        <div className="plan-head"><strong>{t.pending}</strong>{expertId !== "—" && <span className="mono">{expertId}</span>}</div>
        {expertCommand !== "—" && <code className="expert-code">{expertCommand}</code>}
        <div className="row wrap">
          <Button variant="primary" disabled={!!busy || disconnected || expertId === "—" || expertCommand === "—"} onClick={confirmBackendPlan}>{t.confirm}</Button>
          <Button variant="ghost" onClick={cancelBackendPlan} busy={busy === "cancelBackend"} disabled={!!busy || disconnected || expertId === "—"} aria-live="polite">{t.cancelPlan}</Button>
        </div>
        <p className="small muted">{t.pendingHint}</p>
        {expertCancelNotice && <p className="small muted" role="status" aria-live="polite">{expertCancelNotice.text}</p>}
      </section>}
    </div>}
    <div className="tools-layout"><div className="tools-main">
      <section className="section"><div className="section-head"><h2><Icon name="book" size={17} />{t.safeReads}</h2><Badge tone="idle"><Icon name="lock" size={11} />{t.readOnly}</Badge></div>
        <div className="read-grid">{READS.map(r => <button key={r.id} className="read-item" disabled={!!busy || disconnected || working} onClick={() => read(r.id)} aria-label={`${t.run} ${r.zh}`}><span className="read-icon"><Icon name="terminal" size={16} /></span><span className="read-copy"><strong>{r.zh}</strong><small>{r.noteZh}</small></span>{busy === `read:${r.id}` ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="play" size={13} className="read-play" />}</button>)}</div>
      </section>
      <section className="section"><div className="section-head"><h2><Icon name="clock" size={17} />{t.exec}</h2><Button variant="ghost" icon={<Icon name="delete" size={14} />} onClick={clear} busy={busy === "clear"} disabled={!!busy || disconnected || working}>{t.clearHistory}</Button></div>
        {hist.length === 0 ? <div className="empty compact-empty"><Icon name="clock" size={23} /><span>{t.emptyHistory}</span></div> : <div className="table-wrap"><table className="data-table"><thead><tr><th>{t.capability}</th><th>{t.status}</th><th>{t.duration}</th></tr></thead><tbody>{hist.slice(-30).reverse().map((raw, i) => { const h = asRecord(raw) ?? {}; const tag = tagFor("outcome", h.outcome ?? h.status, lang); const label = asRecord(h.operation)?.id ?? h.operation ?? h.kind; const operationText = typeof label === "string" ? ((READS.find(x => x.id.toLowerCase() === label.toLowerCase())?.zh) ?? label) : text(label); return <tr key={text(h.id, String(i))}><td><strong>{operationText}</strong>{Array.isArray(h.transcript)&&h.transcript.length>0&&<details><summary>{"查看设备响应"}</summary><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxWidth:380}}>{h.transcript.join("\n")}{h.truncated?" …":""}</pre></details>}<small className="mono">{formatTime(h.finished_at ?? h.started_at ?? h.at, lang)}</small></td><td><Badge tone={tag.tone}>{tag.label}</Badge></td><td className="mono">{h.duration_ms != null ? `${text(h.duration_ms)} ms` : "—"}</td></tr>; })}</tbody></table></div>}
      </section>
    </div><aside className="tools-side">{profile && <section className="section"><h2>{"设备读数"}</h2><dl className="data-list">{[["USB",profile.usb_net],["OEM",profile.manufacturer],["型号",profile.model],["固件",profile.revision]].map(([k,v])=><div key={String(k)}><dt>{String(k)}</dt><dd>{text(v,"—")}</dd></div>)}{Array.isArray(profile.temperature) && profile.temperature.map((r,i)=><div key={i}><dt>{text(r.name)}</dt><dd>{text(r.celsius)} °C</dd></div>)}{Array.isArray(profile.pdp_contexts) && profile.pdp_contexts.map(r=><div key={r.cid}><dt>CID {r.cid}</dt><dd>{r.active==null?"—":r.active?("已激活"):("未激活")} · APN {text(r.apn,"—")}</dd></div>)}</dl></section>}<section className="section tools-contour" aria-label={t.summary}><div className="section-head"><h2><Icon name="shieldCheck" size={17} />{t.summary}</h2></div>{capabilityItems.length === 0 ? <div className="empty compact-empty"><Icon name="warning" size={22} /><span>{t.noCapabilities}</span></div> : <dl className="data-list compact">{capabilityItems.slice(0, 20).map((raw, i) => { const row = asRecord(raw) ?? {}; const id = text(row.id ?? raw, String(i)); const def = READS.find(x => x.id.toLowerCase() === id.toLowerCase()); const state = tagFor("capability", row.status, lang); return <div key={id + i}><dt>{def ? (def.zh) : id.replace(/_/g, " ")}</dt><dd>{row.status !== undefined ? <Badge tone={state.tone}>{state.label}</Badge> : row.outcome !== undefined ? <Badge tone={tagFor("outcome", row.outcome, lang).tone}>{tagFor("outcome", row.outcome, lang).label}</Badge> : row.value !== undefined && row.value !== null ? <span className="mono">{text(row.value)}</span> : <span className="mono">{id}</span>}</dd></div>; })}</dl>}</section>
      <div className="tools-command-bay" ref={bayRef} data-coaxial="commands" data-control="controlled" role="group" aria-label={"受控命令区"}>
        <section className="section tools-plan" data-command="apn">
          <div className="section-head"><h2><Icon name="wrench" size={17} />{t.editApn}</h2></div>
          <div className="form-grid two">
            <Field label={t.CID} htmlFor="apn-cid"><input id="apn-cid" type="number" inputMode="numeric" min={1} max={16} step={1} required value={cid} onChange={e => setCid(e.target.value)} onBlur={() => setTouched(prev => ({ ...prev, cid: true }))} aria-invalid={!!cidError} aria-describedby={cidError ? "apn-cid-help apn-cid-error" : "apn-cid-help"} disabled={!!busy || disconnected} /><FieldNote id="apn-cid-help" error={null} hint={"1–16 的整数。"} />{cidError && <FieldNote id="apn-cid-error" error={cidText(cidError)} hint="" />}</Field>
            <Field label={t.apn} htmlFor="apn-value"><input id="apn-value" autoCapitalize="none" spellCheck={false} placeholder="cmnet" required value={apn} onChange={e => setApn(e.target.value)} onBlur={() => setTouched(prev => ({ ...prev, apn: true }))} aria-invalid={!!apnError} aria-describedby={apnError ? "apn-value-error" : undefined} disabled={!!busy || disconnected} />{apnError && <FieldNote id="apn-value-error" error={apnError} hint="" />}</Field>
          </div>
          <Button icon={<Icon name="shieldCheck" size={15} />} onClick={prepApn} busy={busy === "prepApn"} disabled={!!busy || disconnected || taskActive}>{t.prepareApn}</Button>
        </section>
        <section className="section tools-plan" data-command="restart"><div className="section-head"><h2><Icon name="plug" size={17} />{t.restartAdapter}</h2></div><Button icon={<Icon name="refresh" size={15} />} onClick={prepRepair} busy={busy === "prepRepair"} disabled={!!busy || disconnected || taskActive}>{t.requestRepair}</Button></section>
        <section className="section tools-plan" data-command="expert"><div className="section-head"><h2><Icon name="command" size={17} />{t.expert}</h2><Badge tone="warn"><Icon name="shieldAlert" size={11} />{"需确认"}</Badge></div><Field label={t.expertLabel} htmlFor="expert-line"><input id="expert-line" className="mono" autoComplete="off" spellCheck={false} placeholder={t.expertPlaceholder} required value={expert} onChange={e => setExpert(e.target.value)} onBlur={() => setTouched(prev => ({ ...prev, expert: true }))} aria-invalid={!!expertError} aria-describedby={expertError ? "expert-line-error" : undefined} disabled={!!busy || disconnected} />{expertError && <FieldNote id="expert-line-error" error={expertError} hint="" />}</Field><Button icon={<Icon name="command" size={15} />} onClick={prepExpert} busy={busy === "prepExpert"} disabled={!!busy || disconnected || taskActive}>{t.prepareExpert}</Button></section>
      </div>
    </aside></div>
  </>;
}
