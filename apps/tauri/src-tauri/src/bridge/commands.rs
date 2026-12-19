//! Tauri host commands. All device writes are original core commands guarded by native plans.
use super::{
    ActionInput, ActionPrepare, Frozen, NativeService, PLAN_TTL, PendingPlan, PlanDto, PlanKind,
    RELEASE_API, RELEASES_WEB, ReceiptDto, core_kind, parse_plan, trace_code, unix_ms,
};
use crate::{
    BackendState,
    config::ConfigV1,
    settings::{self, Language, LogLevel, SettingsPatch, SettingsPlan, Theme},
    view::{self, BridgeError, ErrorCode as Kind, ExportDto, UpdateDto},
};
use dji4g_application::mask_recipient;
use dji4g_application::{
    ActionKind, ActionPlanId, AutostartApplyOutcome, AutostartStatus, ControllerSnapshot,
    ErrorCode as CoreError, PortError, SettingsSaveOutcome, UiCommand,
};
use dji4g_at_protocol::ValidatedToolLine;
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    sync::Arc,
    time::{Duration, Instant, SystemTime},
};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

fn error(e: BridgeError) -> Value {
    tracing::debug!(category = ?e.kind, code = e.code, "native command failed");
    serde_json::to_value(e)
        .unwrap_or_else(|_| json!({"code":"INTERNAL_ERROR","message":"操作未完成。"}))
}
fn language(s: &dji4g_application::SettingsSnapshot) -> String {
    Language::from_core(s.language).code().to_owned()
}
fn rejected(raw: &str, language: &str) -> BridgeError {
    trace_code(raw);
    BridgeError::new(
        "CORE_REJECTED",
        core_kind(raw),
        view::localized(language, raw),
    )
}

#[tauri::command]
pub fn get_snapshot(state: State<'_, BackendState>) -> Result<view::SnapshotDto, Value> {
    state.service.view_current().map_err(error)
}
#[tauri::command]
pub fn get_settings(state: State<'_, BackendState>) -> Result<view::SettingsDto, Value> {
    let snap = state.service.snapshot();
    if !state.service.running() {
        return Err(error(BridgeError::new(
            "BACKEND_CLOSED",
            Kind::Busy,
            "后台已关闭，请重新启动应用。",
        )));
    }
    Ok(view::SettingsDto::from_core(&snap.settings))
}
#[tauri::command]
pub fn refresh(state: State<'_, BackendState>) -> Result<ReceiptDto, Value> {
    state.service.send_public(UiCommand::Refresh).map_err(error)
}
#[tauri::command]
pub fn send_action(
    action: ActionInput,
    state: State<'_, BackendState>,
) -> Result<ReceiptDto, Value> {
    state.service.submit_action(action).map_err(error)
}

/// Flat Tauri arguments: `{ patch: {...}, expected_revision: number }`.
#[tauri::command]
pub fn apply_settings(
    patch: SettingsPatch,
    expected_revision: u64,
    state: State<'_, BackendState>,
) -> Result<view::SettingsDto, Value> {
    state
        .service
        .apply_settings(patch, expected_revision)
        .map_err(error)
}

#[tauri::command]
pub fn prepare_action(
    request: ActionPrepare,
    state: State<'_, BackendState>,
) -> Result<PlanDto, Value> {
    state.service.prepare_action(request).map_err(error)
}
#[tauri::command]
pub fn confirm_action(
    plan_id: String,
    state: State<'_, BackendState>,
) -> Result<ReceiptDto, Value> {
    state.service.confirm_action(&plan_id).map_err(error)
}
#[tauri::command]
pub fn cancel_plan(plan_id: String, state: State<'_, BackendState>) -> Result<ReceiptDto, Value> {
    state.service.cancel_plan(&plan_id).map_err(error)
}
#[tauri::command]
pub fn prepare_sms_send(
    recipient: String,
    body: String,
    state: State<'_, BackendState>,
) -> Result<PlanDto, Value> {
    state
        .service
        .prepare_sms_send(recipient, body)
        .map_err(error)
}
#[tauri::command]
pub fn confirm_sms_send(
    plan_id: String,
    state: State<'_, BackendState>,
) -> Result<ReceiptDto, Value> {
    state.service.confirm_sms_send(&plan_id).map_err(error)
}
#[tauri::command]
pub fn prepare_sms_delete(
    storage: String,
    index: u32,
    state: State<'_, BackendState>,
) -> Result<PlanDto, Value> {
    state
        .service
        .prepare_sms_delete(storage, index)
        .map_err(error)
}
#[tauri::command]
pub fn confirm_sms_delete(
    plan_id: String,
    state: State<'_, BackendState>,
) -> Result<ReceiptDto, Value> {
    state.service.confirm_sms_delete(&plan_id).map_err(error)
}
#[tauri::command]
pub fn prepare_expert_tool(line: String, state: State<'_, BackendState>) -> Result<PlanDto, Value> {
    state.service.prepare_expert_tool(line).map_err(error)
}
#[tauri::command]
pub fn confirm_expert_tool(
    plan_id: String,
    state: State<'_, BackendState>,
) -> Result<ReceiptDto, Value> {
    state.service.confirm_expert_tool(&plan_id).map_err(error)
}

