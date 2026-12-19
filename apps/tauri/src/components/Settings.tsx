import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "../bridge/native";
import { PortableUpdates } from "./Desktop";
import { Icon } from "./Icon";
import { useEffect, useRef, useState } from "react";
import { bridge, errorInfo } from "../bridge";
import type { SettingsDto, UpdateDto } from "../bridge/types";
import { useI18n } from "../context";
import { normalizeSettingsCode, text } from "../format";
import { Badge, Button, Notice, PageHead } from "./ui";

type SettingKey = "theme" | "autostart" | "start_minimized" | "active_probe" | "log_level";
type SettingValue = string | boolean;
/** The baseline is the backend value the user saw when they changed this field. */
type SettingDraft = { value: SettingValue; base: SettingValue };

function fieldValue(settings: SettingsDto, key: SettingKey): SettingValue {
  if (key === "theme") return normalizeSettingsCode("theme", settings.theme);
  if (key === "log_level") return normalizeSettingsCode("log_level", settings.log_level);
  return settings[key] === true;
}

function normalizeField(key: SettingKey, value: SettingValue): SettingValue {
  if (key === "theme") return normalizeSettingsCode("theme", value);
  if (key === "log_level") return normalizeSettingsCode("log_level", value);
  return value === true;
}

export function Settings({ settings, onUpdate, disconnected, errorCode }: { settings: SettingsDto; onUpdate: (patch: Partial<SettingsDto>, expected: number) => Promise<SettingsDto>; disconnected: boolean; errorCode?: string }) {
  const { copy } = useI18n(); const t = copy.settings;
  const [drafts, setDrafts] = useState<Partial<Record<SettingKey, SettingDraft>>>({});
  const [saving, setSaving] = useState<SettingKey | null>(null);
  const savingRef = useRef<SettingKey | null>(null);
  const [notice, setNotice] = useState<{ kind: "info" | "ok" | "error" | "warn"; text: string } | null>(null);
  const [stale, setStale] = useState(false);
  const [retryKey, setRetryKey] = useState<SettingKey | null>(null);
  const [observed, setObserved] = useState<SettingsDto | null>(null);
  const [reloading, setReloading] = useState(false);
  const reloadRef = useRef(false);
  const [checking, setChecking] = useState(false); const [update, setUpdate] = useState<UpdateDto | null>(null); const [updateError, setUpdateError] = useState<string | null>(null);
  // Readback after a conflict may be newer than the snapshot prop. Backend wins for the preview; drafts stay separate.
  const current = observed && observed.revision >= settings.revision ? observed : settings;
  const rev = current.revision;
  const locked = !!saving || reloading || stale || disconnected;
  useEffect(() => {
    if (savingRef.current !== null) return;
    setObserved(prev => prev && prev.revision > settings.revision ? prev : null);
    setDrafts(prev => {
      const next = { ...prev }; let changed = false;
      for (const key of Object.keys(prev) as SettingKey[]) {
        if (next[key] && fieldValue(settings, key) === next[key]!.value) { delete next[key]; changed = true; }
      }
      return changed ? next : prev;
    });
  }, [settings]);

  const valueOf = (key: SettingKey) => fieldValue(settings, key);
  const desired = (key: SettingKey): SettingValue => drafts[key]?.value ?? valueOf(key);
  const pending = (key: SettingKey) => { const draft = drafts[key]; return !!draft && draft.value !== valueOf(key); };
  // A backend value that no longer matches the field's baseline is an external change, not consent to overwrite it.
  const drifted = (key: SettingKey) => { const draft = drafts[key]; return !!draft && draft.value !== valueOf(key) && draft.base !== valueOf(key); };
  const theme = String(desired("theme"));

  const rawStatus = current.autostart_status;
  const autostartState = normalizeSettingsCode("autostart_status", typeof rawStatus === "string" ? rawStatus : rawStatus?.status ?? rawStatus?.state);
  const autostartPending = autostartState === "saving" || autostartState === "loading";
  const autostartText = autostartState === "drift" ? ("系统设置与面板偏好不一致，请核对。") : autostartState === "failed" || autostartState.startsWith("failed") ? ("未能读取系统启动项状态。") : "";
  const persistenceError = typeof current.persistence === "string" && current.persistence.startsWith("failed");

  const fieldLabel = (key: SettingKey) => ({ theme: t.theme, autostart: t.autostart, start_minimized: t.minimized, active_probe: t.probe, log_level: t.logLevel } as Record<SettingKey, string>)[key];
  const displayValue = (key: SettingKey, value: SettingValue) => {
    if (key === "theme") return value === "dark" ? t.dark : value === "light" ? t.light : t.system;
    if (key === "log_level") return ({error:"错误",warn:"警告",info:"信息",debug:"调试"} as Record<string,string>)[String(value)];
    return value === true ? ("已开启") : ("已关闭");
  };
  const driftMessage = (key: SettingKey) => `后端当前值为「${displayValue(key, valueOf(key))}」，你尚未保存的选择是「${displayValue(key, drafts[key]?.value ?? valueOf(key))}」。草稿已保留，请核对后重试保存或重新加载配置。`;

  const change = (key: SettingKey, value: SettingValue) => {
    if (savingRef.current !== null || reloadRef.current || stale || disconnected || (key === "theme" && autostartPending)) return;
    const nextValue = normalizeField(key, value); const backendValue = valueOf(key);
    setDrafts(prev => {
      const next = { ...prev };
      if (nextValue === backendValue) delete next[key];
      else next[key] = { value: nextValue, base: prev[key]?.base ?? backendValue };
      return next;
    });
    setNotice(null);
  };

  /** `retry` is only invoked by an explicit retry button. Each request still carries one field and the latest known revision. */
  const save = async (key: SettingKey, mode: "apply" | "retry" = "apply") => {
    if (savingRef.current !== null || reloadRef.current || disconnected) return;
    if (stale && mode !== "retry") return;
    if (key === "theme" && autostartPending) return;
    const draft = drafts[key]; if (!draft) return;
    const backendValue = valueOf(key);
    if (mode === "apply" && draft.value === backendValue) {
      setDrafts(prev => { if (prev[key]?.value !== draft.value) return prev; const next = { ...prev }; delete next[key]; return next; });
      if (stale) { setStale(false); setRetryKey(null); }
      return;
    }
    if (mode === "apply" && draft.base !== backendValue) { setNotice({ kind: "warn", text: driftMessage(key) }); return; }
    savingRef.current = key; setSaving(key); setNotice(null);
    try {
      let expected = current.revision;
      if (mode === "retry") {
        // Explicit retry only: read the latest backend revision, then re-submit only the selected draft field.
        const latest = await bridge.getSettings();
        if (!latest || typeof latest.revision !== "number") throw { code: "BAD_SETTINGS_RESPONSE", message: t.saveFailed };
        if (latest.revision < current.revision) throw { code: "SETTING_REVISION", message: t.staleHint };
        const latestBackendValue = fieldValue(latest, key);
        if (latest.revision !== current.revision || latestBackendValue !== backendValue) {
          setObserved(latest);
          if (latestBackendValue === draft.value) {
            setDrafts(prev => { if (prev[key]?.value !== draft.value) return prev; const nextDrafts = { ...prev }; delete nextDrafts[key]; return nextDrafts; });
            setStale(false); setRetryKey(null); setNotice({ kind: "ok", text: t.saved });
          }
          // If a different value appeared after the readback was shown, stop and let the user compare it before overwriting.
          return;
        }
        expected = latest.revision;
      }
      const patch = { [key]: draft.value } as Partial<SettingsDto>;
      const next = await onUpdate(patch, expected);
      if (next && typeof next.revision === "number" && next.revision < current.revision) { setStale(true); setRetryKey(key); setNotice({ kind: "warn", text: t.staleHint }); return; }
      // Only this confirmed field leaves the draft register; other fields are still unsaved.
      setDrafts(prev => { if (prev[key]?.value !== draft.value) return prev; const nextDrafts = { ...prev }; delete nextDrafts[key]; return nextDrafts; });
      setStale(false); setRetryKey(null); setNotice({ kind: "ok", text: t.saved });
    } catch (e) {
      const info = errorInfo(e);
      if (info.code === "SETTING_REVISION") {
        setStale(true); setRetryKey(key); setNotice({ kind: "warn", text: t.staleHint });
        try {
          // A conflict on the first save has no newer prop yet. Read it to show the external value next to the draft.
          const latest = await bridge.getSettings();
          if (latest && typeof latest.revision === "number" && latest.revision >= current.revision) setObserved(latest);
        } catch { /* The explicit retry reads again; the original conflict and draft remain visible. */ }
      }
      else setNotice({ kind: "error", text: mode === "retry" && info.code === "BAD_SETTINGS_RESPONSE" ? info.message : `${t.saveFailed} · ${info.message}` });
    } finally { if (savingRef.current === key) { savingRef.current = null; setSaving(null); } }
  };

  const reload = async () => {
    if (savingRef.current !== null || reloadRef.current || disconnected) return;
    reloadRef.current = true; setReloading(true);
    try {
      const latest = await bridge.getSettings();
      if (!latest || typeof latest.revision !== "number") throw { code: "BAD_SETTINGS_RESPONSE", message: "未读取到有效的后端配置。" };
      if (latest.revision < current.revision) throw { code: "SETTING_REVISION", message: t.staleHint };
      // Discard drafts only after a usable backend readback, so a failed reload keeps the user's edits on screen.
      setObserved(latest); setDrafts({}); setStale(false); setRetryKey(null); setNotice(null);
    } catch (e) { setNotice({ kind: "error", text: `${t.saveFailed} · ${errorInfo(e).message}` }); }
    finally { reloadRef.current = false; setReloading(false); }
  };

  const renderSaveBar = (key: SettingKey, label: string, busyLabel?: string) => {
    if (!pending(key) || stale) return null;
    const drift = drifted(key); const isSaving = saving === key;
    const blocked = !!saving || disconnected || (key === "theme" && autostartPending);
    return <div className={`save-bar${drift ? " save-conflict" : ""}`}>
      <span role={drift ? "status" : undefined}>{drift ? driftMessage(key) : t.partial}</span>
      <Button variant="primary" busy={isSaving} disabled={blocked} onClick={() => void save(key, drift ? "retry" : "apply")}>{drift ? t.retry : isSaving && busyLabel ? busyLabel : label}</Button>
    </div>;
  };

  const check = async () => {
    if (checking || disconnected) return; setChecking(true); setUpdateError(null);
    try {
      if(isTauriRuntime())await invoke("update_control",{action:"check"});
      const r = await bridge.checkUpdate(); if (!r || !r.current_version) throw { code: "BAD_UPDATE_RESPONSE", message: copy.settings.updateFailed };
      setUpdate(r); if (r.status === "error") setUpdateError(r.message ?? copy.settings.updateFailed);
    } catch (e) { setUpdateError(errorInfo(e).message); }
    finally { setChecking(false); }
  };
  const openRelease = async () => {
    const url = update?.release_url; if (!url) return;
    try {
      if (url.startsWith("https://github.com/")) {
        if (bridge.openRelease) { const r = await bridge.openRelease(url); if (r && r.accepted !== true) throw r; }
        else window.open(url, "_blank", "noopener,noreferrer");
      } else { setUpdateError(copy.settings.openFailed); }
    } catch (e) { setUpdateError(`${copy.settings.openFailed} · ${errorInfo(e).message}`); }
  };
  const themes = [["system", t.system, <Icon name="laptop" key="s" size={17} />], ["light", t.light, <Icon name="sun" key="l" size={17} />], ["dark", t.dark, <Icon name="moon" key="d" size={17} />]] as const;
  const activeRetry = retryKey && pending(retryKey) ? retryKey : null;

  return <>
    <PageHead title={t.title} actions={<Badge tone="idle"><span className="mono">{t.revision} {rev}</span></Badge>} />
    {notice && <Notice kind={notice.kind}>{notice.text}</Notice>}
    {persistenceError && <Notice kind="error">{"设置未能写入本机配置，请检查后可重试。"}</Notice>}
    {stale && <section className="plan-box stale-box" role="alert">
      <div className="plan-head"><strong>{t.stale}</strong></div><p>{t.staleHint}</p>
      {activeRetry && <p className="small muted">{`草稿仍保留：${fieldLabel(activeRetry)} → ${displayValue(activeRetry, drafts[activeRetry]!.value)}。重试保存仅提交这一项。`}</p>}
      {activeRetry && drifted(activeRetry) && <p className="small muted">{driftMessage(activeRetry)}</p>}
      <div className="row"><Button icon={<Icon name="refresh" size={15} />} busy={reloading} disabled={!!saving || disconnected} onClick={() => void reload()}>{reloading ? ("正在重新加载…") : t.reload}</Button>{activeRetry && <Button variant="ghost" busy={saving === activeRetry} disabled={reloading || disconnected || (activeRetry === "theme" && autostartPending)} onClick={() => void save(activeRetry, "retry")}>{saving === activeRetry ? t.saving : t.retry}</Button>}</div>
    </section>}
    {errorCode === "SETTING_REVISION" && !stale && <Notice kind="warn">{t.staleHint}</Notice>}
    <div className="settings-layout"><div className="settings-main settings-register">
      <section className="section settings-section settings-appearance" aria-labelledby="settings-appearance-title"><div className="section-head"><h2 id="settings-appearance-title"><span className="calibration-index mono" aria-hidden="true">01</span>{t.appearance}</h2></div>
        <div className="setting-row" data-setting="theme"><div className="setting-copy"><strong>{t.theme}</strong></div><div className="choice-grid theme-choices" role="group" aria-label={t.theme}>{themes.map(([value, label, icon]) => <button key={value} type="button" className={`choice ${theme === value ? "selected" : ""}`} aria-pressed={theme === value} aria-label={label} disabled={locked || autostartPending} onClick={() => change("theme", value)}>{icon}<span>{label}</span>{theme === value && <Icon name="check" size={14} aria-hidden="true" />}</button>)}</div></div>
        {renderSaveBar("theme", "应用外观", t.saving)}
      </section>
      <section className="section settings-section settings-startup" aria-labelledby="settings-startup-title"><div className="section-head"><h2 id="settings-startup-title"><span className="calibration-index mono" aria-hidden="true">02</span>{t.startup}</h2></div>
        <Toggle id="autostart" label={t.autostart} checked={desired("autostart") === true} disabled={locked} onChange={(v) => change("autostart", v)} />
        {renderSaveBar("autostart", "保存启动设置")}
        {autostartText && <Notice kind="warn">{autostartText}</Notice>}{autostartPending && <Notice kind="info">{"后端正在同步开机启动状态…"}</Notice>}
        <Toggle id="minimized" label={t.minimized} checked={desired("start_minimized") === true} disabled={locked} onChange={(v) => change("start_minimized", v)} />
        {renderSaveBar("start_minimized", "保存此偏好")}
      </section>
      <section className="section settings-section settings-logging" aria-labelledby="settings-logging-title"><div className="section-head"><h2 id="settings-logging-title"><span className="calibration-index mono" aria-hidden="true">03</span>{t.logging}</h2></div>
        <Toggle id="probe" label={t.probe} checked={desired("active_probe") === true} disabled={locked} onChange={(v) => change("active_probe", v)} />
        {renderSaveBar("active_probe", "保存探测设置")}
        <div className="setting-row divided" data-setting="log_level"><div className="setting-copy setting-field"><label htmlFor="log-level"><strong>{t.logLevel}</strong></label></div><select id="log-level" value={String(desired("log_level"))} disabled={locked} onChange={e => change("log_level", e.target.value)}><option value="error">错误</option><option value="warn">警告</option><option value="info">信息</option><option value="debug">调试</option></select></div>
        {renderSaveBar("log_level", "保存日志级别")}
      </section>
    </div><aside className="settings-side">
      <section className="section about-section" aria-labelledby="settings-about-title"><div className="section-head about-head"><h2 id="settings-about-title"><span className="calibration-index mono" aria-hidden="true">04</span>{t.about}</h2></div><div className="about-brand"><img src="./brand-mark.png" alt="" width="52" height="52" /><div><strong>{copy.appName}</strong></div></div><dl className="data-list compact"><div><dt>{t.version}</dt><dd className="mono">{update?.current_version ?? copy.currentVersion}</dd></div></dl><div className="about-update"><h2>{t.update}</h2><Button icon={<Icon name="refresh" size={15} />} onClick={() => void check()} busy={checking} disabled={disconnected}>{checking ? t.updating : t.update}</Button>
        {updateError && <Notice kind="error">{updateError}</Notice>}
        {update && !updateError && <div className="update-result" role="status"><div><Icon name="successCircle" size={17} aria-hidden="true" /><strong>{update.available || update.status === "update_available" ? `${t.updateAvailable} · v${text(update.latest_version, "?")}` : t.upToDate}</strong></div>{update.available && update.latest_version && <span className="mono small">v{update.current_version} → v{update.latest_version}</span>}{update.notes && <p className="update-notes">{update.notes}</p>}<span className="small muted">{text(update.message, "")}</span>{update.release_url && update.available && <a className="text-link" href={update.release_url} target="_blank" rel="noopener noreferrer" onClick={(e) => { e.preventDefault(); void openRelease(); }}>{t.viewRelease} ↗</a>}</div>}
        </div></section>
    <PortableUpdates/></aside></div>
  </>;
}

function Toggle({ id, label, checked, onChange, disabled }: { id: string; label: string; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return <div className="setting-row toggle-row"><div className="setting-copy"><label htmlFor={id}><strong>{label}</strong></label></div><button type="button" id={id} role="switch" aria-checked={checked} className={`switch ${checked ? "on" : ""}`} onClick={() => onChange(!checked)} disabled={disabled}><span /></button></div>;
}
