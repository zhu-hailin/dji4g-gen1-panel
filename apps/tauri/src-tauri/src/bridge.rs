//! Tauri bridge: the native runner owns all device I/O. This boundary validates and freezes
//! UI intent and submits the real core commands; it never implements a transport or a bypass.
use crate::{
    config::{ConfigPaths, ConfigV1},
    proxy_repair::ProductionHostNetwork,
    runtime::ProductionComposition,
    settings::{self, *},
    view::{self, BridgeError, ErrorCode as Kind},
};
use dji4g_application::{ActionKind, ControllerHandle, ControllerSnapshot, UiCommand, UiSendError};
use dji4g_at_protocol::ToolReadId;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const RELEASE_API: &str =
    "https://api.github.com/repos/zhu-hailin/dji4g-gen1-panel/releases/latest";
const RELEASES_WEB: &str = "https://github.com/zhu-hailin/dji4g-gen1-panel/releases/tag/";
const PLAN_TTL: Duration = Duration::from_secs(30);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PlanKind {
    Action,
    SmsSend,
    SmsDelete,
    Expert,
}
impl PlanKind {
    fn code(self) -> &'static str {
        match self {
            Self::Action => "action",
            Self::SmsSend => "sms_send",
            Self::SmsDelete => "sms_delete",
            Self::Expert => "expert",
        }
    }
}
#[derive(Clone)]
pub enum Frozen {
    Action,
    SmsSend {
        recipient: String,
        body: String,
        device: u64,
        sim: u64,
    },
    SmsDelete {
        keys: Vec<dji4g_domain::SmsFragmentKey>,
    },
    Expert,
}
#[derive(Clone)]
pub struct PendingPlan {
    pub id: u128,
    pub core_id: u128,
    pub expert_id: Option<u64>,
    pub kind: PlanKind,
    pub frozen: Frozen,
    pub expires_at: Instant,
    pub summary: String,
}
#[derive(Serialize)]
pub struct PlanDto {
    pub plan_id: String,
    pub summary: String,
    pub expires_in_secs: u64,
    pub expires_at_unix_ms: u64,
    pub kind: &'static str,
}
impl PlanDto {
    fn from(p: &PendingPlan, now: Instant) -> Self {
        Self {
            plan_id: p.id.to_string(),
            summary: p.summary.clone(),
            expires_in_secs: p.expires_at.saturating_duration_since(now).as_secs(),
            expires_at_unix_ms: unix_ms(
                SystemTime::now() + p.expires_at.saturating_duration_since(now),
            ),
            kind: p.kind.code(),
        }
    }
}
fn unix_ms(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH)
        .unwrap_or(Duration::ZERO)
        .as_millis()
        .min(u128::from(u64::MAX)) as u64
}
#[derive(Serialize)]
pub struct ReceiptDto {
    pub accepted: bool,
}

