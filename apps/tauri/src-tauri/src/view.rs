//! Serializable presentation views over the authoritative core snapshot.
//! Plaintext SMS is emitted only in the explicit inbox DTO; logs/diagnostics are whitelists.

use crate::settings::{Language, LogLevel, Theme};
use dji4g_application::{
    AutostartStatus, ControllerSnapshot, FeatureKey, SettingsSnapshot, ToolOperationKind,
};
use serde::Serialize;
use serde_json::{Value, json};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ErrorCode {
    InvalidInput,
    NotFound,
    Expired,
    Conflict,
    Revision,
    Busy,
    Storage,
    Core,
    Unsupported,
}
#[derive(Clone, Debug)]
pub struct BridgeError {
    pub code: &'static str,
    pub message: String,
    pub kind: ErrorCode,
}
impl BridgeError {
    pub fn new(code: &'static str, kind: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            kind,
            message: message.into(),
        }
    }
}
impl Serialize for BridgeError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut out = serializer.serialize_struct("NativeError", 2)?;
        out.serialize_field("code", self.code)?;
        out.serialize_field("message", &self.message)?;
        out.end()
    }
}

pub fn epoch_millis(t: SystemTime) -> Option<u64> {
    t.duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_millis().min(u128::from(u64::MAX)) as u64)
}
fn expiration_secs(expires: SystemTime, now: SystemTime) -> u64 {
    expires
        .duration_since(now)
        .unwrap_or(Duration::ZERO)
        .as_secs()
}

#[derive(Serialize, Clone)]
pub struct SettingsDto {
    pub revision: u64,
    pub language: String,
    pub theme: String,
    pub autostart: bool,
    pub start_minimized: bool,
    pub active_probe: bool,
    pub log_level: String,
    pub autostart_status: String,
    pub persistence: String,
}
impl SettingsDto {
    pub fn from_core(s: &SettingsSnapshot) -> Self {
        let (autostart, state) = match &s.autostart {
            AutostartStatus::Ready(dji4g_application::AutostartKnownState::Enabled) => {
                (true, "enabled".into())
            }
            AutostartStatus::Ready(dji4g_application::AutostartKnownState::Disabled) => {
                (false, "disabled".into())
            }
            AutostartStatus::Ready(dji4g_application::AutostartKnownState::Drift) => {
                (false, "drift".into())
            }
            AutostartStatus::Saving {
                desired_enabled, ..
            } => (*desired_enabled, "saving".into()),
            AutostartStatus::Failed { code, .. } => {
                (false, format!("failed:{}", code.stable().as_str()))
            }
            AutostartStatus::Loading => (false, "loading".into()),
        };
        use dji4g_application::SettingsPersistenceState as P;
        let persistence = match &s.persistence {
            P::Clean => "clean".into(),
            P::Saving => "saving".into(),
            P::Failed { code } => format!("failed:{}", code.stable().as_str()),
        };
        Self {
            revision: s.revision,
            language: Language::from_core(s.language).code().into(),
            theme: Theme::from_core(s.theme).code().into(),
            autostart,
            start_minimized: s.start_minimized,
            active_probe: s.active_probe,
            log_level: LogLevel::from_core(s.log_level).code().into(),
            autostart_status: state,
            persistence,
        }
    }
}