impl NativeService {
    pub(crate) fn submit_action(&self, action: ActionInput) -> Result<ReceiptDto, BridgeError> {
        let mut command = action.to_command()?;
        if matches!(action, ActionInput::CheckModuleNetwork {}) {
            let allow = self.snapshot().settings.active_probe;
            command = UiCommand::CheckModuleNetwork {
                allow_probe_once: allow,
            };
        }
        self.send(command)
    }

    /// Persists the new settings file first, then completes the core's Saving states and applies
    /// the startup registration. Any failed stage is represented in the structured outcome.
    pub(crate) fn apply_settings(
        &self,
        patch: SettingsPatch,
        expected_revision: u64,
    ) -> Result<view::SettingsDto, BridgeError> {
        let plan = SettingsPlan::parse(patch)?;
        let _gate = self.settings_gate.lock().unwrap_or_else(|e| e.into_inner());
        // Re-check under the lock to avoid stale overwrites of two concurrent patches.
        let snap = self.snapshot();
        if snap.settings.revision != expected_revision {
            return Err(BridgeError::new(
                "SETTING_REVISION",
                Kind::Revision,
                format!(
                    "设置已被更新，期望修订 {expected_revision}，当前为 {}。请重新载入后确认。",
                    snap.settings.revision
                ),
            ));
        }
        let mut commands = Vec::new();
        if plan.language.is_some_and(|v| v != Language::ZhCn) {
            return Err(BridgeError::new(
                "INVALID_INPUT",
                Kind::InvalidInput,
                "仅支持简体中文。",
            ));
        }
        if let Some(v) = plan.theme
            && Theme::from_core(snap.settings.theme) != v
        {
            commands.push(UiCommand::SetTheme(v.core()));
        }
        if let Some(v) = plan.log_level
            && LogLevel::from_core(snap.settings.log_level) != v
        {
            commands.push(UiCommand::SetLogLevel(v.core()));
        }
        if let Some(v) = plan.start_minimized
            && snap.settings.start_minimized != v
        {
            commands.push(UiCommand::SetStartMinimized(v));
        }
        if let Some(v) = plan.active_probe
            && snap.settings.active_probe != v
        {
            commands.push(UiCommand::SetActiveProbe(v));
        }
        if let Some(v) = plan.autostart {
            commands.push(UiCommand::SetAutostart(v));
        }
        // No-op patch must still return the persisted readback result and never advance revision.
        let mut expected = snap.settings.revision;
        for command in commands {
            let target = expected.saturating_add(1);
            self.handle.try_send(command).map_err(|_| {
                BridgeError::new(
                    "SETTINGS_NOT_ACCEPTED",
                    Kind::Core,
                    "后台当前无法受理设置更新，请稍后重试。",
                )
            })?;
            let changed = self.wait(Duration::from_secs(2), |s| s.settings.revision >= target)?;
            if changed.settings.revision != target {
                // Concurrent changes are not overwritten; restore file is not yet written.
                return Err(BridgeError::new(
                    "SETTING_REVISION",
                    Kind::Revision,
                    "设置修订在保存期间发生变化，请重新载入后再提交。",
                ));
            }
            expected = target;
        }
        let snap = self.snapshot();
        let revision = snap.settings.revision;
        let mut next = {
            let rt = self.runtime.lock().unwrap_or_else(|e| e.into_inner());
            let mut next = ConfigV1::from_settings(&snap.settings).unwrap_or_else(|| {
                let mut retained = rt.config.clone();
                retained.language = snap.settings.language;
                retained.theme = snap.settings.theme;
                retained.start_minimized = snap.settings.start_minimized;
                retained.active_probe = snap.settings.active_probe;
                retained.log_level = snap.settings.log_level;
                retained
            });
            next.onboarding_completed = rt.config.onboarding_completed;
            next.sms_archive_enabled = rt.config.sms_archive_enabled;
            next
        };
        // Only a requested registration change writes the registry. Drift and failed readbacks
        // must stay visible, while a theme/language save must not fail or hide them.
        let desired_auto = match snap.settings.autostart {
            AutostartStatus::Saving {
                desired_enabled, ..
            } => Some(desired_enabled),
            _ => None,
        };
        if desired_auto.is_none() {
            let rt = self.runtime.lock().unwrap_or_else(|e| e.into_inner());
            next.autostart = rt.config.autostart;
        }
        let save_result = self
            .runtime
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .save(&next);
        let settings_result = save_result.as_ref().map(|_| ()).map_err(|e| {
            PortError::new(
                CoreError::Internal,
                match e.code {
                    "SETTINGS_PATH_UNAVAILABLE" => "config:path_unavailable",
                    _ => "config:save_failed",
                },
            )
            .code
        });
        let saved_ok = save_result.is_ok();
        let _ = self
            .handle
            .try_send(UiCommand::SettingsPersisted(SettingsSaveOutcome {
                revision,
                result: settings_result,
            }));
        // Log-level filtering is implemented in logging.rs (a threshold-backed guard), so reload is live.
        let log_result = if saved_ok {
            crate::logging::reload_level(LogLevel::from_core(snap.settings.log_level).core())
                .map_err(|_| {
                    BridgeError::new(
                        "LOG_LEVEL_NOT_APPLIED",
                        Kind::Storage,
                        "设置已保存，但日志记录器级别未能应用。",
                    )
                })
        } else {
            Ok(())
        };
        let mut autostart_failure = None;
        if let Some(enabled) = desired_auto {
            let observed = self
                .runtime
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .registry
                .set_enabled(enabled);
            if let Err(code) = &observed {
                autostart_failure = Some(format!(
                    "开机启动更新失败（{}），设置意图已保存。",
                    code.stable().as_str()
                ));
            }
            let _ = self
                .handle
                .try_send(UiCommand::AutostartApplied(AutostartApplyOutcome {
                    desired_enabled: enabled,
                    observed: observed.clone(),
                }));
        }
        let after = self
            .wait(Duration::from_secs(2), |s| {
                s.settings.persistence != dji4g_application::SettingsPersistenceState::Saving
                    && !matches!(s.settings.autostart, AutostartStatus::Saving { .. })
            })
            .unwrap_or_else(|_| self.snapshot());
        save_result?;
        log_result?;
        if let Some(message) = autostart_failure {
            return Err(BridgeError::new(
                "AUTOSTART_APPLY_FAILED",
                Kind::Storage,
                message,
            ));
        }
        // Core may not publish a new settings revision on a no-op patch; still verify disk readback.
        if let Some(paths) = self
            .runtime
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .paths
            .clone()
        {
            let readback = settings::load_config(&paths)?;
            if readback.config != next {
                return Err(BridgeError::new(
                    "SETTINGS_READBACK_MISMATCH",
                    Kind::Storage,
                    "写入后的设置回读不一致，请重试。",
                ));
            }
        }
        crate::logging::append_event("settings_saved");
        Ok(view::SettingsDto::from_core(&after.settings))
    }