/// Strict wire enum for reviewed actions. Unknown fields are rejected by serde.
#[derive(Serialize, Clone, Debug)]
#[serde(tag = "kind")]
pub enum ActionInput {
    #[serde(rename = "refresh")]
    Refresh,
    #[serde(rename = "check_module_network")]
    CheckModuleNetwork {},
    #[serde(rename = "inspect_host_network")]
    InspectHostNetwork {},
    #[serde(rename = "sms_refresh")]
    SmsRefresh,
    #[serde(rename = "sms_cancel_read")]
    SmsCancelRead {},
    #[serde(rename = "run_tool_read")]
    RunToolRead { id: String },
    #[serde(rename = "probe_device_tools")]
    ProbeDeviceTools {},
    #[serde(rename = "clear_tool_history")]
    ClearToolHistory {},
    #[serde(rename = "dismiss_operation")]
    DismissOperation { operation_id: String },
    #[serde(rename = "sms_read")]
    SmsRead { index: u32 },
    #[serde(rename = "sms_read_storage")]
    SmsReadStorage { storage: String },
}
/// Serde's internally-tagged variants silently ignore extra keys. Parse the outer map first
/// and enforce exact key sets, then use the ordinary field type validation for each variant.
impl<'de> Deserialize<'de> for ActionInput {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        use serde::de::Error;
        let serde_error = <D::Error as Error>::custom;
        let value = Value::deserialize(deserializer)?;
        let object = value
            .as_object()
            .ok_or_else(|| serde_error("action must be an object"))?;
        let kind = object
            .get("kind")
            .and_then(Value::as_str)
            .ok_or_else(|| serde_error("missing string kind"))?;
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Empty {
            #[serde(rename = "kind")]
            _kind: String,
        }
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Id {
            #[serde(rename = "kind")]
            _kind: String,
            id: String,
        }
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Operation {
            #[serde(rename = "kind")]
            _kind: String,
            operation_id: String,
        }
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Index {
            #[serde(rename = "kind")]
            _kind: String,
            index: u32,
        }
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Storage {
            #[serde(rename = "kind")]
            _kind: String,
            storage: String,
        }
        match canonical(kind).as_str() {
            "refresh" => {
                serde_json::from_value::<Empty>(value).map_err(D::Error::custom)?;
                Ok(Self::Refresh)
            }
            "checkmodulenetwork" => {
                serde_json::from_value::<Empty>(value).map_err(D::Error::custom)?;
                Ok(Self::CheckModuleNetwork {})
            }
            "inspecthostnetwork" => {
                serde_json::from_value::<Empty>(value).map_err(D::Error::custom)?;
                Ok(Self::InspectHostNetwork {})
            }
            "smsrefresh" => {
                serde_json::from_value::<Empty>(value).map_err(D::Error::custom)?;
                Ok(Self::SmsRefresh)
            }
            "smscancelread" => {
                serde_json::from_value::<Empty>(value).map_err(D::Error::custom)?;
                Ok(Self::SmsCancelRead {})
            }
            "runtoolread" => {
                let v: Id = serde_json::from_value(value).map_err(D::Error::custom)?;
                Ok(Self::RunToolRead { id: v.id })
            }
            "probedevicetools" => {
                serde_json::from_value::<Empty>(value).map_err(D::Error::custom)?;
                Ok(Self::ProbeDeviceTools {})
            }
            "cleartoolhistory" => {
                serde_json::from_value::<Empty>(value).map_err(D::Error::custom)?;
                Ok(Self::ClearToolHistory {})
            }
            "dismissoperation" => {
                let v: Operation = serde_json::from_value(value).map_err(D::Error::custom)?;
                Ok(Self::DismissOperation {
                    operation_id: v.operation_id,
                })
            }
            "smsread" => {
                let v: Index = serde_json::from_value(value).map_err(D::Error::custom)?;
                Ok(Self::SmsRead { index: v.index })
            }
            "smsreadstorage" => {
                let v: Storage = serde_json::from_value(value).map_err(D::Error::custom)?;
                Ok(Self::SmsReadStorage { storage: v.storage })
            }
            _ => Err(serde_error("unknown action")),
        }
    }
}
impl ActionInput {
    fn to_command(&self) -> Result<UiCommand, BridgeError> {
        Ok(match self {
            Self::Refresh => UiCommand::Refresh,
            Self::CheckModuleNetwork {} => UiCommand::CheckModuleNetwork {
                allow_probe_once: false,
            },
            Self::InspectHostNetwork {} => UiCommand::InspectHostNetwork,
            Self::SmsRefresh => UiCommand::SmsRefresh,
            Self::SmsCancelRead {} => UiCommand::SmsCancelRead,
            Self::RunToolRead { id } => UiCommand::RunToolRead {
                id: parse_read_id(id)?,
            },
            Self::ProbeDeviceTools {} => UiCommand::ProbeDeviceTools,
            Self::ClearToolHistory {} => UiCommand::ClearToolHistory,
            Self::DismissOperation { operation_id } => UiCommand::DismissOperation {
                operation_id: parse_id(operation_id, "operation_id")?,
            },
            Self::SmsRead { index } => UiCommand::SmsRead { index: *index },
            Self::SmsReadStorage { storage } => UiCommand::SmsReadStorage {
                storage: dji4g_domain::SmsStorageId(storage.clone()),
            },
        })
    }
}
fn parse_id(s: &str, field: &str) -> Result<u64, BridgeError> {
    if s.is_empty() || s.len() > 20 || s.starts_with('+') {
        return Err(BridgeError::new(
            "INVALID_ID",
            Kind::InvalidInput,
            format!("{field} 必须是核心签发的原始数字 ID。"),
        ));
    }
    s.parse::<u64>().ok().filter(|n| *n != 0).ok_or_else(|| {
        BridgeError::new(
            "INVALID_ID",
            Kind::InvalidInput,
            format!("{field} 必须是核心签发的原始数字 ID。"),
        )
    })
}
fn parse_plan(s: &str) -> Result<u128, BridgeError> {
    if s.is_empty() || s.len() > 50 || !s.bytes().all(|c| c.is_ascii_digit()) {
        return Err(BridgeError::new(
            "PLAN_NOT_FOUND",
            Kind::NotFound,
            "计划不存在，或不是本应用当前会话签发的 ID。",
        ));
    }
    s.parse::<u128>().ok().filter(|n| *n != 0).ok_or_else(|| {
        BridgeError::new(
            "PLAN_NOT_FOUND",
            Kind::NotFound,
            "计划不存在，或不是本应用当前会话签发的 ID。",
        )
    })
}
fn parse_read_id(s: &str) -> Result<ToolReadId, BridgeError> {
    fn normalized(s: &str) -> String {
        s.chars()
            .filter(|c| *c != '_' && *c != '-')
            .flat_map(char::to_lowercase)
            .collect()
    }
    let key = normalized(s);
    ToolReadId::ALL
        .into_iter()
        .find(|id| normalized(id.key()) == key)
        .ok_or_else(|| {
            BridgeError::new(
                "TOOL_READ_NOT_WHITELISTED",
                Kind::InvalidInput,
                "该读取项不在设备工具的只读白名单内。",
            )
        })
}