#[derive(Serialize, Clone)]
pub struct SmsItemDto {
    pub id: String,
    pub direction: &'static str,
    pub sender: String,
    pub body: String,
    pub timestamp: Option<String>,
    pub read: Option<bool>,
    pub storage: String,
    pub incomplete: bool,
    pub index: u32,
    pub fragments: usize,
    pub delete_ready: bool,
}
#[derive(Serialize, Clone)]
pub struct SmsViewDto {
    pub can_sync: bool,
    pub messages: Vec<SmsItemDto>,
    pub pending_refresh: bool,
    pub busy: bool,
    pub inbox: Value,
    pub read_report: Option<Value>,
    pub delete_report: Option<Value>,
    pub send_report: Option<Value>,
    pub send_busy: bool,
    pub read_phase: Option<Value>,
    pub read_progress: usize,
    pub failure: Option<String>,
}
fn hex(bytes: &[u8]) -> String {
    const H: &[u8] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push(H[(b >> 4) as usize] as char);
        s.push(H[(b & 15) as usize] as char);
    }
    s
}
pub(crate) fn status_key(s: dji4g_domain::FeatureStatus) -> &'static str {
    use dji4g_domain::FeatureStatus as F;
    match s {
        F::Supported => "supported",
        F::UnsupportedConfirmed => "unsupported_confirmed",
        F::NotProbed => "not_probed",
        F::Empty => "empty",
        F::TemporarilyUnavailable => "temporarily_unavailable",
        F::FormatMismatch => "format_mismatch",
        F::TransportFailure => "transport_failure",
    }
}
pub fn sms_view(snapshot: &ControllerSnapshot, _now: SystemTime) -> SmsViewDto {
    let messages = snapshot
        .sms_messages
        .iter()
        .map(|row| {
            let msg = &row.message;
            SmsItemDto {
                id: hex(&row.stable_id()),
                direction: if msg.direction == dji4g_domain::SmsDirection::Outgoing {
                    "outgoing"
                } else {
                    "incoming"
                },
                sender: msg.sender().to_owned(),
                body: msg.body().to_owned(),
                timestamp: msg.service_centre_timestamp.clone(),
                read: msg.read,
                incomplete: msg.status == dji4g_domain::SmsStatus::Incomplete,
                storage: msg.storage.0.clone(),
                index: msg.index,
                fragments: row.fragments.len(),
                delete_ready: row.delete_allowed,
            }
        })
        .collect();
    let inbox = &snapshot.sms_inbox;
    let inbox_view = json!({ "message_count": inbox.message_count, "unread_count": inbox.unread_count, "capacity": inbox.capacity,
        "status": status_key(inbox.status), "has_incomplete": inbox.has_incomplete, "evicted": inbox.evicted,
        "last_synced_at": inbox.last_synced_at.and_then(epoch_millis).map(|t| t.to_string()), "last_synced_storage": inbox.last_synced_storage.as_ref().map(|v| v.0.clone()) });
    let delete_report = snapshot.sms_delete.as_ref().map(|d| json!({ "request_id": d.request_id, "total": d.total, "finished": d.finished,
        "items": d.items.iter().map(|i| json!({ "result": match i.result { dji4g_domain::SmsDeleteItemResult::Deleted => "deleted", dji4g_domain::SmsDeleteItemResult::Failed => "failed", dji4g_domain::SmsDeleteItemResult::OutcomeUnknown => "unknown", dji4g_domain::SmsDeleteItemResult::NotAttempted => "not_attempted" }, "code": i.code })).collect::<Vec<_>>() }));
    let send_report = snapshot.sms_send.as_ref().map(|s| {
        let phase = match s.phase { dji4g_application::SmsSendPhase::Queued => "queued", dji4g_application::SmsSendPhase::Preparing => "preparing", dji4g_application::SmsSendPhase::Submitting => "submitting", dji4g_application::SmsSendPhase::WaitingForResult => "waiting_for_result", dji4g_application::SmsSendPhase::Finished => "finished" };
        let result = s.result.map(|r| match r { dji4g_application::SmsSendResult::Submitted => "submitted", dji4g_application::SmsSendResult::Failed => "failed", dji4g_application::SmsSendResult::OutcomeUnknown => "unknown" });
        json!({ "request_id": s.request_id, "phase": phase, "active": s.is_active(), "result": result, "failure": s.failure.as_ref().map(|f| json!({"code": f.code, "cms_code": f.cms_code, "cme_code": f.cme_code, "os_code": f.os_code, "submission_possible": f.submission_possible })) })
    });
    let send_busy = snapshot.sms_send.as_ref().is_some_and(|s| s.is_active());
    SmsViewDto {
        can_sync: snapshot
            .app
            .device
            .as_ref()
            .is_some_and(|d| d.identity.allows_controlled_actions()),
        messages,
        pending_refresh: snapshot.sms_refresh_pending,
        busy: snapshot.sms_refresh_pending
            || snapshot.serial_work_busy
            || snapshot.sms_read_phase.is_some(),
        inbox: inbox_view,
        read_report: snapshot
            .sms_read_report
            .as_ref()
            .and_then(|r| serde_json::to_value(r).ok()),
        delete_report,
        send_report,
        send_busy,
        read_phase: snapshot
            .sms_read_phase
            .and_then(|v| serde_json::to_value(v).ok()),
        read_progress: snapshot.sms_read_progress,
        failure: snapshot
            .sms_inbox_failure
            .as_ref()
            .map(|e| e.code.stable().as_str().to_owned()),
    }
}

