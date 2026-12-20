import { Icon } from "./Icon";
import { useState } from "react";
import type { AppSnapshot } from "../bridge/types";
import { useI18n } from "../context";
import { actionLabel, asRecord, availabilityTag, bytesRate, formatTime, signalQuality, tagFor, text, toArray } from "../format";
import { Badge, Button, Notice, PageHead } from "./ui";
import "./overview.css";

function rateParts(rate: string | null): [string, string] {
  if (!rate) return ["—", ""];
  const split = rate.indexOf(" ");
  return split < 0 ? [rate, ""] : [rate.slice(0, split), rate.slice(split + 1)];
}

/** One inspection rack: link verdict, calibrated signal, SIM identity and measured rates.
 *  The snapshot is the only source of state; this view never samples, infers or extrapolates. */
export function Overview({ snapshot, refreshing, onRefresh, go }: { snapshot: AppSnapshot; refreshing: boolean; onRefresh: () => Promise<boolean | void>; go: (route: string) => void }) {
  const { copy, lang } = useI18n();
  const t = copy.overview;
  const [showOther, setShowOther] = useState(false);
  const snap = snapshot;

  const device = asRecord(snap.device); const cellular = asRecord(snap.cellular); const network = asRecord(snap.network);
  const identity = asRecord(device?.identity); const cell = asRecord(cellular?.serving_cell); const sim = asRecord(cellular?.sim_identity);
  const avail = availabilityTag(snap.availability, lang);
  const rawSignal = cellular?.signal_rssi_dbm;
  const signalDbm = typeof rawSignal === "number" && Number.isFinite(rawSignal) ? rawSignal : null;
  const signal = signalQuality(signalDbm, lang);
  const carrier = text(cellular?.carrier, t.unknown);
  const rat = text(cellular?.radio_access_technology, t.unknown);
  const vidPid = identity && typeof identity.vid === "number" && typeof identity.pid === "number" ? `${identity.vid.toString(16).toUpperCase().padStart(4, "0")}:${identity.pid.toString(16).toUpperCase().padStart(4, "0")}` : null;
  const hasDevice = !!device;
  const isFresh = tagFor("freshness", snap.freshness, lang).tone === "ok";
  const down = bytesRate(snap.network?.down_bytes_per_sec); const up = bytesRate(snap.network?.up_bytes_per_sec);
  const dnsOk = tagFor("bound", network?.bound_dns, lang); const pubOk = tagFor("bound", network?.bound_public, lang);
  const adapter = tagFor("adapter", network?.adapter_state, lang); const coverage = tagFor("coverage", network?.protocol_coverage, lang); const route = tagFor("route", network?.system_default_route, lang); const routeView = { label: text(route.label), tone: route.tone };
  const issueItems = toArray(snap.issues);
  const pdpState = cellular ? text(cellular.pdp_state ?? cellular.attached, t.unknown) : t.unknown;
  const pdpText = ({attached:"已附着",detached:"未附着",active:"已激活",inactive:"未激活",unknown:t.unknown} as Record<string,string>)[pdpState.toLowerCase()] ?? pdpState;
  const temp = typeof cellular?.temperature_celsius === "number" ? `${cellular.temperature_celsius} °C` : "—";

  function celularBadge(v: unknown, kind: "sim" | "registration") {
    const tag = tagFor(kind, v, lang); return <Badge tone={tag.tone}>{tag.label}</Badge>;
  }
  const simText = hasDevice ? `${t.sim} · ${tagFor("sim", cellular?.sim, lang).label}` : t.noData;
  const downValue = down;
  const upValue = up;
  const [downNumber, downUnit] = rateParts(downValue);
  const [upNumber, upUnit] = rateParts(upValue);
  const registration = tagFor("registration", cellular?.registration, lang);

  return <div className="co-rack">
    <div className="co-page-head">
      <PageHead title={t.title} desc={t.desc} actions={<Button className="co-button" variant="primary" icon={<Icon name="refresh" size={15} aria-hidden="true" />} busy={refreshing} onClick={() => void onRefresh()}>{refreshing ? t.refreshing : t.refresh}</Button>} />
    </div>

    {/* The availability verdict is the instrument's heading, not another data card. */}
    <section className={`co-verdict ${avail.tone}`} aria-label={copy.overview.title}>
      <div className="co-verdict-main">
        <span className="co-verdict-glyph" aria-hidden="true"><Icon name="activity" size={16} strokeWidth={1.9} /></span>
        <div className="co-verdict-copy">
          <span className="co-verdict-caption">{"链路结论"}</span>
          <strong>{avail.label}</strong>
          <span className="co-verdict-sub">{hasDevice ? `${carrier} · ${rat}` : t.notDetected}</span>
        </div>
      </div>
      <div className="co-verdict-meta">
        <span>{t.updated} <time>{formatTime(snap.observed_at, lang)}</time></span>
        <Badge tone={isFresh ? "ok" : "warn"}>{isFresh ? t.fresh : t.stale}</Badge>
      </div>
    </section>
    {!hasDevice && <Notice kind="info">{t.notDetected} · {copy.common.liveHint}</Notice>}

    {/* The primary rack: a calibrated RSSI readout and modem identity at shared baselines. */}
    <section className="co-main" aria-label={"实时读数"}>
      <article className="co-readout" aria-labelledby="co-signal-title">
        <div className="co-card-head">
          <div className="co-heading">
            <h2 id="co-signal-title">{t.signal}</h2>
            <Badge tone={signal.tone}>{signal.label ?? t.unknown}</Badge>
          </div>
        </div>
        <div className="co-readout-body">
          <div className="co-signal" data-tone={signalDbm === null ? "idle" : signal.tone}>
            {signalDbm !== null
              ? <div className="co-reading" role="meter" aria-label={t.signal} aria-valuemin={-113} aria-valuemax={-50} aria-valuenow={signalDbm} aria-valuetext={`${signalDbm} dBm, ${signal.pct}%, ${signal.label}`}><span className="co-reading-value">{signalDbm}</span><span className="co-reading-unit">dBm</span></div>
              : <div className="co-reading co-reading-idle" role="img" aria-label={`${t.signal} ${t.unknown}`}>—</div>}
            {/* This is signalQuality()'s displayed percentage: twenty equal physical positions. */}
            <div className="co-signal-scale" aria-hidden="true">{Array.from({ length: 20 }, (_, i) => <i key={i}><span style={{ width: `${signalDbm === null ? 0 : Math.max(0, Math.min(20, signal.pct - i * 5)) * 20}%` }} /></i>)}</div>
            <div className="co-reading-foot">
              {signalDbm !== null ? <>
                <span className="co-proportion">{signal.pct}%</span>
                <span className="co-calibration-dot" aria-hidden="true" />
                <span className="co-proportion-label">{"信号占比"}</span>
                <span className="co-proportion-label">{signal.label}</span>
              </> : <span className="co-proportion-label">{t.unknown}</span>}
            </div>
            <span className="co-calibration">{"显示标定 −113 ～ −50 dBm"}</span>
          </div>
          <dl className="co-data">
            <div><dt>{t.sim}</dt><dd className="co-text-regular">{simText}</dd></div>
            <div><dt>SIM</dt><dd className="co-tag-only">{celularBadge(cellular?.sim, "sim")}</dd></div>
          </dl>
        </div>
      </article>

      <article className="co-identity" aria-labelledby="co-identity-title">
        <div className="co-card-head">
          <div className="co-heading"><h2 id="co-identity-title">{t.card}</h2></div>
          <button className="text-link" onClick={()=>go("balance")}>{"查询话费"}</button>
        </div>
        <p className="co-operator">{carrier}</p>
        <dl className="co-data">
          <div className="co-data-wide"><dt>ICCID</dt><dd className="co-mono">{sim ? text(sim.iccid_masked, "••••") : t.noIccid}</dd></div>
          <div><dt>{t.registration}</dt><dd>{celularBadge(cellular?.registration, "registration")}</dd></div>
          <div><dt>{t.temp}</dt><dd className="co-mono">{temp}</dd></div>
          <div><dt>RSRP</dt><dd className="co-mono">{cell && typeof cell.rsrp_dbm === "number" ? `${cell.rsrp_dbm} dBm` : "—"}</dd></div>
        </dl>
      </article>
    </section>

    {/* Rates are the second horizontal band of the rack, with the bearer facts beneath them. */}
    <article className="co-traffic" aria-label={t.network}>
      <div className="co-traffic-top">
        <div className="co-band-label">
          <div className="co-band-title"><h2>{t.network}</h2></div>
          <Badge tone={adapter.tone}>{adapter.label}</Badge>
        </div>
        <div className="co-rate" data-direction="down">
          <div className="co-rate-label"><span className="co-direction" aria-hidden="true">↓</span><span>{t.down}</span></div>
          <div className={`co-rate-value${downValue ? "" : " co-rate-idle"}`} aria-label={downValue ?? "—"}><span className="co-rate-number">{downNumber}</span>{downUnit && <span className="co-rate-unit">{" "}{downUnit}</span>}</div>
        </div>
        <div className="co-rate" data-direction="up">
          <div className="co-rate-label"><span className="co-direction" aria-hidden="true">↑</span><span>{t.up}</span></div>
          <div className={`co-rate-value${upValue ? "" : " co-rate-idle"}`} aria-label={upValue ?? "—"}><span className="co-rate-number">{upNumber}</span>{upUnit && <span className="co-rate-unit">{" "}{upUnit}</span>}</div>
        </div>
      </div>
      <dl className="co-data">
        <div><dt>APN</dt><dd>{text(cellular?.apn, "—")}</dd></div>
        <div><dt>IPv4</dt><dd>{text(cellular?.pdp_address, "—")}</dd></div>
        <div><dt>{t.pdp}</dt><dd>{pdpText}</dd></div>
      </dl>
    </article>

    {issueItems.length > 0 && <section className="co-issues" aria-label={t.issues}>{issueItems.slice(0, 4).map((raw, i) => { const issue = asRecord(raw) ?? {}; const sev = tagFor("severity", issue.severity, lang); return <div key={i} className={`co-issue ${sev.tone}`}><Icon name="warning" size={14} aria-hidden="true" /><span className="co-issue-label">{text(issue.code, copy.common.unknownError).replace(/_/g, " ")}</span><Badge tone={sev.tone}>{sev.label}</Badge></div>; })}</section>}

    {/* The lower bay puts the three inspection drawers on one chassis. Each owns its own nav. */}
    <section className="co-bay" aria-label={"设备与网络参数"}>
      <div className="co-bay-grid">
        <section className="co-section" aria-labelledby="co-usb-title">
          <div className="co-section-head">
            <div className="co-section-title"><Icon name="cpu" size={16} aria-hidden="true" /><h2 id="co-usb-title">{t.device}</h2></div>
            <button type="button" className="text-link" onClick={() => go("tools")}>{t.openTools}<Icon name="next" size={14} aria-hidden="true" /></button>
          </div>
          <dl className="co-data">
            <div><dt>{t.module}</dt><dd>{hasDevice ? <><span className="mono">{vidPid ?? t.unknown}</span><span className="co-cell-note">{t.detected}</span></> : t.notDetected}</dd></div>
            <div><dt>{t.port}</dt><dd className="mono">{text(device?.at_port, t.unknown)}</dd></div>
            <div><dt>{t.firmware}</dt><dd className="mono">{text(cellular?.firmware, t.unknown)}</dd></div>
            <div><dt>{t.adapter}</dt><dd>{text(network?.adapter_id ?? device?.adapter_id, t.unknown)}</dd></div>
          </dl>
        </section>
        <section className="co-section co-host" aria-labelledby="co-host-title">
          <div className="co-section-head">
            <div className="co-section-title"><Icon name="router" size={16} aria-hidden="true" /><h2 id="co-host-title">{t.host}</h2></div>
            <button type="button" className="text-link" onClick={() => go("diagnostics")}>{t.openDiagnostics}<Icon name="next" size={14} aria-hidden="true" /></button>
          </div>
          <dl className="co-data">
            <div><dt>{t.ip}</dt><dd className="mono">{toArray(network?.addresses).join(" · ") || t.unknown}</dd></div>
            <div><dt>{t.gateway}</dt><dd className="mono">{toArray(network?.gateways).join(" · ") || t.unknown}</dd></div>
            <div><dt>{copy.diagnostics.dnsCheck} · {dnsOk.label}</dt><dd className="mono">{toArray(network?.dns_servers).join(" · ") || t.unknown}</dd></div>
            <div><dt>{t.route}</dt><dd className="co-tag-only"><Badge tone={routeView.tone}>{routeView.label}</Badge></dd></div>
          </dl>
          {network?.system_default_route != null && text(network.system_default_route) !== "TargetAdapter" && <p className="co-route-hint"><Icon name="info" size={13} aria-hidden="true" />{t.routeHint}</p>}
        </section>
        <section className="co-section" aria-labelledby="co-cellular-title">
          <div className="co-section-head">
            <div className="co-section-title"><Icon name="activity" size={16} aria-hidden="true" /><h2 id="co-cellular-title">{t.cellularDetail}</h2></div>
          </div>
          <dl className="co-data">
            <div><dt>{t.apn}</dt><dd className="mono">{text(cellular?.apn, t.unknown)}</dd></div>
            <div><dt>{t.band}</dt><dd className="mono">{cell?.band != null ? `B${text(cell.band)}` : t.unknown}</dd></div>
            <div><dt>{t.cellId}</dt><dd className="mono">{cell?.cell_id != null ? text(Number(cell.cell_id).toString(16).toUpperCase()) : t.unknown}</dd></div>
            <div><dt>{t.rsrq}</dt><dd className="mono">{cell?.rsrq_db != null ? `${text(cell.rsrq_db)} dB` : t.unknown}</dd></div>
          </dl>
        </section>
      </div>
    </section>

    {snap.active_operation && <div className="co-active"><Notice kind="info">{t.operations} · {actionLabel(snap.active_operation.kind, lang)}</Notice></div>}

    <section className="co-fold">
      <button type="button" className="co-fold-trigger" onClick={() => setShowOther(v => !v)} aria-expanded={showOther}>
        <span className="co-fold-label">{t.other} · {t.networkDetail}</span>
        <Icon name="next" size={15} aria-hidden="true" className={showOther ? "co-chevron-open" : ""} />
      </button>
      {showOther && <div className="co-fold-body">
        <dl className="co-data">
          <div><dt>{t.transport}</dt><dd><Badge tone={pubOk.tone}>{pubOk.label}</Badge></dd></div>
          <div><dt>{t.host} DNS</dt><dd><Badge tone={dnsOk.tone}>{dnsOk.label}</Badge></dd></div>
          <div><dt>{t.protocols}</dt><dd><Badge tone={coverage.tone}>{coverage.label}</Badge></dd></div>
          <div><dt>{t.registration}</dt><dd><Badge tone={registration.tone}>{registration.label}</Badge></dd></div>
        </dl>
      </div>}
    </section>

  </div>;
}