/// Reviewed prepare input. Only the closed core ActionKind variants are representable.
#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct ActionPrepare {
    pub action: String,
    #[serde(default)]
    pub cid: Option<u8>,
    #[serde(default)]
    pub apn: Option<String>,
    #[serde(default)]
    pub profile: Option<ProfileChoice>,
    #[serde(default)]
    pub enabled: Option<bool>,
    #[serde(default)]
    pub target: Option<String>,
}
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProfileChoice {
    DjiNdis,
    Ecm,
}
fn canonical(name: &str) -> String {
    name.chars()
        .filter(|c| *c != '_' && *c != '-')
        .flat_map(char::to_lowercase)
        .collect()
}
impl ActionPrepare {
    pub fn into_action(self) -> Result<ActionKind, BridgeError> {
        let key = canonical(&self.action);
        let invalid = |detail: &str| BridgeError::new("INVALID_ACTION", Kind::InvalidInput, detail);
        // Each branch checks its own field cardinality so unrelated values cannot be smuggled.
        let (action, expected) = match key.as_str() {
            "renewdhcp" => (ActionKind::RenewDhcp, 0),
            "restartadapter" => (ActionKind::RestartAdapter, 0),
            "reenumeratedevice" => (ActionKind::ReenumerateDevice, 0),
            "restartmodule" => (ActionKind::RestartModule, 0),
            "editapn" => {
                let cid = self
                    .cid
                    .ok_or_else(|| invalid("APN 修改缺少 CID（1–16）。"))?;
                dji4g_at_protocol::PdpContextId::try_from(cid)
                    .map_err(|_| invalid("APN 修改 CID 必须在 1–16 之间。"))?;
                let raw = self
                    .apn
                    .as_deref()
                    .ok_or_else(|| invalid("APN 修改缺少 APN。"))?;
                let apn = dji4g_at_protocol::Apn::try_from(raw)
                    .map_err(|e| invalid(e.code()))?
                    .as_str()
                    .to_owned();
                (ActionKind::EditApn { cid, apn }, 2)
            }
            "setverifiedusbnetworkprofile" | "setusbnetworkprofile" => (
                ActionKind::SetVerifiedUsbNetworkProfile {
                    profile: match self
                        .profile
                        .as_ref()
                        .ok_or_else(|| invalid("USB 网络模式缺少 profile。"))?
                    {
                        ProfileChoice::DjiNdis => dji4g_domain::UsbNetworkProfile::DjiNdis,
                        ProfileChoice::Ecm => dji4g_domain::UsbNetworkProfile::Ecm,
                    },
                },
                1,
            ),
            "togglehotspot" => (
                ActionKind::ToggleHotspot {
                    enabled: self
                        .enabled
                        .ok_or_else(|| invalid("热点操作缺少 enabled。"))?,
                },
                1,
            ),
            "applydnsprofile" => {
                let target = self
                    .target
                    .as_deref()
                    .or_else(|| self.action.strip_prefix("ApplyDnsProfile:"))
                    .ok_or_else(|| invalid("DNS 配置缺少 target。"))?;
                let profile = if canonical(target) == "automatic" {
                    dji4g_domain::DnsProfile::Automatic
                } else {
                    let servers = target
                        .split(',')
                        .map(|v| {
                            v.trim()
                                .parse::<std::net::IpAddr>()
                                .map_err(|_| invalid("DNS 服务器必须是合法 IP 列表。"))
                        })
                        .collect::<Result<Vec<_>, _>>()?;
                    if servers.is_empty() || servers.len() > 3 {
                        return Err(invalid("DNS 服务器列表长度无效。"));
                    }
                    dji4g_domain::DnsProfile::Static { servers }
                };
                (ActionKind::ApplyDnsProfile { profile }, 1)
            }
            _ => return Err(invalid("未知或未允许的设备动作。")),
        };
        let field_count = usize::from(self.cid.is_some())
            + usize::from(self.apn.is_some())
            + usize::from(self.profile.is_some())
            + usize::from(self.enabled.is_some())
            + usize::from(self.target.is_some());
        if field_count != expected {
            return Err(invalid("动作附带了不属于它的参数。"));
        }
        Ok(action)
    }
}