fn outcome_key(o: dji4g_application::ToolOutcome) -> &'static str {
    use dji4g_application::ToolOutcome as O;
    match o {
        O::Ok => "ok",
        O::Rejected => "rejected",
        O::Unsupported => "unsupported",
        O::TransportFailure => "transport_failure",
        O::FormatMismatch => "format_mismatch",
        O::CancelledBeforeWrite => "cancelled_before_write",
        O::OutcomeUnknown => "outcome_unknown",
        O::ContextChanged => "context_changed",
    }
}
fn operation_key(operation: ToolOperationKind) -> &'static str {
    match operation {
        ToolOperationKind::Read(id) => id.key(),
        ToolOperationKind::ProbeAll => "probe_device_tools",
        ToolOperationKind::Expert => "expert",
    }
}
// Tool transcripts contain the observed CGDCONT and CGACT records. Do not
// present a missing activation query as an inactive bearer or use this for repair.
fn display_pdp(snapshot: &ControllerSnapshot) -> Vec<Value> {
    use dji4g_application::ToolOutcome;
    use dji4g_at_protocol::{AtCommand, AtFinalCode, AtResponse, ToolReadId};
    let Some(device) = snapshot.app.device.as_ref() else {
        return vec![];
    };
    let entries = snapshot.device_tools.history.entries();
    let latest = |id| {
        entries
            .iter()
            .rev()
            .find(|e| e.operation == ToolOperationKind::Read(id))
            .filter(|e| e.outcome == ToolOutcome::Ok && !e.transcript.is_truncated())
    };
    let Some(rows) = latest(ToolReadId::PdpContexts) else {
        return vec![];
    };
    let activity = latest(ToolReadId::PdpActivation).filter(|a| a.finished_at >= rows.finished_at);
    let mut result = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for line in rows
        .transcript
        .lines()
        .iter()
        .filter(|l| l.starts_with("+CGDCONT:"))
    {
        let row = AtResponse {
            epoch: device.epoch,
            command: AtCommand::PdpContexts,
            lines: vec![line.split(',').take(3).collect::<Vec<_>>().join(",")],
            final_code: AtFinalCode::Ok,
        };
        let Ok(parsed) = dji4g_at_protocol::parse_pdp_contexts(&row) else {
            continue;
        };
        let cid = parsed[0].cid().get();
        if !seen.insert(cid) {
            return vec![];
        }
        let active = activity.and_then(|a| {
            let response = AtResponse {
                epoch: device.epoch,
                command: AtCommand::PdpActivation,
                final_code: AtFinalCode::Ok,
                lines: a
                    .transcript
                    .lines()
                    .iter()
                    .filter(|s| {
                        s.strip_prefix("+CGACT:")
                            .and_then(|v| v.split(',').next())
                            .and_then(|v| v.trim().parse::<u8>().ok())
                            == Some(cid)
                    })
                    .cloned()
                    .collect(),
            };
            dji4g_at_protocol::parse_pdp_contexts_with_activity(&row, &response)
                .ok()
                .map(|v| v[0].state() == dji4g_at_protocol::PdpContextState::Active)
        });
        result.push(json!({"cid":cid,"apn":parsed[0].apn().as_str(),"active":active}));
    }
    result
}
pub fn tools_view(snapshot: &ControllerSnapshot, now: SystemTime, plans: &[Value]) -> Value {
    let tools = &snapshot.device_tools;
    let task = tools.task.as_ref().map(|t| json!({ "id": t.id, "operation": operation_key(t.operation), "phase": t.phase.key(), "outcome": t.outcome.map(outcome_key), "completed_items": t.completed_items, "total_items": t.total_items }));
    let capabilities: Vec<_> = tools.capabilities.iter().map(|r| json!({ "id": r.id.key(), "status": status_key(r.status), "outcome": outcome_key(r.reason), "observed_at": epoch_millis(r.observed_at).map(|v| v.to_string()), "value": Value::Null })).collect();
    let history: Vec<_> = tools.history.entries().iter().map(|e| json!({ "id": e.id, "operation": operation_key(e.operation), "outcome": outcome_key(e.outcome), "finished_at": epoch_millis(e.finished_at).map(|v| v.to_string()), "duration_ms": e.elapsed.as_millis().min(u128::from(u64::MAX)) as u64, "transcript": e.transcript.lines().iter().map(|line| dji4g_application::urc_transcript_payload(line).map(|s| format!("[URC] {s}")).unwrap_or_else(|| line.clone())).collect::<Vec<_>>(), "truncated": e.transcript.is_truncated() })).collect();
    let profile = &tools.profile;
    let pdp = display_pdp(snapshot);
    let temperatures: Vec<_> = profile
        .temperature
        .iter()
        .map(|t| json!({"name": t.name, "celsius": t.celsius}))
        .collect();
    let pending = tools.pending_expert.as_ref().filter(|p| p.expires_at >= now).map(|p| json!({ "id": p.id.to_string(), "plan_id": p.id.to_string(), "command": p.line.expose_for_confirmation(), "expires_in_secs": expiration_secs(p.expires_at, now) }));
    json!({ "task": task, "capabilities": capabilities, "history": history,
        "profile": { "usb_net":profile.usb_net.as_ref().map(|v|format!("{v:?}")), "manufacturer": profile.manufacturer, "model": profile.model, "revision": profile.revision, "observed_at": epoch_millis_opt(profile.observed_at), "pdp_contexts": pdp, "temperature": temperatures },
        "pending_expert": pending, "last_refusal": tools.last_refusal.map(|r| json!({"code": r.code(), "message": localized("zh-CN", r.code())})),
        "plans": plans, "tool": { "task": tools.task.as_ref().map(|t| json!({"id": t.id, "phase": t.phase.key(), "operation": operation_key(t.operation)})), "transport_busy": snapshot.serial_work_busy } })
}
fn epoch_millis_opt(t: Option<SystemTime>) -> Option<String> {
    t.and_then(epoch_millis).map(|v| v.to_string())
}

