import { Checks } from "./Checks";
import type { SnapshotDto } from "../bridge/types";
import { Icon } from "./Icon";
import { useRef, useState } from "react";
import { bridge, errorInfo } from "../bridge";
import type { AppSnapshot, ExportDto } from "../bridge/types";
import { useI18n } from "../context";
import { actionLabel, asRecord, tagFor, text, toArray } from "../format";
import { Badge, Button, Notice, PageHead } from "./ui";

export function Diagnostics({ data, snapshot, demo, disconnected, onAction }: { data?:SnapshotDto; snapshot: AppSnapshot; demo: boolean; disconnected: boolean; onAction: () => Promise<boolean> }) {
  const { copy, lang } = useI18n(); const t = copy.diagnostics; const c = copy.common;
  const [busy, setBusy] = useState<string | null>(null); const busyRef = useRef<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "info" | "ok" | "warn" | "error"; text: string } | null>(null);
  const [exports, setExports] = useState<{ label: string; result: ExportDto }[]>([]);
  const n = asRecord(snapshot.network); const cellular = asRecord(snapshot.cellular); const dev = asRecord(snapshot.device);
  const networkRows: [string, unknown, boolean][] = [[t.addresses, toArray(n?.addresses), true], [t.gateways, toArray(n?.gateways), true], [t.dns, toArray(n?.dns_servers), true]];
  const probe = (key: "check_module_network" | "inspect_host_network") => {
    void (async () => {
      if (busyRef.current !== null || disconnected) return;
      busyRef.current = key; setBusy(key); setNotice(null);
      try { const r = await bridge.sendAction({ kind: key }); if (r.accepted !== true) throw { code: "NOT_ACCEPTED", message: c.unknownError }; setNotice({ kind: "info", text: t.requested }); }
      catch (e) { setNotice({ kind: "error", text: errorInfo(e).message }); }
      finally { busyRef.current = null; setBusy(null); }
    })();
  };
  const exportFile = (kind: "diagnostics" | "privacy") => {
    void (async () => {
      if (busyRef.current !== null || disconnected) return;
      busyRef.current = kind; setBusy(kind); setNotice(null);
      try {
        const result = kind === "diagnostics" ? await bridge.saveDiagnostics() : await bridge.exportPrivacy();
        if (!result) throw { code: "NO_EXPORT_RESULT", message: c.unknownError };
        setExports(prev => [{ label: kind === "diagnostics" ? t.export : t.exportPrivacy, result }, ...prev]);
        const cancelled = result.cancelled === true || !result.path;
        if (cancelled) {
          // A dismissed save dialog produces no file. Never reuse a backend "saved" phrase for that outcome.
          const reason = typeof result.message === "string" && /^(已取消导出|export (was )?cancell?ed)[。.!\s]*$/i.test(result.message.trim()) ? result.message : null;
          setNotice({ kind: "info", text: reason ?? ("未保存。已取消导出，没有写入文件。") });
        } else {
          setNotice({ kind: "ok", text: text(result.message, copy.settings.saved) });
        }
      } catch (e) { setNotice({ kind: "error", text: errorInfo(e).message }); }
      finally { busyRef.current = null; setBusy(null); }
    })();
  };
  const refresh = () => { if (busyRef.current !== null || disconnected) return; void onAction(); };
  const issues = toArray(snapshot.issues);
  return <>
    <PageHead title={t.title} actions={<Button icon={<Icon name="refresh" size={15} />} onClick={refresh} disabled={!!busy || disconnected}>{t.refresh}</Button>} />
    {notice && <Notice kind={notice.kind}>{notice.text}</Notice>}
    <div className="check-grid">
      <section className="section check-card" aria-labelledby="diagnostics-module-title"><div className="section-head"><h2 id="diagnostics-module-title">{t.module}</h2><Button variant="primary" onClick={() => probe("check_module_network")} busy={busy === "check_module_network"} disabled={!!busy || disconnected}>{t.probe}</Button></div><dl className="data-list mini-data"><div><dt>{copy.overview.registration}</dt><dd>{tagFor("registration", cellular?.registration, lang).label}</dd></div><div><dt>APN</dt><dd className="mono">{text(cellular?.apn, "—")}</dd></div></dl></section>
      <section className="section check-card" aria-labelledby="diagnostics-host-title"><div className="section-head"><h2 id="diagnostics-host-title">{t.host}</h2><Button onClick={() => probe("inspect_host_network")} busy={busy === "inspect_host_network"} disabled={!!busy || disconnected}>{t.probe}</Button></div><div><dl className="data-list mini-data"><div><dt>{copy.overview.ip}</dt><dd className="mono">{text(toArray(n?.addresses).join(" · "), "—")}</dd></div><div><dt>{t.route}</dt><dd>{tagFor("route", n?.system_default_route, lang).label}</dd></div></dl></div></section>
    </div>
    {data && <Checks data={data} disconnected={disconnected}/>}
    <div className="diag-layout"><section className="section" aria-labelledby="diagnostics-observation-title"><div className="section-head"><h2 id="diagnostics-observation-title"><Icon name="wifi" size={17} aria-hidden="true" />{t.checks}</h2><Badge tone={tagFor("freshness", snapshot.freshness, lang).tone}>{tagFor("freshness", snapshot.freshness, lang).label}</Badge></div>
      <dl className="data-list diag-list"><div><dt>{t.adapter}</dt><dd>{text(n?.adapter_id ?? dev?.adapter_id, "—")}</dd></div>{networkRows.map(([label, value, mono]) => <div key={label}><dt>{label}</dt><dd className={mono ? "mono" : ""}>{Array.isArray(value) ? value.map(v => text(v)).join(" · ") || "—" : text(value)}</dd></div>)}<div><dt>DNS · {t.dnsCheck}</dt><dd>{n?.bound_dns ? (() => { const b = tagFor("bound", n.bound_dns, lang); return <Badge tone={b.tone}>{b.label}</Badge>; })() : "—"}</dd></div><div><dt>{t.transport}</dt><dd>{n?.bound_public ? (() => { const b = tagFor("bound", n.bound_public, lang); return <Badge tone={b.tone}>{b.label}</Badge>; })() : "—"}</dd></div><div><dt>{t.protocols}</dt><dd>{n?.protocol_coverage ? (() => { const b = tagFor("coverage", n.protocol_coverage, lang); return <Badge tone={b.tone}>{b.label}</Badge>; })() : "—"}</dd></div><div><dt>RSRP / RSRQ</dt><dd className="mono">{asRecord(cellular?.serving_cell)?.rsrp_dbm != null ? `${text(asRecord(cellular?.serving_cell)?.rsrp_dbm)} dBm / ${text(asRecord(cellular?.serving_cell)?.rsrq_db, "—")} dB` : "—"}</dd></div></dl>
      <div className="issues-block"><h3>{t.issues}</h3>{issues.length === 0 && data?.checks?.some(x=>x.state!=="passed") ? null : issues.length === 0 ? <p className="small muted"><Icon name="successCircle" size={15} aria-hidden="true" />{t.noIssues}</p> : <ul>{issues.map((raw, i) => { const item = asRecord(raw) ?? {}; const sev = tagFor("severity", item.severity, lang); return <li key={i}><Icon name="warning" size={15} aria-hidden="true" />{text(item.layer)} · {actionLabel(item.code, lang)}<Badge tone={sev.tone}>{sev.label}</Badge></li>; })}</ul>}</div>
    </section>
    <aside className="diag-side"><section className="section" aria-labelledby="diagnostics-export-title"><div className="section-head"><h2 id="diagnostics-export-title">{t.export}</h2>{demo && <Badge tone="warn">{copy.demo}</Badge>}</div><Button variant="primary" onClick={() => exportFile("diagnostics")} busy={busy === "diagnostics"} disabled={!!busy || disconnected}>{busy === "diagnostics" ? t.exporting : t.export}</Button></section>
      <section className="section" aria-labelledby="diagnostics-privacy-title"><div className="section-head"><h2 id="diagnostics-privacy-title">{t.privacy}</h2><Icon name="shieldCheck" size={15} aria-hidden="true" /></div><Button icon={<Icon name="download" size={15} aria-hidden="true" />} onClick={() => exportFile("privacy")} busy={busy === "privacy"} disabled={!!busy || disconnected}>{t.exportPrivacy}</Button></section>
      {exports.length > 0 && <section className="section export-results" aria-live="polite" aria-relevant="additions text" aria-atomic="false"><div className="section-head"><h2><Icon name="download" size={15} aria-hidden="true" />{t.exportResult}</h2></div>{exports.map((e, i) => { const cancelled = e.result.cancelled === true || !e.result.path; return <div className="export-item" key={i}><strong>{e.label}</strong><Badge tone={cancelled ? "idle" : "ok"}>{cancelled ? ("未保存 · 已取消") : copy.settings.saved}</Badge><dl className="data-list compact"><div><dt>{t.savePath}</dt><dd className="mono break">{cancelled ? ("未写入文件") : text(e.result.path, t.pending)}</dd></div><div><dt>{t.redaction}</dt><dd>{cancelled ? "—" : e.result.redacted === true ? t.redacted : e.result.redacted === false ? ("后端未标记脱敏") : t.pending}</dd></div></dl></div>; })}</section>}
    </aside></div>
  </>;
}