/// The runner is the sole device I/O owner. Only serializable native intents are kept here.
#[derive(Clone)]
pub struct NativeService {
    handle: Arc<ControllerHandle>,
    rx: dji4g_application::sync::watch::Receiver<Arc<ControllerSnapshot>>,
    runtime: Arc<Mutex<SettingsRuntime>>,
    feature_probe: Option<Arc<Mutex<crate::feature_probe::FeatureProbeState>>>,
    _logging: Option<Arc<crate::logging::LoggingGuard>>,
    running: Arc<AtomicBool>,
    operations: Arc<Mutex<Operations>>,
    settings_gate: Arc<Mutex<()>>,
}
#[derive(Default)]
struct Operations {
    plan: Option<PendingPlan>,
    next_plan: u128,
    last_revision: Option<(u64, u64)>,
    reserved_expert: bool,
}
#[cfg(test)]
pub struct TestRuntime {
    pub registry: Arc<MockRegistry>,
    pub paths: Option<ConfigPaths>,
}

fn core_kind(raw: &str) -> Kind {
    if raw.contains("busy") || raw.contains("pending") {
        Kind::Busy
    } else if raw.contains("expired")
        || raw.ends_with("_changed")
        || raw.contains("state_changed")
        || raw.contains("timeout")
    {
        Kind::Expired
    } else if raw.contains("read_only") || raw.contains("unknown_plan") {
        Kind::Unsupported
    } else {
        Kind::Core
    }
}
fn trace_code(code: &str) {
    crate::logging::append_event(&format!("native_request_rejected code={code}"));
}
fn run_blocking<F: std::future::Future<Output = ()>>(future: F) {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("runner runtime")
        .block_on(future);
}

