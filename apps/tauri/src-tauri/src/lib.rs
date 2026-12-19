#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bridge;
mod config;
mod desktop;
mod feature_probe;
mod logging;
mod proxy_repair;
mod runtime;
mod settings;
mod view;

use std::{sync::Arc, time::Duration};
use tauri::{Emitter, Manager};

/// Native service boundary. Production injects the real runner; tests use a headless fake.
pub struct BackendState {
    desktop: desktop::Services,
    pub(crate) service: Arc<bridge::NativeService>,
    pub(crate) output: Arc<settings::OutputState>,
}

fn show_main(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}
pub fn run() {
    let backend = bridge::NativeService::production();
    let output = settings::OutputState;
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(BackendState {
            desktop: desktop::Services::default(),
            service: Arc::new(backend),
            output: Arc::new(output),
        });
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }));
    builder
        .setup(|app| {
            let state = app.state::<BackendState>();
            use tauri::{
                menu::MenuBuilder,
                tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
            };
            let menu = MenuBuilder::new(app)
                .text("open", "打开面板")
                .text("refresh", "刷新数据")
                .text("exit", "退出")
                .build()?;
            let mut tray = TrayIconBuilder::new()
                .tooltip("DJI 4G 面板")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "exit" => app.exit(0),
                    "refresh" => {
                        let _ = app
                            .state::<BackendState>()
                            .service
                            .send_public(dji4g_application::UiCommand::Refresh);
                    }
                    _ => show_main(app),
                })
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        }
                    ) {
                        show_main(tray.app_handle())
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            let tray_ready = tray.build(app).is_ok();
            if tray_ready && let Some(w) = app.get_webview_window("main") {
                let window = w.clone();
                w.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event
                        && window.hide().is_ok()
                    {
                        api.prevent_close();
                    }
                });
            }
            let prefs = state.service.preferences();
            state.desktop.start(prefs.sms_archive_enabled);
            let startup =
                config::StartupOptions::parse(std::env::args().skip(1)).unwrap_or_default();
            if startup.start_to_tray(prefs.start_minimized)
                && let Some(w) = app.get_webview_window("main")
            {
                if tray_ready {
                    w.hide()?;
                } else {
                    w.minimize()?;
                }
            }
            if let Ok((_, Some(marker))) =
                dji4g_panel::update::split_startup_marker(std::env::args().skip(1).collect())
            {
                let _ = dji4g_panel::update::write_startup_ack(&marker);
            }
            let handle = app.handle().clone();
            std::thread::Builder::new()
                .name("dji4g-desktop".into())
                .spawn(move || {
                    let state = handle.state::<BackendState>();
                    while state.service.running() {
                        if state.desktop.tick(&state) {
                            handle.exit(0);
                            break;
                        }
                        std::thread::sleep(Duration::from_millis(250));
                    }
                })?;
            let service = Arc::clone(&state.service);
            // Native watch notifications are coalesced here, off the controller thread.
            let app_handle = app.handle().clone();
            let shutdown = service.clone();
            std::thread::Builder::new()
                .name("dji4g-watch-bridge".to_owned())
                .spawn(move || {
                    while shutdown.running() {
                        if let Some(value) = shutdown.wait_for_view(Duration::from_millis(25)) {
                            let _ = app_handle.emit("dji4g://snapshot", value);
                        }
                    }
                })?;
            let service = Arc::clone(&state.service);
            let output = Arc::clone(&state.output);
            std::thread::Builder::new()
                .name("dji4g-settings-writer".to_owned())
                .spawn(move || {
                    while service.running() {
                        let done = output.advance(&service);
                        if !done {
                            std::thread::sleep(Duration::from_millis(12));
                        }
                    }
                })?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            bridge::commands::get_snapshot,
            bridge::commands::get_settings,
            bridge::commands::apply_settings,
            bridge::commands::refresh,
            bridge::commands::send_action,
            bridge::commands::prepare_action,
            bridge::commands::confirm_action,
            bridge::commands::cancel_plan,
            bridge::commands::prepare_sms_send,
            bridge::commands::confirm_sms_send,
            bridge::commands::prepare_sms_delete,
            bridge::commands::confirm_sms_delete,
            bridge::commands::prepare_expert_tool,
            bridge::commands::confirm_expert_tool,
            bridge::commands::check_update,
            bridge::commands::save_diagnostics,
            bridge::commands::export_privacy,
            desktop::open_official,
            desktop::archive_clear,
            desktop::quit_panel,
            desktop::proxy_action,
            desktop::driver_setup,
            desktop::guide,
            desktop::archive_status,
            desktop::archive_export,
            desktop::update_control,
            bridge::commands::open_release
        ])
        .build(tauri::generate_context!())
        .expect("failed to build Tauri application")
        .run(|app, event| {
            if matches!(
                event,
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
            ) && let Some(state) = app.try_state::<BackendState>()
            {
                state.service.stop();
            }
        });
}