    pub(crate) fn prepare_action(&self, request: ActionPrepare) -> Result<PlanDto, BridgeError> {
        let action = request.into_action()?;
        let mut ops = self.operations.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        if ops.plan.as_ref().is_some_and(|p| p.expires_at > now) {
            return Err(BridgeError::new(
                "PLAN_ALREADY_PENDING",
                Kind::Conflict,
                "已有待确认的计划；请先确认或取消。",
            ));
        }
        let before = self.snapshot();
        let feedback_seq = before.feedback.as_ref().map_or(0, |f| f.seq);
        let old_core = before.prepared_action.as_ref().map(|p| p.id.get());
        let summary = match &action {
            ActionKind::RenewDhcp => "更新 DHCP 租约".to_owned(),
            ActionKind::RestartAdapter => "重启网络适配器".to_owned(),
            ActionKind::ReenumerateDevice => "重新枚举设备".to_owned(),
            ActionKind::RestartModule => "重启通信模组".to_owned(),
            ActionKind::EditApn { cid, apn } => {
                format!("修改 CID {cid} 的 APN 为 {}", apn.as_str())
            }
            ActionKind::SetVerifiedUsbNetworkProfile { profile } => {
                format!("切换已验证的 USB 网络模式（{profile:?}）")
            }
            ActionKind::ToggleHotspot { enabled } => {
                if *enabled {
                    "开启热点".into()
                } else {
                    "关闭热点".into()
                }
            }
            ActionKind::ApplyDnsProfile { .. } => "应用 DNS 配置".to_owned(),
            ActionKind::Refresh => {
                return Err(BridgeError::new(
                    "INVALID_ACTION",
                    Kind::InvalidInput,
                    "刷新无需确认计划。",
                ));
            }
        };
        let id = ops.next_plan;
        ops.next_plan = id + 1;
        ops.plan = Some(PendingPlan {
            id,
            core_id: 0,
            expert_id: None,
            kind: PlanKind::Action,
            frozen: Frozen::Action,
            expires_at: now + PLAN_TTL,
            summary,
        });
        let sent = self
            .handle
            .try_send(UiCommand::PrepareAction { request: action });
        let result = self.wait(Duration::from_secs(2), |s| {
            s.prepared_action.as_ref().map(|p| p.id.get()) != old_core
                || s.feedback.as_ref().is_some_and(|f| f.seq > feedback_seq)
        });
        drop(ops);
        let snap = match (sent, result) {
            (Ok(_), Ok(snap)) => snap,
            (_, Err(e)) => {
                self.operations.lock().unwrap().plan = None;
                return Err(e);
            }
            (Err(_), Ok(snap)) => snap,
        };
        let lang = language(&snap.settings);
        if let Some(f) = snap.feedback.as_ref().filter(|f| f.seq > feedback_seq) {
            self.operations.lock().unwrap().plan = None;
            return Err(rejected(f.code.stable().as_str(), &lang));
        }
        let Some(p) = snap.prepared_action.as_ref() else {
            self.operations.lock().unwrap().plan = None;
            return Err(BridgeError::new(
                "CORE_RESULT_PENDING",
                Kind::Core,
                "核心尚未公布可确认的动作计划。",
            ));
        };
        if !matches!(
            p.state,
            dji4g_application::PreparedActionState::AwaitingConfirmation
        ) {
            self.operations.lock().unwrap().plan = None;
            return Err(BridgeError::new(
                "PLAN_INVALIDATED",
                Kind::Expired,
                "动作证据已变化，请刷新后重新预检。",
            ));
        }
        let expires = Instant::now()
            + p.expires_at
                .duration_since(SystemTime::now())
                .unwrap_or(Duration::ZERO);
        let mut ops = self.operations.lock().unwrap();
        let Some(pending) = ops
            .plan
            .as_mut()
            .filter(|v| v.id == id && expires > Instant::now())
        else {
            ops.plan = None;
            return Err(BridgeError::new(
                "PLAN_INVALIDATED",
                Kind::Expired,
                "动作计划已过期，请重新预检。",
            ));
        };
        pending.core_id = p.id.get();
        pending.expert_id = None;
        pending.expires_at = expires;
        Ok(PlanDto::from(pending, Instant::now()))
    }
    fn take_plan(&self, id: u128) -> Result<PendingPlan, BridgeError> {
        let mut ops = self.operations.lock().unwrap_or_else(|e| e.into_inner());
        let Some(p) = ops.plan.as_ref() else {
            return Err(BridgeError::new(
                "PLAN_NOT_FOUND",
                Kind::NotFound,
                "计划不存在或已经处理。",
            ));
        };
        if p.id != id {
            return Err(BridgeError::new(
                "PLAN_NOT_FOUND",
                Kind::NotFound,
                "计划不存在或不属于当前会话。",
            ));
        }
        if p.expires_at <= Instant::now() {
            ops.plan = None;
            return Err(BridgeError::new(
                "PLAN_EXPIRED",
                Kind::Expired,
                "计划已过期，请重新申请。",
            ));
        }
        Ok(ops.plan.take().unwrap())
    }
    fn restore_plan(&self, p: PendingPlan) {
        let mut ops = self.operations.lock().unwrap_or_else(|e| e.into_inner());
        if ops.plan.is_none() {
            ops.plan = Some(p);
        }
    }
    fn insert_plan(&self, mut p: PendingPlan) -> Result<PlanDto, BridgeError> {
        let now = Instant::now();
        let mut ops = self.operations.lock().unwrap_or_else(|e| e.into_inner());
        if ops.plan.as_ref().is_some_and(|q| q.expires_at > now) {
            return Err(BridgeError::new(
                "PLAN_ALREADY_PENDING",
                Kind::Conflict,
                "已有待确认的计划；请先确认或取消。",
            ));
        }
        let dto = PlanDto::from(&p, now);
        p.expires_at = now + PLAN_TTL;
        ops.plan = Some(p);
        Ok(dto)
    }