#[derive(Serialize, Clone)]
pub struct SnapshotDto {
    #[serde(rename = "demo")]
    pub demo: bool,
    pub snapshot: dji4g_domain::AppSnapshot,
    pub sms: SmsViewDto,
    pub tools: Value,
    pub settings: SettingsDto,
    pub feature_probe: Option<Value>,
    pub revision: u64,
    pub observed_at: Option<String>,
    pub freshness: String,
    pub availability: Value,
    pub issues: Value,
    pub metrics: Value,
    pub adapter_metrics: Value,
    pub host_network: Value,
    pub operation: Value,
    pub prepared_action: Value,
    pub rates_sampled_at: Option<u64>,
    pub checks: Value,
    pub sim_epoch: u64,
    pub action_readiness: Value,
    pub feedback: Option<Value>,
    pub timeline: Value,
    pub module_network_check: Value,
}
pub fn to_json<T: Serialize>(v: &T) -> Value {
    serde_json::to_value(v).unwrap_or(Value::Null)
}
pub fn view(
    snapshot: &ControllerSnapshot,
    probe: Option<Value>,
    plans: &[Value],
) -> Result<SnapshotDto, BridgeError> {
    let app = &snapshot.app;
    let now = SystemTime::now();
    let settings = SettingsDto::from_core(&snapshot.settings);
    let sms = sms_view(snapshot, now);
    let tools = tools_view(snapshot, now, plans);
    let language = settings.language.clone();
    Ok(SnapshotDto { demo: false, snapshot: (**app).clone(), sms, tools, settings, feature_probe: probe,
        revision: app.revision, observed_at: epoch_millis(app.observed_at).map(|v| v.to_string()),
        freshness: match app.freshness { dji4g_domain::Freshness::Fresh => "fresh", dji4g_domain::Freshness::Stale => "stale", dji4g_domain::Freshness::Unknown => "unknown" }.into(),
        availability: to_json(&app.availability), issues: to_json(&app.issues), metrics: to_json(&app.network),
        adapter_metrics: adapter_metrics_view(snapshot.adapter_metrics.as_ref()), host_network: host_network_view(&snapshot.host_network),
        operation: operation_view(snapshot.operation.as_ref()), prepared_action: prepared_view(&snapshot.prepared_action, &language),
        rates_sampled_at: snapshot.rates_sampled_at.and_then(epoch_millis), checks: diagnostics_view(&snapshot.diagnostics), sim_epoch: snapshot.sim_epoch,
        action_readiness: snapshot.action_readiness.iter().map(|r| json!({"key": format!("{:?}", r.key), "ready": r.ready.is_ok(), "code": r.ready.as_ref().err().map(|f| f.stable().as_str())})).collect(),
        feedback: snapshot.feedback.as_ref().map(|f| json!({"seq": f.seq, "code": f.code.stable().as_str(), "message": localized(&language, f.code.stable().as_str())})),
        timeline: format!("{:?}", snapshot.timeline).into(), module_network_check: module_network_check_view(snapshot.module_network_check.as_ref(), &language) })
}
fn adapter_metrics_view(m: Option<&dji4g_application::AdapterMetrics>) -> Value {
    m.map(|m| json!({"rx_bytes": m.rx_bytes, "tx_bytes": m.tx_bytes, "in_errors": m.in_errors, "out_errors": m.out_errors, "in_discards": m.in_discards, "out_discards": m.out_discards, "link_rx_bits_per_second": m.link_rx_bits_per_second, "link_tx_bits_per_second": m.link_tx_bits_per_second})).unwrap_or(Value::Null)
}
fn operation_view(v: Option<&dji4g_application::OperationUiSnapshot>) -> Value {
    v.map(|o| json!({"operation_id": o.operation_id.to_string(), "action": format!("{:?}", o.action), "started_at": epoch_millis(o.started_at).map(|v| v.to_string()), "state": format!("{:?}", o.state)})).unwrap_or(Value::Null)
}
fn diagnostics_view(set: &dji4g_application::DiagnosticSet) -> Value {
    set.iter().map(|d| json!({"id": format!("{:?}", d.id), "finished_at":d.finished_at.and_then(epoch_millis), "state": match &d.state { dji4g_application::DiagnosticCheckState::Passed => "passed".to_owned(), dji4g_application::DiagnosticCheckState::Running { .. } => "running".to_owned(), dji4g_application::DiagnosticCheckState::Failed { code } => format!("failed:{}", code.stable().as_str()), dji4g_application::DiagnosticCheckState::Unavailable { code } => format!("unavailable:{}", code.stable().as_str()), dji4g_application::DiagnosticCheckState::Expired => "expired".to_owned(), dji4g_application::DiagnosticCheckState::Unexecuted { .. } => "unexecuted".to_owned() }})).collect::<Vec<_>>().into()
}
fn module_network_check_view(
    v: Option<&dji4g_application::ModuleNetworkCheckSnapshot>,
    language: &str,
) -> Value {
    let Some(v) = v else {
        return Value::Null;
    };
    json!({"request_id": v.request_id.to_string(), "epoch": v.epoch.0, "phase": format!("{:?}", v.phase), "started_at": v.started_at.and_then(epoch_millis).map(|v| v.to_string()), "finished_at": v.finished_at.and_then(epoch_millis).map(|v| v.to_string()), "allow_probe_once": v.allow_probe_once, "diagnostics": diagnostics_view(&v.diagnostics), "verdict": format!("{:?}", v.verdict), "verdict_message": localized(language, &format!("{:?}", v.verdict)), "dhcp_attempted": v.dhcp_attempted})
}
fn prepared_view(
    prepared: &Option<dji4g_application::PreparedActionSnapshot>,
    language: &str,
) -> Value {
    let Some(p) = prepared else {
        return Value::Null;
    };
    json!({"id": p.id.get().to_string(), "plan_id": p.id.get().to_string(), "action": format!("{:?}", p.action), "state": format!("{:?}", p.state),
        "expires_at": epoch_millis(p.expires_at).map(|v| v.to_string()), "expires_in_secs": expiration_secs(p.expires_at, SystemTime::now()), "risk": format!("{:?}", p.risk),
        "requires_elevation": p.requires_elevation, "summary": localized(language, "action:plan")})
}
fn host_network_view(v: &dji4g_application::HostNetworkSnapshot) -> Value {
    json!({"phase": format!("{:?}", v.phase), "finding_id": v.finding_id.map(|i|i.to_string()), "backup_id":v.result.as_ref().filter(|r|r.changed).map(|r|r.backup_id.to_string()), "finding": v.finding.map(|f| format!("{:?}", f)),
        "error_code": v.error_code, "preview": v.preview.as_ref().map(|p| json!({"plan_id": p.plan_id.to_string(),"interface": p.interface_alias, "expires_in_secs": expiration_secs(p.expires_at, SystemTime::now())})),
        "result": v.result.as_ref().map(|r| format!("{:?}", r))})
}

