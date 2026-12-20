import { invoke } from "@tauri-apps/api/core";
import { Archive } from "./Desktop";
import { Icon } from "./Icon";
import { useEffect, useMemo, useRef, useState } from "react";
import { bridge, errorInfo } from "../bridge";
import type { PlanDto, ReceiptDto, SmsItemDto, SmsViewDto } from "../bridge/types";
import { useI18n } from "../context";
import { asRecord, formatTime, tagFor, text } from "../format";
import { Badge, Button, Notice, PageHead, PlanBox } from "./ui";

type Pending = { plan: PlanDto; mode: "send" | "delete" };
/** Native phases are lowercase; the read phase serializes as an externally tagged enum. */
function phaseKey(raw: unknown): string {
  if (typeof raw === "string") return raw;
  const record = asRecord(raw); return record ? (Object.keys(record)[0] ?? "") : "";
}
/** Backend owns the plan lifecycle and device results. This component never asserts delivery or deletion. */
export function Sms({ sms, disconnected, demo, balance=false }: { balance?:boolean; sms?: SmsViewDto | null; disconnected: boolean; demo: boolean; onAction: () => Promise<boolean> }) {
  const { copy, lang } = useI18n(); const t = copy.sms;
  const messages = useMemo(() => sms?.messages ?? [], [sms?.messages]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState(""); const [filter, setFilter] = useState<"all" | "incoming" | "outgoing" | "unread" | "incomplete">("all");
  const [compose, setCompose] = useState(false); const [recipient, setRecipient] = useState(""); const [body, setBody] = useState("");
  const [pending, setPending] = useState<Pending | null>(null); const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "info" | "ok" | "warn" | "error"; text: string } | null>(null);
  const [copied, setCopied] = useState(false); const [copyFailed, setCopyFailed] = useState(false);
  const copyAttempt = useRef(0);
  const readerRef = useRef<HTMLElement>(null);
  const recipientRef = useRef<HTMLInputElement>(null);
  const editorWasOpen = useRef(false);
  const planWasOpen = useRef(false);
  if (pending) planWasOpen.current = true;
  const selected = messages.find(m => m.id === selectedId) ?? null;
  const report = sms?.send_report ?? null;
  // A send is asynchronous and returned IDs are opaque. Remember which rows existed when the
  // backend accepted it, and only consider outgoing rows from the same transport/native runtime.
  const [awaiting, setAwaiting] = useState<{ demo: boolean; previous: Set<string>; planId: string } | null>(null);
  // Select the backend-emitted outgoing message when it arrives, without predicting delivery.
  const messagesAtAccept = useRef(messages);
  messagesAtAccept.current = messages;
  useEffect(() => {
    if (!awaiting) return;
    if (awaiting.demo !== demo) { setAwaiting(null); return; }
    // Native reports use a backend request id, not our plan id, so they cannot identify the
    // storage row here. Wait for the first new outgoing row on this transport; a sent
    // notification is not proof of delivery, and a pre-existing row can never satisfy the wait.
    const arrived = messages.filter(m => m.direction === "outgoing" && !awaiting.previous.has(m.id)
      && (demo ? m.id.startsWith("demo-out-") : !m.id.startsWith("demo-")));
    if (arrived.length > 0) { setSelectedId(arrived[0].id); setQuery(""); setFilter("all"); setAwaiting(null); }
  }, [awaiting, demo, messages]);
  // A transport change must never carry a stale selection, pending draft, or expiry across to
  // another runtime. The app is normally one transport per page; tests exercise both modes.
  useEffect(() => { setSelectedId(null); setPending(null); setAwaiting(null); }, [demo]);
  // New prop revisions may add a keyed row; keep selection only while the same message identity exists.
  useEffect(() => { if (selectedId !== null && !messages.some(m => m.id === selectedId) && !awaiting) setSelectedId(null); }, [messages, selectedId, awaiting]);
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(timer); }, [copied]);
  useEffect(() => { copyAttempt.current += 1; setCopied(false); setCopyFailed(false); }, [selectedId, demo]);
  // Opening the editor is an explicit action: put the caret in the recipient field. Closing it
  // does not discard selectedId or the draft, so returning to the reader restores the same message.
  useEffect(() => {
    if (compose && !editorWasOpen.current) recipientRef.current?.focus({ preventScroll: true });
    editorWasOpen.current = compose;
  }, [compose]);
  // A successful confirm or cancel removes the focused plan button. Return keyboard/screen-reader
  // focus to the persistent reading pane, never to another action that could submit anything.
  useEffect(() => {
    if (pending || !planWasOpen.current) return;
    planWasOpen.current = false;
    const reader = readerRef.current;
    if (!reader) return;
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement && active.isConnected) return;
    reader.focus({ preventScroll: true });
  }, [pending]);
  const visible = useMemo(() => messages.filter(m => (selectedId !== null && m.id === selectedId) || ((filter === "all" || m.direction === filter || (filter === "unread" && m.direction === "incoming" && m.read === false) || (filter === "incomplete" && m.incomplete)) && (!query.trim() || `${m.sender} ${m.body}`.toLowerCase().includes(query.trim().toLowerCase())))).slice().sort((a, b) => (Date.parse(b.timestamp ?? "") || 0) - (Date.parse(a.timestamp ?? "") || 0)), [messages, filter, query, selectedId]);
  const copyMessage = async (message: SmsItemDto) => {
    const attempt = ++copyAttempt.current;
    setCopied(false); setCopyFailed(false);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("CLIPBOARD_UNAVAILABLE");
      await navigator.clipboard.writeText(message.body);
      if (copyAttempt.current === attempt) setCopied(true);
    } catch {
      if (copyAttempt.current === attempt) setCopyFailed(true);
    }
  };
  const run = async (key: string, request: () => Promise<ReceiptDto | void>) => {
    if (busy) return;
    setBusy(key); setNotice(null);
    try {
      const result = await request();
      if (result && result.accepted !== true) throw { code: "NOT_ACCEPTED", message: copy.common.unknownError };
    } catch (e) { setNotice({ kind: "error", text: errorInfo(e).message }); }
    finally { setBusy(null); }
  };
  const prepareSend = () => {
    if (!recipient.trim() || !body.trim()) { setNotice({ kind: "error", text: t.requireBoth }); return; }
    void run("prepareSend", async () => { const plan = await bridge.prepareSmsSend(recipient.trim(), body); setPending({ plan, mode: "send" }); setNotice(null); });
  };
  const prepareDelete = (m: SmsItemDto) => {
    if (!m.delete_ready || disconnected) return;
    void run("prepareDelete", async () => { const plan = await bridge.prepareSmsDelete(m.storage, m.index); setPending({ plan, mode: "delete" }); setNotice(null); });
  };
  const confirmPlan = () => {
    if (!pending) return;
    const p = pending;
    void run("confirm", async () => {
      setPending(null);
      const result = p.mode === "send" ? await bridge.confirmSmsSend(p.plan.plan_id) : await bridge.confirmSmsDelete(p.plan.plan_id);
      if (result.accepted !== true) throw { code: "NOT_ACCEPTED", message: copy.common.unknownError };
      if (p.mode === "delete") setSelectedId(null);
      if (p.mode === "send") { keep({recipient,body,previous:report?.request_id}); setRecipient(""); setBody(""); setCompose(false); setSelectedId(null); setFilter("all"); setQuery(""); setAwaiting({ demo, previous: new Set(messagesAtAccept.current.map(m => m.id)), planId: p.plan.plan_id }); }
      setNotice({ kind: "info", text: p.mode === "send" ? t.sendingQueued : t.deleteQueued });
    });
  };
  const cancelPlan = () => {
    if (!pending) return; const p = pending;
    void run("cancel", async () => { await bridge.cancelPlan(p.plan.plan_id); setPending(null); setNotice({ kind: "info", text: t.cancelled }); });
  };
  const inbox = asRecord(sms?.inbox);
  const inboxCount = typeof inbox?.message_count === "number" ? inbox.message_count : messages.length;
  const unreadCount = typeof inbox?.unread_count === "number" ? inbox.unread_count : messages.filter(m => m.direction === "incoming" && !m.read).length;
  const lastSynced = inbox?.last_synced_at;
  const syncBusy = !!sms?.pending_refresh || !!sms?.send_busy || !!sms?.busy || sms?.read_phase != null;
  const [storage,setStorage] = useState("");
  useEffect(()=>{if(sms?.inbox?.last_synced_storage)setStorage(sms.inbox.last_synced_storage)},[sms?.inbox?.last_synced_storage,sms?.inbox?.last_synced_at]);
  const [history,setHistory] = useState(false);

  const [draft,keep]=useState<{recipient:string;body:string;previous:unknown}|null>(null);
  useEffect(()=>{
    if(!draft || !report || report.request_id===draft.previous || report.active || !report.result)return;
    if(report.result==="submitted")keep(null);
    else if(report.result==="failed"||report.result==="unknown"){
      setAwaiting(null);
      setNotice({kind:"warn",text:"草稿已保留。结果未知时请核实后再重试。"});
    }
  },[report?.request_id,report?.active,report?.result,draft]);
  const search=useRef<HTMLInputElement>(null);

  const blocked=!!busy || disconnected || syncBusy || !!pending || sms?.can_sync===false;
  const refresh = (next="") => run("refresh", () => {lastRequest.current=Date.now();return bridge.sendAction(next ? {kind:"sms_read_storage", storage:next} : {kind:"sms_refresh"})});
  const synchronize=useRef(refresh);
  synchronize.current=refresh;
  const paused=blocked || compose || history || !sms?.can_sync || !!awaiting;
  const pauseRef=useRef(paused);
  pauseRef.current=paused;
  const lastRequest=useRef(0);
  useEffect(()=>{
    if(!sms?.can_sync) return;
    function tick(){
      if(pauseRef.current || document.hidden || Date.now()-lastRequest.current<15000) return;
      lastRequest.current=Date.now();
      void synchronize.current();
    }
    const start=window.setTimeout(tick,100);
    const timer=window.setInterval(tick,1000);
    return ()=>{clearTimeout(start);clearInterval(timer)};
  },[sms?.can_sync]);
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{if(e.ctrlKey&&e.key.toLowerCase()==="f"){e.preventDefault();search.current?.focus()}};
    window.addEventListener("keydown",key);return ()=>window.removeEventListener("keydown",key)
  },[]);
  useEffect(()=>{
    if(!awaiting)return;
    const id=setTimeout(()=>{setAwaiting(null);setNotice({kind:"warn",text:"尚未收到最终回执，请核实后再操作。"})},90000);
    return()=>clearTimeout(id)
  },[awaiting]);
  const readPhase = phaseKey(sms?.read_phase);
  const del = sms?.delete_report ?? null;
  const readReport = asRecord(sms?.read_report);
  const failure = asRecord(report?.failure);
  const sendTag = tagFor("outcome", report?.result ?? report?.phase, lang);
  const readTag = tagFor("phase", readPhase, lang);
  const reportNote = (value: unknown) => value !== null && value !== undefined && value !== "" ? text(value) : null;
  const deliveryCode = report?.result === "failed" ? [reportNote(failure?.code), reportNote(failure?.cms_code), reportNote(failure?.cme_code), reportNote(failure?.os_code)].filter(Boolean).join(" / ") : "";
  const awaitingOnThisTransport = awaiting !== null && awaiting.demo === demo;
  const hasStatus = !!(report || del || readReport || sms?.failure || readPhase);
  return <>
    <PageHead title={t.title} actions={<><Button icon={<Icon name="edit" size={15} />} onClick={() => { setCompose(v => !v); setNotice(null); }} disabled={!!pending || !!sms?.send_busy || !!awaiting || sms?.can_sync===false} aria-expanded={compose} aria-controls="sms-editor">{t.compose}</Button><Button icon={<Icon name="refresh" size={15} className={busy === "refresh" ? "spin" : ""} />} onClick={() => void refresh()} disabled={blocked || compose} busy={busy === "refresh"}>{t.sync}</Button></>} />
    <div className="extra-controls">
      <select aria-label={"短信存储"} value={storage} disabled={blocked||compose} onChange={e=>{const next=e.target.value;setStorage(next);lastRequest.current=Date.now();void refresh(next)}}>
        <option value="">{"当前存储"}</option><option value="SM">SIM (SM)</option><option value="ME">{"模组"} (ME)</option>
      </select>
      {sms?.read_phase!=null && <Button onClick={()=>void run("cancelRead",()=>bridge.sendAction({kind:"sms_cancel_read"}))}>{"取消读取"}</Button>}
      <select autoFocus={balance} value="" aria-label={"查询话费"} disabled={blocked||compose||!!body||!!recipient||!!draft||!!awaiting} onChange={e=>{const [num,code]=e.target.value.split("/");if(num&&code){setRecipient(num);setBody(code);setCompose(true)}}}>
        <option value="">{"查询话费 · 草稿"}</option>
        <option value="10086/YE">移动 10086 · YE</option><option value="10010/CXYE">联通 10010 · CXYE</option><option value="10001/102">电信 10001 · 102</option>
      </select>
      <Button onClick={()=>void invoke("open_official",{site:"cbn"}).catch(e=>setNotice({kind:"error",text:String(e)}))}>{"广电营业厅"}</Button>
      {draft && !compose && !report?.active && <Button disabled={blocked} onClick={()=>{setRecipient(draft.recipient);setBody(draft.body);setCompose(true);keep(null)}}>{"继续草稿"}</Button>}
      <Button onClick={()=>setHistory(!history)}>{"本地历史"}</Button>
      <span className="muted">{sms?.can_sync===false?("当前设备不可读写"):compose?("编辑中，暂停同步"):sms?.failure?("同步失败，显示缓存"):lastSynced?String(inbox?.last_synced_storage??""):("尚未完成同步")}</span>
    </div>
    {history && <Archive/>}
    <div className="sms-summary"><span><Icon name="inbox" size={14} />{t.inbox}<strong className="mono">{inboxCount}</strong></span><span>{t.unread}<strong className="mono">{unreadCount}</strong></span>{(sms?.pending_refresh || syncBusy) && <Badge tone="idle">{t.syncing}</Badge>}{lastSynced !== undefined && lastSynced !== null && lastSynced !== "" && <span className="small muted">{"上次同步"} {formatTime(lastSynced, lang)}</span>}</div>
    {notice && <Notice kind={notice.kind}>{notice.text}</Notice>}
    {pending && <PlanBox item={pending.plan} onConfirm={confirmPlan} onCancel={cancelPlan} confirmLabel={pending.mode === "send" ? t.confirmSend : t.confirmDelete} busy={!!busy} danger={pending.mode === "delete"} note={pending.mode === "delete" ? t.deleteWarn : t.sendHint} />}
    <div className="sms-layout">
      <section className="panel sms-list" aria-label={t.inbox}>
        <div className="sms-toolbar"><div className="search"><Icon name="search" size={15} aria-hidden="true" /><input ref={search} onKeyDown={e=>{if(e.key==="Escape")setQuery("")}} aria-label={t.search} placeholder={t.search} value={query} onChange={e => {setSelectedId(null);setQuery(e.target.value)}} /></div><div className="segmented" role="group" aria-label={t.inbox}>{([["all", t.filterAll], ["incoming", t.filterIn], ["outgoing", t.filterOut],["unread",t.unread],["incomplete","缺片"]] as const).map(([id, label]) => <button key={id} aria-pressed={filter === id} onClick={() => {setSelectedId(null);setFilter(id)}}>{label}</button>)}</div></div>
        {visible.length === 0 ? <div className="empty"><Icon name="message" size={23} /><strong>{t.noMessages}</strong><span>{t.noMessagesHint}</span></div> : <ul className="message-list">{visible.map(m => <li key={m.id}><button className={`message-item ${m.id === selected?.id ? "selected" : ""} ${!m.read ? "unread" : ""}`} onClick={() => setSelectedId(m.id)} aria-current={m.id === selected?.id ? "true" : undefined}><span className={`direction-icon ${m.direction}`}>{m.direction === "incoming" ? <Icon name="incoming" size={17} /> : <Icon name="outgoing" size={17} />}</span><span className="message-main"><span className="message-top"><strong>{m.direction === "incoming" ? m.sender : `${t.from} ${m.sender}`}</strong><time className="mono" dateTime={m.timestamp ?? undefined}>{formatTime(m.timestamp, lang)}</time></span><span className="message-preview">{m.body}</span><span className="message-meta"><span>{m.storage}-{m.index}</span>{m.fragments > 1 && <span>{m.fragments} ×</span>}{m.read === undefined && <span>{"已读状态未知"}</span>}{!m.read && m.direction === "incoming" && <span className="unread-dot" aria-label={t.unread} />}</span></span></button></li>)}</ul>}
      </section>
      <section ref={readerRef} tabIndex={-1} className={`panel sms-detail ${compose ? "is-composing" : ""}`} aria-label={compose ? t.title : selected ? selected.sender : t.choose}>
        {awaitingOnThisTransport && <div className="sms-staging" role="note"><Icon name="clock" size={14} aria-hidden="true" /><span><strong>{"发送暂存日志"}</strong>{" · "}{"请求已受理，等待同一传输返回新的已发送记录。"}</span></div>}
        {compose && <section id="sms-editor" className="sms-editor compose-panel" aria-label={t.compose}>
          <div className="compose-row">
            <div className="field"><label htmlFor="sms-to">{t.toLabel}</label><input ref={recipientRef} id="sms-to" inputMode="tel" autoComplete="off" placeholder={t.toPlaceholder} value={recipient} onChange={e => setRecipient(e.target.value)} maxLength={32} disabled={!!busy||!!pending} /></div>
            <div className="field grow"><label htmlFor="sms-body">{t.bodyLabel}</label><textarea id="sms-body" rows={3} placeholder={t.bodyPlaceholder} value={body} onChange={e => setBody(e.target.value)} maxLength={70} disabled={!!busy||!!pending} /></div>
            <Button variant="primary" icon={<Icon name="send" size={15} />} onClick={prepareSend} busy={busy === "prepareSend"} disabled={blocked || !recipient.trim() || !body.trim() || /[\uD800-\uDFFF]/.test(body)}>{t.sendPlan}</Button>
          </div>
          <div className="compose-foot"><span className="mono"><span>{body.length} {t.chars}</span> / 70 · {"不支持 Emoji"}</span></div>
        </section>}
        {selected ? <>
          <header className="detail-head"><div className="sender-avatar"><Icon name="user" size={19} /></div><div><h2>{selected.sender}</h2><p>{selected.direction === "incoming" ? t.sender : t.toLabel} · <span className="mono">{selected.storage}-{selected.index}</span></p></div><div className="detail-head-meta"><Badge tone={selected.direction === "incoming" ? "ok" : "idle"}>{selected.direction === "incoming" ? t.filterIn : t.filterOut}</Badge><Button variant="ghost" icon={copied ? <Icon name="check" size={15} /> : <Icon name="copy" size={15} />} aria-label={copy.actions.copy} aria-describedby={copyFailed ? "sms-copy-feedback" : undefined} onClick={() => void copyMessage(selected)}>{copied ? copy.actions.copied : ""}</Button></div></header>
          {copyFailed && <p id="sms-copy-feedback" className="copy-feedback" role="alert">{"复制失败，请长按或手动选择正文复制。"}</p>}
          <div className="body-meta"><Icon name="clock" size={13} /><time dateTime={selected.timestamp ?? undefined}>{formatTime(selected.timestamp, lang, "full")}</time>{selected.fragments > 1 && <span>· {selected.fragments} {"段"}</span>}</div>
          <p className="sms-body">{selected.body}</p>
          <div className="detail-foot"><Button variant="ghost" icon={<Icon name="trash" size={15} />} disabled={!selected.delete_ready || blocked} title={!selected.delete_ready ? t.readOnlyNoDelete : undefined} onClick={() => prepareDelete(selected)} busy={busy === "prepareDelete"}>{t.deletePlan}</Button></div>
          {!selected.delete_ready && <p className="hint inset"><Icon name="shieldCheck" size={14} />{t.readOnlyNoDelete}</p>}
        </> : !compose ? <div className="empty detail-empty"><div className="empty-icon"><Icon name="message" size={26} /></div><strong>{t.choose}</strong></div> : null}
      </section>
    </div>
    {hasStatus && <footer className="page-foot sms-status">
      {readPhase && <span><span>{"读取进度"}：<Badge tone={readTag.tone}>{readTag.label}</Badge></span>{typeof sms?.read_progress === "number" && sms.read_progress > 0 && <span className="mono">{sms.read_progress}</span>}</span>}
      {readReport && <span>{"读取报告"}：{text(readReport.decoded_records, "0")} / {text(readReport.raw_records, "0")} · {readReport.complete === true ? ("完整") : ("未确认完整")}</span>}
      {sms?.failure && <span>{"短信读取失败"}：<code className="mono">{text(sms.failure)}</code></span>}
      {report && <span className="sms-report-send" aria-live="polite" aria-atomic="true"><span>{"发送状态（后端）"}：<Badge tone={sendTag.tone}>{sendTag.label}</Badge>{report.active && <span className="muted"> · {"等待实际结果"}</span>}{deliveryCode && <span className="mono"> · {deliveryCode}</span>}{report.result === "unknown" && failure?.submission_possible === true && <span className="muted"> · {"可能已提交，核验前请勿重发。"}</span>}</span></span>}
      {del && <span className="sms-report-delete" aria-live="polite" aria-atomic="true"><span>{"删除状态（后端）"}：{del.finished === true ? ("已完成") : ("进行中")} · {del.items?.length ?? 0}/{text(del.total, "0")}{(del.items?.length ?? 0) > 0 && <>{" · "}{del.items?.map(i => tagFor("outcome", i.result, lang).label).join(" / ")}</>}</span></span>}
      {demo && <span className="muted">{copy.demo}</span>}
    </footer>}
  </>;
}