    pub(crate) fn confirm_action(&self, plan_id: &str) -> Result<ReceiptDto, BridgeError> {
        let p = self.take_plan(parse_plan(plan_id)?)?;
        if p.kind != PlanKind::Action {
            self.restore_plan(p.clone());
            return Err(BridgeError::new(
                "PLAN_KIND_MISMATCH",
                Kind::InvalidInput,
                "该 ID 不是设备动作计划。",
            ));
        }
        let before = self.snapshot();
        let prev_feedback = before.feedback.as_ref().map_or(0, |f| f.seq);
        let sent = self.handle.try_send(UiCommand::ConfirmAction {
            id: ActionPlanId::from_u128(p.core_id),
        });
        if sent.is_err() {
            // Once confirmed, a failed core revalidation retires the plan. Never restore it.
            let _ = self.wait(Duration::from_millis(350), |s| {
                s.feedback.as_ref().is_some_and(|f| f.seq > prev_feedback)
            });
            let snap = self.snapshot();
            if let Some(f) = snap.feedback.as_ref().filter(|f| f.seq > prev_feedback) {
                return Err(rejected(
                    f.code.stable().as_str(),
                    &language(&snap.settings),
                ));
            }
            return Err(BridgeError::new(
                "CONFIRM_NOT_ACCEPTED",
                Kind::Core,
                "核心未受理确认；请查看最新状态，避免重复提交。",
            ));
        }
        Ok(ReceiptDto { accepted: true })
    }
    pub(crate) fn cancel_plan(&self, plan_id: &str) -> Result<ReceiptDto, BridgeError> {
        let p = self.take_plan(parse_plan(plan_id)?)?;
        match p.kind {
            PlanKind::Action => {
                self.handle
                    .try_send(UiCommand::CancelAction {
                        id: ActionPlanId::from_u128(p.core_id),
                    })
                    .map_err(|_| {
                        BridgeError::new(
                            "CANCEL_NOT_ACCEPTED",
                            Kind::Core,
                            "无法送达核心取消命令；请刷新状态。",
                        )
                    })?;
            }
            PlanKind::Expert => {
                self.send(UiCommand::CancelExpertToolPlan {
                    id: p.expert_id.ok_or_else(|| {
                        BridgeError::new("PLAN_INVALID", Kind::Core, "专家计划没有核心 ID。")
                    })?,
                })?;
            }
            PlanKind::SmsSend | PlanKind::SmsDelete => { /* confirmation has not been sent; dropping the frozen plan cancels it. */
            }
        }
        Ok(ReceiptDto { accepted: true })
    }
    pub(crate) fn prepare_sms_send(
        &self,
        recipient: String,
        body: String,
    ) -> Result<PlanDto, BridgeError> {
        dji4g_at_protocol::build_ucs2_submit(&recipient, &body).map_err(|_| {
            BridgeError::new(
                "INVALID_SMS",
                Kind::InvalidInput,
                "收件人或短信正文不符合发送要求；请核对号码格式与正文长度。",
            )
        })?;
        let id = {
            let mut ops = self.operations.lock().unwrap();
            ops.next_plan += 1;
            ops.next_plan
        };
        let snapshot = self.snapshot();
        let device = snapshot
            .app
            .device
            .as_ref()
            .filter(|d| d.identity.allows_controlled_actions())
            .ok_or_else(|| BridgeError::new("SMS_DEVICE", Kind::Unsupported, "当前模组不可发送。"))?
            .epoch
            .0;
        let sim = snapshot.sim_epoch;
        let summary = format!(
            "向 {} 发送短信（{} 个字符）",
            mask_recipient(&recipient),
            body.chars().count()
        );
        self.insert_plan(PendingPlan {
            id,
            core_id: 0,
            expert_id: None,
            kind: PlanKind::SmsSend,
            frozen: Frozen::SmsSend {
                recipient,
                body,
                device,
                sim,
            },
            expires_at: Instant::now() + PLAN_TTL,
            summary,
        })
    }
    pub(crate) fn confirm_sms_send(&self, plan_id: &str) -> Result<ReceiptDto, BridgeError> {
        let p = self.take_plan(parse_plan(plan_id)?)?;
        if p.kind != PlanKind::SmsSend {
            self.restore_plan(p.clone());
            return Err(BridgeError::new(
                "PLAN_KIND_MISMATCH",
                Kind::InvalidInput,
                "该计划不是短信发送计划。",
            ));
        }
        let Frozen::SmsSend {
            recipient,
            body,
            device,
            sim,
        } = p.frozen
        else {
            return Err(BridgeError::new(
                "PLAN_KIND_MISMATCH",
                Kind::InvalidInput,
                "该计划不是短信发送计划。",
            ));
        };
        let before = self.snapshot();
        if before.sim_epoch != sim || before.app.device.as_ref().map(|d| d.epoch.0) != Some(device)
        {
            return Err(BridgeError::new(
                "SMS_CONTEXT_CHANGED",
                Kind::Conflict,
                "设备或 SIM 已变化，请重新核对。",
            ));
        }
        let prev_send = before.sms_send.as_ref().map(|s| s.request_id);
        let prev_feedback = before.feedback.as_ref().map_or(0, |f| f.seq);
        if let Err(e) = self.send(UiCommand::SmsSend { recipient, body }) {
            let _ = self.wait(Duration::from_millis(350), |s| {
                s.feedback.as_ref().is_some_and(|f| {
                    f.seq > prev_feedback
                        || s.sms_send
                            .as_ref()
                            .is_some_and(|v| Some(v.request_id) != prev_send)
                })
            });
            let now = self.snapshot();
            if let Some(f) = now.feedback.as_ref().filter(|f| f.seq > prev_feedback) {
                return Err(rejected(f.code.stable().as_str(), &language(&now.settings)));
            }
            return Err(e);
        }
        Ok(ReceiptDto { accepted: true })
    }
    pub(crate) fn prepare_sms_delete(
        &self,
        storage: String,
        index: u32,
    ) -> Result<PlanDto, BridgeError> {
        let snap = self.snapshot();
        let row = snap
            .sms_messages
            .iter()
            .find(|r| r.message.storage.0 == storage && r.message.index == index)
            .ok_or_else(|| {
                BridgeError::new(
                    "SMS_NOT_FOUND",
                    Kind::NotFound,
                    "该短信已不在当前会话的快照中，请刷新。",
                )
            })?;
        if !row.delete_allowed || row.fragments.is_empty() {
            return Err(BridgeError::new(
                "SMS_DELETE_NOT_ALLOWED",
                Kind::InvalidInput,
                "这条短信不允许删除，或当前证据不足。",
            ));
        }
        let keys = row.fragments.clone();
        let id = {
            let mut ops = self.operations.lock().unwrap();
            ops.next_plan += 1;
            ops.next_plan
        };
        let summary = format!(
            "从 {storage} 存储删除这条短信（{} 个分片，不可恢复）",
            keys.len()
        );
        self.insert_plan(PendingPlan {
            id,
            core_id: 0,
            expert_id: None,
            kind: PlanKind::SmsDelete,
            frozen: Frozen::SmsDelete { keys },
            expires_at: Instant::now() + PLAN_TTL,
            summary,
        })
    }
    pub(crate) fn confirm_sms_delete(&self, plan_id: &str) -> Result<ReceiptDto, BridgeError> {
        let p = self.take_plan(parse_plan(plan_id)?)?;
        if p.kind != PlanKind::SmsDelete {
            self.restore_plan(p.clone());
            return Err(BridgeError::new(
                "PLAN_KIND_MISMATCH",
                Kind::InvalidInput,
                "该计划不是短信删除计划。",
            ));
        }
        let Frozen::SmsDelete { keys } = p.frozen else {
            return Err(BridgeError::new(
                "PLAN_KIND_MISMATCH",
                Kind::InvalidInput,
                "该计划不是短信删除计划。",
            ));
        };
        let before = self.snapshot();
        let prev_feedback = before.feedback.as_ref().map_or(0, |f| f.seq);
        if let Err(e) = self.send(UiCommand::SmsDelete { fragments: keys }) {
            let _ = self.wait(Duration::from_millis(350), |s| {
                s.feedback.as_ref().is_some_and(|f| f.seq > prev_feedback)
            });
            let now = self.snapshot();
            if let Some(f) = now.feedback.as_ref().filter(|f| f.seq > prev_feedback) {
                return Err(rejected(f.code.stable().as_str(), &language(&now.settings)));
            }
            return Err(e);
        }
        Ok(ReceiptDto { accepted: true })
    }
    pub(crate) fn prepare_expert_tool(&self, line: String) -> Result<PlanDto, BridgeError> {
        let validated = ValidatedToolLine::parse(&line).map_err(|err| {
            BridgeError::new(
                "TOOL_LINE_REJECTED",
                Kind::InvalidInput,
                format!("指令未通过设备工具校验（{}），未创建计划。", err.code()),
            )
        })?;
        let before = self.snapshot();
        let old_pending = before.device_tools.pending_expert.as_ref().map(|p| p.id);
        let prev_fb = before.feedback.as_ref().map_or(0, |f| f.seq);
        let (id, sent) = {
            let mut ops = self.operations.lock().unwrap();
            if ops.reserved_expert
                || ops
                    .plan
                    .as_ref()
                    .is_some_and(|p| p.expires_at > Instant::now())
            {
                return Err(BridgeError::new(
                    "PLAN_ALREADY_PENDING",
                    Kind::Conflict,
                    "已有待确认的计划；请先确认或取消。",
                ));
            }
            ops.reserved_expert = true;
            let id = ops.next_plan;
            ops.next_plan += 1;
            (
                id,
                self.handle
                    .try_send(UiCommand::PrepareExpertTool { line: validated }),
            )
        };
        let result = self.wait(Duration::from_secs(2), |s| {
            s.device_tools.pending_expert.as_ref().map(|p| p.id) != old_pending
                || s.feedback.as_ref().is_some_and(|f| f.seq > prev_fb)
        });
        let snap = match (sent, result) {
            (Ok(_), Ok(snap)) => snap,
            (_, Err(e)) => {
                self.operations.lock().unwrap().reserved_expert = false;
                return Err(e);
            }
            (Err(_), Ok(snap)) => snap,
        };
        let cleanup = || {
            self.operations.lock().unwrap().reserved_expert = false;
        };
        if let Some(f) = snap.feedback.as_ref().filter(|f| f.seq > prev_fb) {
            cleanup();
            return Err(rejected(
                f.code.stable().as_str(),
                &language(&snap.settings),
            ));
        }
        let Some(p) = snap
            .device_tools
            .pending_expert
            .as_ref()
            .filter(|p| Some(p.id) != old_pending)
        else {
            cleanup();
            return Err(BridgeError::new(
                "TOOL_PREPARE_NOT_ACCEPTED",
                Kind::Core,
                "核心没有创建可确认的专家计划；请确认设备已就绪且不是只读模块。",
            ));
        };
        let expires = Instant::now()
            + p.expires_at
                .duration_since(SystemTime::now())
                .unwrap_or(Duration::ZERO);
        let text = p.line.expose_for_confirmation().to_owned();
        if expires <= Instant::now() {
            cleanup();
            return Err(BridgeError::new(
                "PLAN_EXPIRED",
                Kind::Expired,
                "专家计划已过期，请重新申请。",
            ));
        }
        let dto = PlanDto {
            plan_id: id.to_string(),
            summary: format!("专家工具指令：{text}"),
            expires_in_secs: expires.saturating_duration_since(Instant::now()).as_secs(),
            expires_at_unix_ms: unix_ms(
                SystemTime::now() + expires.saturating_duration_since(Instant::now()),
            ),
            kind: "expert",
        };
        let mut ops = self.operations.lock().unwrap();
        if ops
            .plan
            .as_ref()
            .is_some_and(|q| q.expires_at > Instant::now())
        {
            drop(ops);
            cleanup();
            return Err(BridgeError::new(
                "PLAN_ALREADY_PENDING",
                Kind::Conflict,
                "已有待确认的计划；请先确认或取消。",
            ));
        }
        ops.reserved_expert = false;
        ops.plan = Some(PendingPlan {
            id,
            core_id: p.id as u128,
            expert_id: Some(p.id),
            kind: PlanKind::Expert,
            frozen: Frozen::Expert,
            expires_at: expires,
            summary: dto.summary.clone(),
        });
        drop(ops);
        Ok(dto)
    }
    pub(crate) fn confirm_expert_tool(&self, plan_id: &str) -> Result<ReceiptDto, BridgeError> {
        let p = self.take_plan(parse_plan(plan_id)?)?;
        if p.kind != PlanKind::Expert {
            self.restore_plan(p.clone());
            return Err(BridgeError::new(
                "PLAN_KIND_MISMATCH",
                Kind::InvalidInput,
                "该计划不是专家工具计划。",
            ));
        }
        let before = self.snapshot();
        let prev_fb = before.feedback.as_ref().map_or(0, |f| f.seq);
        let prev_task = before
            .device_tools
            .task
            .as_ref()
            .map(|t| (t.operation, t.phase));
        if let Err(e) = self.send(UiCommand::ConfirmExpertTool {
            id: p.expert_id.ok_or_else(|| {
                BridgeError::new("PLAN_INVALID", Kind::Core, "专家计划没有核心 ID。")
            })?,
        }) {
            let _ = self.wait(Duration::from_millis(350), |s| {
                s.feedback.as_ref().is_some_and(|f| f.seq > prev_fb)
                    || s.device_tools.task.as_ref().map(|t| (t.operation, t.phase)) != prev_task
            });
            let now = self.snapshot();
            if let Some(f) = now.feedback.as_ref().filter(|f| f.seq > prev_fb) {
                return Err(rejected(f.code.stable().as_str(), &language(&now.settings)));
            }
            return Err(e);
        }
        Ok(ReceiptDto { accepted: true })
    }
}

