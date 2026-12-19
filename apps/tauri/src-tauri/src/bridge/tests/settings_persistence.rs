use super::*;
use dji4g_application::{AutostartKnownState, AutostartStatus};

#[test]
fn appearance_update_retains_config_and_registry_when_autostart_has_drifted() {
    let dir = std::env::temp_dir().join(format!("dji4g-autostart-drift-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let paths = crate::config::ConfigPaths {
        config_file: dir.join("config.toml"),
        log_dir: dir.join("logs"),
        exports_dir: dir.join("exports"),
    };
    let original = ConfigV1 {
        onboarding_completed: true,
        sms_archive_enabled: true,
        autostart: false,
        ..ConfigV1::default()
    };
    let store = crate::config::ConfigStore::new(paths.clone());
    store.save(&original).unwrap();
    let log_guard = crate::logging::init_logging(crate::logging::LoggingConfig {
        directory: paths.log_dir.clone(),
        ..Default::default()
    })
    .unwrap();
    let runtime = TestRuntime {
        registry: Arc::new(crate::settings::MockRegistry {
            actual: Mutex::new(None),
            fail_set: false,
            fail_status: false,
        }),
        paths: Some(paths.clone()),
    };
    let service = NativeService::test_headless(original.clone(), runtime);
    let before = service.snapshot();
    let expected = before.settings.revision;
    assert!(matches!(
        before.settings.autostart,
        AutostartStatus::Ready(AutostartKnownState::Drift)
    ));
    let after = service
        .apply_settings(
            SettingsPatch {
                theme: Some("Dark".into()),
                ..Default::default()
            },
            expected,
        )
        .unwrap();
    assert_eq!(after.theme, "dark");
    assert_eq!(after.revision, expected + 1);
    assert!(matches!(
        service.snapshot().settings.autostart,
        AutostartStatus::Ready(AutostartKnownState::Drift)
    ));
    assert_eq!(
        crate::settings::load_config(&paths).unwrap().config,
        ConfigV1 {
            theme: dji4g_application::ThemeCode::Dark,
            ..original
        }
    );
    drop(service);
    drop(log_guard);
    let _ = std::fs::remove_dir_all(&dir);
}