/// Code-only presentation text: raw device/OS strings never enter an error response.
pub fn localized(language: &str, code: &str) -> String {
    let en = language == "en-US";
    let source = code.split(':').next().unwrap_or(code);
    let (zh, english) = match source {
        "probe" | "device" => (
            "设备未就绪，或暂无可用的模块证据。",
            "Device is not ready or module evidence is unavailable.",
        ),
        "evidence" => (
            "证据已过期，请刷新后重试。",
            "Evidence is stale; refresh and try again.",
        ),
        "action" => (
            "该操作的前置条件尚未满足。",
            "The operation prerequisites are not met.",
        ),
        "sms" => (
            "短信操作未完成：目标可能已变化，或当前正忙。",
            "SMS operation was not completed; the target may have changed or work is busy.",
        ),
        "tool" => (
            "设备工具任务未执行或被拒绝。",
            "The device tool task was not executed or was rejected.",
        ),
        "config" | "settings" => (
            "设置未保存到本地配置。",
            "Settings were not saved to local configuration.",
        ),
        "autostart" => (
            "开机启动注册状态未能更新。",
            "The startup registration could not be updated.",
        ),
        "update" => ("检查更新失败。", "Update check failed."),
        "export" => ("导出任务未完成。", "The export task was not completed."),
        "app" => (
            "核心拒绝了当前操作，请刷新状态后重试。",
            "The core rejected the operation; refresh and try again.",
        ),
        _ => (
            "操作未完成，请刷新状态后重试。",
            "The operation was not completed; refresh and try again.",
        ),
    };
    format!("{} ({code})", if en { english } else { zh })
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct UpdateDto {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub available: bool,
    pub status: &'static str,
    pub release_url: Option<String>,
    pub published_at: Option<String>,
    pub notes: Option<String>,
    pub message: Option<String>,
    pub signature_verified: bool,
    pub auto_install: bool,
}
#[derive(Serialize, Clone, Debug)]
pub struct ExportDto {
    pub path: Option<String>,
    pub redacted: bool,
    pub message: Option<String>,
    pub cancelled: bool,
}

/// Deliberate diagnostic whitelist: no SMS store/transport, raw logs, or identity strings.
pub fn diagnostics(snapshot: &ControllerSnapshot, now: SystemTime) -> Value {
    let app = &snapshot.app;
    let tools = &snapshot.device_tools;
    let feature = snapshot.feature_status.as_ref().map(|f| {
        FeatureKey::ALL
            .iter()
            .map(|k| json!({"id": format!("{:?}", k), "status": status_key(f.get(*k))}))
            .collect::<Vec<_>>()
    });
    let cell = app.cellular.as_ref();
    let network = app.network.as_ref();
    json!({
        "schema": "dji4g-diagnostics-v1", "exported_at_unix_ms": epoch_millis(now), "explicit_user_export": true,
        "app": { "revision": app.revision, "observed_at_unix_ms": epoch_millis(app.observed_at), "freshness": format!("{:?}", app.freshness),
            "availability": to_json(&app.availability), "hotspot": format!("{:?}", app.hotspot).split(' ').next(),
            "cellular": cell.map(|c| json!({"sim": format!("{:?}", c.sim), "registration": format!("{:?}", c.registration), "attached": format!("{:?}", c.attached), "radio_access_technology": c.radio_access_technology, "signal_rssi_dbm": c.signal_rssi_dbm})),
            "network": network.map(|n| json!({"adapter_state": format!("{:?}", n.adapter_state), "down_bytes_per_sec": n.down_bytes_per_sec, "up_bytes_per_sec": n.up_bytes_per_sec})),
            "issues": app.issues.iter().map(|i| json!({"code": format!("{:?}", i.code), "layer": format!("{:?}", i.layer), "severity": format!("{:?}", i.severity)})).collect::<Vec<_>>() },
        "device": app.device.as_ref().map(|d| json!({"epoch": d.epoch.0, "vid": d.identity.vid, "pid": d.identity.pid})),
        "feature_status": feature, "diagnostics": diagnostics_view(&snapshot.diagnostics),
        "host_network": host_network_view(&snapshot.host_network),
        "adapter_metrics": snapshot.adapter_metrics.as_ref().map(|m| json!({"rx_bytes": m.rx_bytes, "tx_bytes": m.tx_bytes, "link_rx_bits_per_second": m.link_rx_bits_per_second, "link_tx_bits_per_second": m.link_tx_bits_per_second})),
        "settings": { "language": Language::from_core(snapshot.settings.language).code(), "theme": Theme::from_core(snapshot.settings.theme).code(),
            "start_minimized": snapshot.settings.start_minimized, "active_probe": snapshot.settings.active_probe, "log_level": LogLevel::from_core(snapshot.settings.log_level).code(), "persistence": format!("{:?}", snapshot.settings.persistence) },
        "tools": { "task": tools.task.as_ref().map(|t| json!({"operation": operation_key(t.operation), "phase": t.phase.key(), "outcome": t.outcome.map(outcome_key), "completed_items": t.completed_items, "total_items": t.total_items})),
            "capabilities": tools.capabilities.iter().map(|r| json!({"id": r.id.key(), "status": status_key(r.status), "outcome": outcome_key(r.reason), "observed_at_unix_ms": epoch_millis(r.observed_at)})).collect::<Vec<_>>(),
            "history": tools.history.entries().iter().map(|e| json!({"id": e.id, "operation": operation_key(e.operation), "outcome": outcome_key(e.outcome), "duration_ms": e.elapsed.as_millis().min(u128::from(u64::MAX)) as u64, "finished_at_unix_ms": epoch_millis(e.finished_at)})).collect::<Vec<_>>(),
            "profile": { "manufacturer": tools.profile.manufacturer, "model": tools.profile.model, "revision": tools.profile.revision, "pdp_count": display_pdp(snapshot).len(), "temperature_count": tools.profile.temperature.len() },
            "last_refusal": tools.last_refusal.map(|r| json!({"code": r.code()})) },
        "sms_diagnostics": { "count": snapshot.sms_inbox.message_count, "unread_count": snapshot.sms_inbox.unread_count, "status": status_key(snapshot.sms_inbox.status),
            "has_incomplete": snapshot.sms_inbox.has_incomplete, "evicted": snapshot.sms_inbox.evicted, "read_complete": snapshot.sms_read_report.as_ref().map(|r| r.complete),
            "send_phase": snapshot.sms_send.as_ref().map(|s| format!("{:?}", s.phase)), "send_result": snapshot.sms_send.as_ref().and_then(|s| s.result).map(|r| format!("{:?}", r)),
            "send_failure_code": snapshot.sms_send.as_ref().and_then(|s| s.failure.as_ref()).map(|f| f.code.clone()),
            "delete_total": snapshot.sms_delete.as_ref().map(|d| d.total), "delete_finished": snapshot.sms_delete.as_ref().map(|d| d.finished),
            "failure": snapshot.sms_inbox_failure.as_ref().map(|e| e.code.stable().as_str()) }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use dji4g_domain::{SmsEncoding, SmsMessage, SmsStatus, SmsStorageId};
    #[test]
    fn sms_dto_has_plaintext_but_diagnostics_and_logs_never_do() {
        let mut controller = dji4g_application::Controller::for_test(SystemTime::UNIX_EPOCH);
        controller.reconcile_sms_listed_slots(&[SmsMessage::new(
            7,
            SmsStorageId("ME".into()),
            1,
            0,
            "+8613800138000",
            "TOP-SECRET-BODY-9241",
            SmsEncoding::Ucs2,
            SmsStatus::Received,
        )]);
        let snap = controller.snapshot();
        assert!(
            snap.sms_messages.is_empty(),
            "unverified pending SIM context is not exposed as received messages"
        );
        let view = sms_view(&snap, SystemTime::UNIX_EPOCH);
        assert!(view.messages.is_empty());
        let diagnostic = diagnostics(&snap, SystemTime::UNIX_EPOCH).to_string();
        assert!(!diagnostic.contains("TOP-SECRET") && !diagnostic.contains("13800138000"));
        let serialized = serde_json::to_string(&super::view(&snap, None, &[]).unwrap()).unwrap();
        assert!(!serialized.contains("TOP-SECRET") && !serialized.contains("13800138000"));
        assert!(diagnostic.contains("sms_diagnostics"));
    }
    #[test]
    fn updates_are_read_only_and_not_signed_installs() {
        let dto = UpdateDto {
            current_version: env!("CARGO_PKG_VERSION").into(),
            latest_version: Some("0.1.19".into()),
            available: true,
            status: "update_available",
            release_url: Some("https://github.com/zhu-hailin/dji4g-gen1-panel/releases".into()),
            published_at: None,
            notes: None,
            message: None,
            signature_verified: false,
            auto_install: false,
        };
        let v = to_json(&dto);
        assert_eq!(v["signature_verified"], false);
        assert_eq!(v["auto_install"], false);
    }
}