/// Pure update comparison. No artifact is downloaded or executed and no signature is implied.
#[derive(Serialize, Clone, Debug, PartialEq, Eq, serde::Deserialize)]
pub(super) struct PublicRelease {
    pub tag_name: Option<String>,
    pub html_url: Option<String>,
    pub published_at: Option<String>,
    pub body: Option<String>,
    pub draft: Option<bool>,
    pub prerelease: Option<bool>,
}
fn urlencode_tag(tag: &str) -> String {
    tag.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-._".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}
pub(super) fn update_from_release(current: &str, release: PublicRelease) -> UpdateDto {
    let Some(tag) = release.tag_name.as_deref().filter(|s| s.len() <= 128) else {
        return update_error(current, "上游发布缺少版本标签。");
    };
    if release.draft == Some(true) {
        return update_error(current, "上游最新发布是草稿，暂不可用。");
    }
    if release.prerelease == Some(true) {
        return update_error(current, "上游最新发布是预发布版本，此只读检查不自动采用。");
    }
    let latest = match (
        semver::Version::parse(current.trim_start_matches('v')),
        semver::Version::parse(tag.trim_start_matches('v')),
    ) {
        (Ok(cur), Ok(remote)) => {
            if remote > cur {
                remote
            } else {
                cur
            }
        }
        _ => return update_error(current, "版本号格式无法比较。"),
    };
    let newer = latest.to_string() != current.trim_start_matches('v');
    let trusted_url = release
        .html_url
        .as_deref()
        .filter(|u| is_allowed_release_url(u))
        .map(str::to_owned)
        .unwrap_or_else(|| format!("{RELEASES_WEB}{}", urlencode_tag(tag)));
    UpdateDto {
        current_version: current.to_owned(),
        latest_version: Some(latest.to_string()),
        available: newer,
        status: if newer {
            "update_available"
        } else {
            "up_to_date"
        },
        release_url: Some(trusted_url),
        published_at: release.published_at.filter(|s| s.len() <= 64),
        notes: release.body.map(|s| s.chars().take(2000).collect()),
        message: Some(
            if newer {
                "发现新版，可在浏览器打开发布页手动下载。本检查不校验安装包签名，也不自动安装。"
            } else {
                "当前已是此发布渠道的最新版本。"
            }
            .into(),
        ),
        signature_verified: false,
        auto_install: false,
    }
}
fn update_error(current: &str, reason: &str) -> UpdateDto {
    UpdateDto {
        current_version: current.to_owned(),
        latest_version: None,
        available: false,
        status: "error",
        release_url: Some("https://github.com/zhu-hailin/dji4g-gen1-panel/releases".into()),
        published_at: None,
        notes: None,
        message: Some(format!("检查更新失败：{reason}")),
        signature_verified: false,
        auto_install: false,
    }
}
pub(crate) fn is_allowed_release_url(raw: &str) -> bool {
    // Only HTTPS GitHub, no userinfo/port/non-standard path traversal, and only this project's release pages.
    if raw == RELEASE_API {
        return true;
    }
    let Ok(url) = url::Url::parse(raw) else {
        return false;
    };
    url.scheme() == "https"
        && url.host_str() == Some("github.com")
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url
            .path()
            .starts_with("/zhu-hailin/dji4g-gen1-panel/releases/")
        && !url
            .path()
            .split('/')
            .any(|part| part == ".." || part == ".")
        && url.fragment().is_none()
}
#[tauri::command]
pub fn check_update() -> Result<UpdateDto, Value> {
    let current = env!("CARGO_PKG_VERSION");
    let client = match reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("dji4g-readonly-update-check/1.0")
        .build()
    {
        Ok(v) => v,
        Err(_) => return Ok(update_error(current, "只读网络客户端初始化失败。")),
    };
    let response = match client
        .get(RELEASE_API)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send()
    {
        Ok(v) => v,
        Err(_) => return Ok(update_error(current, "未能访问 GitHub 公共发布接口。")),
    };
    if response.status() != reqwest::StatusCode::OK {
        return Ok(update_error(
            current,
            &format!("GitHub 返回状态 {}。", response.status().as_u16()),
        ));
    }
    let release: PublicRelease = match response.json() {
        Ok(v) => v,
        Err(_) => return Ok(update_error(current, "上游响应不是预期的公开版本信息。")),
    };
    Ok(update_from_release(current, release))
}
#[tauri::command]
pub fn open_release(url: String) -> Result<ReceiptDto, Value> {
    if !is_allowed_release_url(&url) {
        return Err(error(BridgeError::new(
            "RELEASE_URL_NOT_ALLOWED",
            Kind::InvalidInput,
            "只允许打开本项目官方 GitHub Releases 的 HTTPS 链接。",
        )));
    }
    open::that(url).map_err(|_| {
        error(BridgeError::new(
            "OPEN_RELEASE_FAILED",
            Kind::Storage,
            "未能调用系统浏览器打开官方发布页。",
        ))
    })?;
    Ok(ReceiptDto { accepted: true })
}

async fn save_with_dialog(
    app: AppHandle,
    name: String,
    bytes: Vec<u8>,
    kind: &'static str,
) -> Result<ExportDto, Value> {
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
    app.dialog()
        .file()
        .add_filter("JSON", &["json"])
        .set_file_name(&name)
        .save_file(move |path| {
            let _ = tx.send(path.map(|p| p.to_string()));
        });
    let Some(path) = rx.await.ok().flatten() else {
        return Ok(ExportDto {
            path: None,
            redacted: true,
            message: Some("已取消导出。".into()),
            cancelled: true,
        });
    };
    let selected = std::path::PathBuf::from(path);
    if selected.as_os_str().is_empty() {
        return Ok(ExportDto {
            path: None,
            redacted: true,
            message: Some("已取消导出。".into()),
            cancelled: true,
        });
    }
    // Fill-in file created by the native save dialog is replaced with the exact allowlisted JSON.
    std::fs::write(&selected, bytes).map_err(|_| {
        error(BridgeError::new(
            "EXPORT_WRITE_FAILED",
            Kind::Storage,
            "未能写入导出文件，请检查所选路径。",
        ))
    })?;
    crate::logging::append_event(&format!("explicit_export kind={kind}"));
    Ok(ExportDto {
        path: Some(selected.to_string_lossy().into_owned()),
        redacted: true,
        message: Some("已导出仅含白名单字段的 JSON；不包含短信正文、号码或密钥。".into()),
        cancelled: false,
    })
}
#[tauri::command]
pub async fn save_diagnostics(app: AppHandle) -> Result<ExportDto, Value> {
    let service = Arc::clone(&app.state::<BackendState>().service);
    let snap = service.snapshot();
    let mut payload = view::diagnostics(&snap, SystemTime::now());
    if let Some(probe) = service.probe_view(&snap).filter(|p| p["captured"] == true) {
        payload["feature_status"] = json!([{"id":"Cnum","status":probe["numbers_status"]},{"id":"Qccid","status":probe["iccid_status"]}]);
        payload["device_probes"] = json!({"iccid":probe["iccid_status"],"number":probe["numbers_status"],"serving_cell":probe["serving_cell_status"]});
    }
    let bytes = serde_json::to_vec_pretty(&payload).map_err(|_| {
        error(BridgeError::new(
            "EXPORT_ENCODE_FAILED",
            Kind::Core,
            "无法编码诊断报告。",
        ))
    })?;
    let stamp = unix_ms(SystemTime::now());
    save_with_dialog(
        app,
        format!("dji4g-diagnostics-{stamp}.json"),
        bytes,
        "diagnostics",
    )
    .await
}
/// A still smaller privacy summary: only enum statuses/counters, never tool transcripts or SMS.
pub fn privacy_summary(snapshot: &ControllerSnapshot, now: SystemTime) -> Value {
    let app = &snapshot.app;
    json!({ "schema": "dji4g-privacy-summary-v1", "created_at_unix_ms": view::epoch_millis(now), "app_version": env!("CARGO_PKG_VERSION"),
        "checks": snapshot.diagnostics.iter().map(|d| json!({"id": format!("{:?}", d.id), "state": match &d.state { dji4g_application::DiagnosticCheckState::Passed => "passed".into(), dji4g_application::DiagnosticCheckState::Running { .. } => "running".into(), dji4g_application::DiagnosticCheckState::Failed { code } => format!("failed:{}", code.stable().as_str()), dji4g_application::DiagnosticCheckState::Unavailable { code } => format!("unavailable:{}", code.stable().as_str()), dji4g_application::DiagnosticCheckState::Expired => "expired".into(), dji4g_application::DiagnosticCheckState::Unexecuted { .. } => "unexecuted".into() } })).collect::<Vec<_>>(),
        "availability": format!("{:?}", app.availability), "freshness": format!("{:?}", app.freshness),
        "sms_counts": { "stored": snapshot.sms_inbox.message_count, "unread": snapshot.sms_inbox.unread_count, "incomplete": snapshot.sms_inbox.has_incomplete, "evicted": snapshot.sms_inbox.evicted },
        "tool_capability_count": snapshot.device_tools.capabilities.len(), "tool_history_count": snapshot.device_tools.history.len(),
        "excluded": ["sms_bodies", "phone_numbers", "device_identifiers", "logs", "credentials", "network_addresses", "tool_transcripts", "raw_at_commands"] })
}
#[tauri::command]
pub async fn export_privacy(app: AppHandle) -> Result<ExportDto, Value> {
    let service = Arc::clone(&app.state::<BackendState>().service);
    let payload = privacy_summary(&service.snapshot(), SystemTime::now());
    let bytes = serde_json::to_vec_pretty(&payload).map_err(|_| {
        error(BridgeError::new(
            "EXPORT_ENCODE_FAILED",
            Kind::Core,
            "无法编码隐私摘要。",
        ))
    })?;
    let stamp = unix_ms(SystemTime::now());
    save_with_dialog(app, format!("dji4g-privacy-{stamp}.json"), bytes, "privacy").await
}
