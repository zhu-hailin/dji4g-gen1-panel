//! Legacy-compatible preferences and truthful persistence outcomes.
use crate::{
    config::{ConfigLoadOutcome, ConfigPaths, ConfigStore, ConfigV1},
    view::{BridgeError, ErrorCode as Kind},
};
use dji4g_application::{AutostartKnownState, ErrorCode, FailureCode, PortError};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
#[cfg(test)]
use std::sync::Mutex;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Language {
    ZhCn,
    ZhTw,
    EnUs,
}
impl Language {
    pub fn from_core(v: dji4g_application::LanguageCode) -> Self {
        use dji4g_application::LanguageCode as L;
        match v {
            L::ZhCn => Self::ZhCn,
            L::ZhTw => Self::ZhTw,
            L::EnUs => Self::EnUs,
        }
    }
    pub fn code(self) -> &'static str {
        match self {
            Self::ZhCn => "zh-CN",
            Self::ZhTw => "zh-TW",
            Self::EnUs => "en-US",
        }
    }
    pub fn parse(s: &str) -> Result<Self, BridgeError> {
        match s {
            "zh-CN" | "ZhCn" | "zh_cn" => Ok(Self::ZhCn),
            "zh-TW" | "ZhTw" | "zh_tw" => Ok(Self::ZhTw),
            "en-US" | "EnUs" | "en" | "en_us" => Ok(Self::EnUs),
            _ => Err(input("language")),
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Theme {
    System,
    Light,
    Dark,
}
impl Theme {
    pub fn from_core(v: dji4g_application::ThemeCode) -> Self {
        use dji4g_application::ThemeCode as T;
        match v {
            T::System => Self::System,
            T::Light => Self::Light,
            T::Dark => Self::Dark,
        }
    }
    pub fn core(self) -> dji4g_application::ThemeCode {
        match self {
            Self::System => dji4g_application::ThemeCode::System,
            Self::Light => dji4g_application::ThemeCode::Light,
            Self::Dark => dji4g_application::ThemeCode::Dark,
        }
    }
    pub fn code(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::Light => "light",
            Self::Dark => "dark",
        }
    }
    pub fn parse(s: &str) -> Result<Self, BridgeError> {
        match s {
            "system" | "System" => Ok(Self::System),
            "light" | "Light" => Ok(Self::Light),
            "dark" | "Dark" => Ok(Self::Dark),
            _ => Err(input("theme")),
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LogLevel {
    Error,
    Warn,
    Info,
    Debug,
}
impl LogLevel {
    pub fn from_core(v: dji4g_application::LogLevel) -> Self {
        use dji4g_application::LogLevel as L;
        match v {
            L::Error => Self::Error,
            L::Warn => Self::Warn,
            L::Info => Self::Info,
            L::Debug => Self::Debug,
        }
    }
    pub fn core(self) -> dji4g_application::LogLevel {
        match self {
            Self::Error => dji4g_application::LogLevel::Error,
            Self::Warn => dji4g_application::LogLevel::Warn,
            Self::Info => dji4g_application::LogLevel::Info,
            Self::Debug => dji4g_application::LogLevel::Debug,
        }
    }
    pub fn code(self) -> &'static str {
        match self {
            Self::Error => "error",
            Self::Warn => "warn",
            Self::Info => "info",
            Self::Debug => "debug",
        }
    }
    pub fn parse(s: &str) -> Result<Self, BridgeError> {
        match s.to_ascii_lowercase().as_str() {
            "error" => Ok(Self::Error),
            "warn" | "warning" => Ok(Self::Warn),
            "info" => Ok(Self::Info),
            "debug" => Ok(Self::Debug),
            _ => Err(input("log_level")),
        }
    }
}
fn input(field: &str) -> BridgeError {
    BridgeError::new(
        "INVALID_INPUT",
        Kind::InvalidInput,
        format!("设置字段 {field} 的值无效。"),
    )
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct SettingsPatch {
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default)]
    pub theme: Option<String>,
    #[serde(default)]
    pub log_level: Option<String>,
    #[serde(default)]
    pub autostart: Option<bool>,
    #[serde(default)]
    pub start_minimized: Option<bool>,
    #[serde(default)]
    pub active_probe: Option<bool>,
}
#[derive(Clone, Debug)]
pub struct SettingsPlan {
    pub language: Option<Language>,
    pub theme: Option<Theme>,
    pub log_level: Option<LogLevel>,
    pub autostart: Option<bool>,
    pub start_minimized: Option<bool>,
    pub active_probe: Option<bool>,
}
impl SettingsPlan {
    pub fn parse(patch: SettingsPatch) -> Result<Self, BridgeError> {
        Ok(Self {
            language: patch.language.as_deref().map(Language::parse).transpose()?,
            theme: patch.theme.as_deref().map(Theme::parse).transpose()?,
            log_level: patch
                .log_level
                .as_deref()
                .map(LogLevel::parse)
                .transpose()?,
            autostart: patch.autostart,
            start_minimized: patch.start_minimized,
            active_probe: patch.active_probe,
        })
    }
}
pub struct LoadedConfig {
    pub config: ConfigV1,
    pub notice: &'static str,
}
pub fn load_config(paths: &ConfigPaths) -> Result<LoadedConfig, BridgeError> {
    match ConfigStore::new(paths.clone()).load() {
        Ok(ConfigLoadOutcome::Missing { config }) => Ok(LoadedConfig {
            config,
            notice: "missing_defaults",
        }),
        Ok(ConfigLoadOutcome::Loaded { config }) => Ok(LoadedConfig {
            config,
            notice: "loaded",
        }),
        Ok(ConfigLoadOutcome::CorruptPreserved { config, .. }) => Ok(LoadedConfig {
            config,
            notice: "corrupt_preserved",
        }),
        Err(error) => Err(BridgeError::new(
            "SETTINGS_LOAD_FAILED",
            Kind::Storage,
            format!("读取原有设置失败（{}）。", error.stable_code()),
        )),
    }
}
pub struct SettingsRuntime {
    pub paths: Option<ConfigPaths>,
    pub config: ConfigV1,
    pub registry: Arc<dyn Registry>,
}
impl SettingsRuntime {
    pub fn new(paths: Option<ConfigPaths>, config: ConfigV1, registry: Arc<dyn Registry>) -> Self {
        Self {
            paths,
            config,
            registry,
        }
    }
    pub fn save(&mut self, next: &ConfigV1) -> Result<(), BridgeError> {
        let paths = self.paths.as_ref().ok_or_else(|| {
            BridgeError::new(
                "SETTINGS_PATH_UNAVAILABLE",
                Kind::Storage,
                "本地设置目录不可用，未保存任何改动。",
            )
        })?;
        ConfigStore::new(paths.clone()).save(next).map_err(|e| {
            BridgeError::new(
                "SETTINGS_SAVE_FAILED",
                Kind::Storage,
                format!("写入设置文件失败（{}），原配置保持不变。", e.stable_code()),
            )
        })?;
        self.config = next.clone();
        Ok(())
    }
}
pub trait Registry: Send + Sync {
    fn status(&self) -> Result<AutostartKnownState, FailureCode>;
    fn set_enabled(&self, enabled: bool) -> Result<AutostartKnownState, FailureCode>;
}
fn platform_failure(error: dji4g_windows_platform::PlatformError) -> FailureCode {
    PortError::new(ErrorCode::Internal, error.code).code
}
#[cfg(windows)]
pub struct WindowsRegistry;
#[cfg(windows)]
impl Registry for WindowsRegistry {
    fn status(&self) -> Result<AutostartKnownState, FailureCode> {
        let observed = dji4g_windows_platform::AutostartControl::for_current_process()
            .and_then(|c| c.status())
            .map_err(platform_failure)?;
        Ok(map_autostart(observed))
    }
    fn set_enabled(&self, enabled: bool) -> Result<AutostartKnownState, FailureCode> {
        let observed = dji4g_windows_platform::AutostartControl::for_current_process()
            .and_then(|c| c.set_enabled(enabled))
            .map_err(platform_failure)?;
        Ok(map_autostart(observed))
    }
}
#[cfg(windows)]
fn map_autostart(v: dji4g_windows_platform::AutostartObservedState) -> AutostartKnownState {
    use dji4g_windows_platform::AutostartObservedState as W;
    match v {
        W::Disabled => AutostartKnownState::Disabled,
        W::Enabled => AutostartKnownState::Enabled,
        W::Drift => AutostartKnownState::Drift,
    }
}
#[cfg(not(windows))]
pub struct WindowsRegistry;
#[cfg(not(windows))]
impl Registry for WindowsRegistry {
    fn status(&self) -> Result<AutostartKnownState, FailureCode> {
        Ok(AutostartKnownState::Disabled)
    }
    fn set_enabled(&self, _enabled: bool) -> Result<AutostartKnownState, FailureCode> {
        Err(PortError::new(ErrorCode::Unsupported, "autostart:unsupported_platform").code)
    }
}

/// Settings commits happen synchronously in the command; the separate writer thread is a no-op.
#[derive(Default)]
pub struct OutputState;
impl OutputState {
    pub fn advance(&self, _service: &crate::bridge::NativeService) -> bool {
        true
    }
}

#[cfg(test)]
pub struct MockRegistry {
    pub actual: Mutex<Option<bool>>,
    pub fail_set: bool,
    pub fail_status: bool,
}
#[cfg(test)]
impl MockRegistry {
    pub fn new(enabled: bool) -> Self {
        Self {
            actual: Mutex::new(Some(enabled)),
            fail_set: false,
            fail_status: false,
        }
    }
}
#[cfg(test)]
impl Registry for MockRegistry {
    fn status(&self) -> Result<AutostartKnownState, FailureCode> {
        if self.fail_status {
            Err(PortError::new(ErrorCode::PermissionDenied, "autostart:mock_read_failed").code)
        } else {
            Ok(self
                .actual
                .lock()
                .unwrap()
                .map_or(AutostartKnownState::Drift, |on| {
                    if on {
                        AutostartKnownState::Enabled
                    } else {
                        AutostartKnownState::Disabled
                    }
                }))
        }
    }
    fn set_enabled(&self, enabled: bool) -> Result<AutostartKnownState, FailureCode> {
        if self.fail_set {
            return Err(
                PortError::new(ErrorCode::PermissionDenied, "autostart:mock_write_failed").code,
            );
        }
        *self.actual.lock().unwrap() = Some(enabled);
        self.status()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_config_round_trip_preserves_flags_and_accepts_patch_aliases() {
        let tmp = tempfile::tempdir().unwrap();
        let p = ConfigPaths::under_root(tmp.path());
        let original = ConfigV1 {
            onboarding_completed: true,
            theme: dji4g_application::ThemeCode::Dark,
            log_level: dji4g_application::LogLevel::Debug,
            ..ConfigV1::default()
        };
        ConfigStore::new(p.clone()).save(&original).unwrap();
        let loaded = load_config(&p).unwrap();
        assert_eq!(loaded.notice, "loaded");
        assert_eq!(loaded.config, original);
        let plan = SettingsPlan::parse(
            serde_json::from_str(
                r#"{"language":"en-US","theme":"Light","log_level":"warn","autostart":true}"#,
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(plan.language, Some(Language::EnUs));
        assert_eq!(plan.theme, Some(Theme::Light));
        assert_eq!(plan.log_level, Some(LogLevel::Warn));
        assert_eq!(plan.autostart, Some(true));
        let mut rt = SettingsRuntime::new(
            Some(p.clone()),
            loaded.config,
            Arc::new(MockRegistry::new(false)),
        );
        let mut next = rt.config.clone();
        next.onboarding_completed = true;
        next.theme = plan.theme.unwrap().core();
        next.language = dji4g_application::LanguageCode::EnUs;
        rt.save(&next).unwrap();
        let back = load_config(&p).unwrap();
        assert_eq!(back.config, next);
        assert!(back.config.onboarding_completed);
        assert!(serde_json::from_str::<SettingsPatch>(r#"{"unknown":true}"#).is_err());
        assert!(SettingsPlan::parse(serde_json::from_str(r#"{"theme":"neon"}"#).unwrap()).is_err());
        assert!(rt.save(&original).is_ok());
    }
}