impl NativeService {
    /// Called by run(): constructs real production ports and the original runner on a thread.
    pub fn finish_guide(&self) -> Result<(), String> {
        let _guard = self.settings_gate.lock().unwrap();
        let mut rt = self.runtime.lock().unwrap();
        let mut config = rt.config.clone();
        config.onboarding_completed = true;
        rt.save(&config).map_err(|e| e.message)
    }
    pub fn preferences(&self) -> ConfigV1 {
        self.runtime.lock().unwrap().config.clone()
    }
    pub fn set_archive(&self, enabled: bool) -> Result<(), String> {
        let _guard = self.settings_gate.lock().unwrap();
        let mut rt = self.runtime.lock().unwrap();
        let mut config = rt.config.clone();
        config.sms_archive_enabled = enabled;
        rt.save(&config).map_err(|e| e.message)
    }
    pub fn production() -> Self {
        let now = SystemTime::now();
        let paths = ConfigPaths::from_environment().ok();
        let loaded = paths.as_ref().and_then(|p| settings::load_config(p).ok());
        let config = loaded
            .as_ref()
            .map(|l| l.config.clone())
            .unwrap_or_default();
        let registry: Arc<dyn Registry> = Arc::new(WindowsRegistry);
        let initial_auto = match registry.status() {
            Ok(actual) => {
                let expected = if config.autostart {
                    dji4g_application::AutostartKnownState::Enabled
                } else {
                    dji4g_application::AutostartKnownState::Disabled
                };
                dji4g_application::AutostartStatus::Ready(if actual == expected {
                    actual
                } else {
                    dji4g_application::AutostartKnownState::Drift
                })
            }
            Err(code) => dji4g_application::AutostartStatus::Failed {
                code,
                previous: None,
            },
        };
        let logging = paths.as_ref().and_then(|p| {
            crate::logging::init_logging(crate::logging::LoggingConfig {
                directory: p.log_dir.clone(),
                level: config.log_level,
                ..crate::logging::LoggingConfig::default()
            })
            .ok()
        });
        if let Some(loaded) = loaded {
            crate::logging::append_event(&format!("tauri_startup config={}", loaded.notice));
        } else {
            crate::logging::append_event("settings_load_failed");
        }
        let composition = ProductionComposition::new(now);
        let feature_probe = composition.feature_probe_state();
        let (mut controller, ports) = composition.into_parts();
        controller.set_language(dji4g_application::LanguageCode::ZhCn);
        controller.set_theme(config.theme);
        controller.set_start_minimized(config.start_minimized);
        controller.set_active_probe(config.active_probe);
        controller.set_log_level(config.log_level);
        controller.set_autostart_state(initial_auto);
        let (handle, runner) = dji4g_application::ControllerRunner::new(controller);
        let runner = runner
            .with_ports(ports)
            .with_host_network_port(Arc::new(ProductionHostNetwork::default()));
        let rx = handle.subscribe();
        let running = Arc::new(AtomicBool::new(true));
        let alive = Arc::clone(&running);
        std::thread::Builder::new()
            .name("dji4g-controller".into())
            .spawn(move || {
                run_blocking(runner.run());
                alive.store(false, Ordering::Release);
            })
            .expect("start production runner");
        Self {
            handle: Arc::new(handle),
            rx,
            runtime: Arc::new(Mutex::new(SettingsRuntime::new(
                paths,
                config,
                registry.clone(),
            ))),
            feature_probe: Some(feature_probe),
            _logging: logging.map(Arc::new),
            running,
            operations: Arc::new(Mutex::new(Operations {
                next_plan: 1,
                ..Operations::default()
            })),
            settings_gate: Arc::new(Mutex::new(())),
        }
    }
    /// Actual Runner with fake clock/executor and no ports; never touches hardware or registry.
    #[cfg(test)]
    pub fn test_headless(config: ConfigV1, runtime: TestRuntime) -> Self {
        use dji4g_application::{
            AutostartStatus, Controller, ControllerRunner, FakeActionExecutor, FakeClock,
            ReducerState,
        };
        let now = SystemTime::UNIX_EPOCH;
        let mut controller = Controller::new(
            ReducerState::test_ready(now),
            Arc::new(FakeActionExecutor::new()),
            Arc::new(FakeClock::new(now)),
        );
        controller.set_language(dji4g_application::LanguageCode::ZhCn);
        controller.set_theme(config.theme);
        controller.set_start_minimized(config.start_minimized);
        controller.set_active_probe(config.active_probe);
        controller.set_log_level(config.log_level);
        controller.set_autostart_state(match runtime.registry.status() {
            Ok(v) => AutostartStatus::Ready(v),
            Err(code) => AutostartStatus::Failed {
                code,
                previous: None,
            },
        });
        let (handle, runner) = ControllerRunner::new(controller);
        let rx = handle.subscribe();
        let running = Arc::new(AtomicBool::new(true));
        let alive = Arc::clone(&running);
        std::thread::Builder::new()
            .name("dji4g-headless-test".into())
            .spawn(move || {
                run_blocking(runner.run());
                alive.store(false, Ordering::Release);
            })
            .expect("start headless runner");
        Self {
            handle: Arc::new(handle),
            rx,
            runtime: Arc::new(Mutex::new(SettingsRuntime::new(
                runtime.paths,
                config,
                runtime.registry.clone(),
            ))),
            feature_probe: None,
            _logging: None,
            running,
            operations: Arc::new(Mutex::new(Operations {
                next_plan: 1,
                ..Operations::default()
            })),
            settings_gate: Arc::new(Mutex::new(())),
        }
    }
    pub fn running(&self) -> bool {
        self.running.load(Ordering::Acquire)
    }
    pub fn stop(&self) {
        self.running.store(false, Ordering::Release);
    }
    pub fn snapshot(&self) -> Arc<ControllerSnapshot> {
        self.rx.borrow()
    }
    pub(crate) fn send_public(&self, command: UiCommand) -> Result<ReceiptDto, BridgeError> {
        self.send(command)
    }
    fn send(&self, command: UiCommand) -> Result<ReceiptDto, BridgeError> {
        if !self.running() {
            return Err(BridgeError::new(
                "BACKEND_CLOSED",
                Kind::Busy,
                "后台已关闭，请重新启动应用。",
            ));
        }
        self.handle
            .try_send(command)
            .map(|_| ReceiptDto { accepted: true })
            .map_err(|e| match e {
                UiSendError::QueueFull => {
                    BridgeError::new("BACKEND_BUSY", Kind::Busy, "后台命令队列已满，请稍后重试。")
                }
                UiSendError::Closed => BridgeError::new(
                    "COMMAND_NOT_ACCEPTED",
                    Kind::Core,
                    "核心未受理该请求；请查看最新状态和错误提示，未执行设备操作。",
                ),
            })
    }
    fn wait(
        &self,
        timeout: Duration,
        mut predicate: impl FnMut(&ControllerSnapshot) -> bool,
    ) -> Result<Arc<ControllerSnapshot>, BridgeError> {
        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            let snap = self.snapshot();
            if predicate(&snap) {
                return Ok(snap);
            }
            std::thread::sleep(Duration::from_millis(4));
        }
        Err(BridgeError::new(
            "CORE_RESULT_PENDING",
            Kind::Busy,
            "等待核心确认结果超时；请查看最新状态，避免重复提交。",
        ))
    }
    fn probe_view(&self, snap: &ControllerSnapshot) -> Option<Value> {
        let state = self.feature_probe.as_ref()?.lock().ok()?;
        let v = crate::feature_probe::probe_view(
            &state,
            snap.app.cellular.as_ref(),
            snap.app.device.as_ref().map(|d| d.epoch),
        );
        // Explicit whitelist: the full ICCID and raw AT lines never enter events.
        Some(
            json!({ "captured": v.captured, "numbers_status": view::status_key(v.numbers_status), "iccid_status": view::status_key(v.iccid_status), "serving_cell_status": view::status_key(v.serving_cell_status), "temperature_sensors": v.temperature_sensors.iter().map(|t| json!({"name": t.name, "celsius": t.celsius})).collect::<Vec<_>>() }),
        )
    }
    fn plans_value(&self, now: Instant) -> Vec<Value> {
        let mut ops = self.operations.lock().unwrap_or_else(|e| e.into_inner());
        if ops.plan.as_ref().is_some_and(|p| p.expires_at <= now) {
            ops.plan = None;
        }
        match &ops.plan {
            Some(p) => {
                // Expert command text is intentionally only in the return of the prepare command;
                // event views carry metadata only. Content is released only for confirmation.
                match p.kind {
                    PlanKind::Expert => vec![
                        json!({"plan_id": p.id.to_string(), "kind": p.kind.code(), "summary": "专家工具指令待确认", "expires_in_secs": p.expires_at.saturating_duration_since(now).as_secs()}),
                    ],
                    _ => vec![
                        json!({"plan_id": p.id.to_string(), "kind": p.kind.code(), "summary": p.summary, "expires_in_secs": p.expires_at.saturating_duration_since(now).as_secs()}),
                    ],
                }
            }
            None => vec![],
        }
    }
    pub fn view_current(&self) -> Result<view::SnapshotDto, BridgeError> {
        let snap = self.snapshot();
        let plans = self.plans_value(Instant::now());
        let probe = self.probe_view(&snap);
        view::view(&snap, probe, &plans)
    }
    pub fn wait_for_view(&self, timeout: Duration) -> Option<view::SnapshotDto> {
        let deadline = Instant::now() + timeout;
        while self.running() && Instant::now() < deadline {
            let snap = self.snapshot();
            let current = (snap.publication_revision, snap.settings.revision);
            if self
                .operations
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .last_revision
                != Some(current)
            {
                self.operations
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .last_revision = Some(current);
                let probe = self.probe_view(&snap);
                let plans = self.plans_value(Instant::now());
                return view::view(&snap, probe, &plans).ok();
            }
            std::thread::sleep(Duration::from_millis(4));
        }
        None
    }
}

pub mod commands;
#[cfg(test)]
mod tests;
