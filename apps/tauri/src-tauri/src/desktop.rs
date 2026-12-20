//! Share the legacy encrypted archive and validated portable update worker.
use crate::{BackendState, config::ConfigPaths};
use dji4g_panel::{
    sms_archive::ArchiveService,
    update::{UpdateService, UpdateState},
};
use serde_json::{Value, json};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
pub struct Services {
    archive: Mutex<Option<ArchiveService>>,
    updates: Mutex<UpdateService>,
    ctx: eframe::egui::Context,
}

impl Services {
    pub fn start(&self, enabled: bool) {
        if let Ok(paths) = ConfigPaths::from_environment() {
            let mut archive = ArchiveService::new(paths.log_dir.with_file_name("sms-history.dat"));
            archive.set_enabled(enabled);
            *self.archive.lock().unwrap() = Some(archive);
        }
        self.updates.lock().unwrap().start(&self.ctx);
    }
    pub fn tick(&self, state: &BackendState) -> bool {
        if let Some(a) = self.archive.lock().unwrap().as_mut() {
            a.poll();
            if a.enabled() {
                a.observe(&state.service.snapshot());
            }
        }
        let mut updates = self.updates.lock().unwrap();
        updates.tick(&self.ctx);
        updates.take_handoff()
    }
}

fn archive_label(code: &str) -> String {
    use dji4g_panel::localization::{Language, LocalizedText, stable_code_text};
    stable_code_text(code)
        .map(|key| LocalizedText::new(Language::ZhCn, key).as_str().to_owned())
        .unwrap_or_else(|| "历史状态未知".into())
}

#[tauri::command]
pub fn archive_status(
    state: State<'_, BackendState>,
    enabled: Option<bool>,
    include_rows: bool,
) -> Result<Value, String> {
    let mut lock = state.desktop.archive.lock().unwrap();
    let a = lock.as_mut().ok_or("本地历史目录不可用")?;
    if let Some(enabled) = enabled {
        state.service.set_archive(enabled)?;
        a.set_enabled(enabled);
    }
    a.poll();
    let rows = if include_rows {
        a.rows().iter().rev().map(|r| json!({
        "sender": r.sender(), "body": r.body(), "time": r.reported_timestamp(),
        "captured": r.captured_unix_secs(), "incomplete": r.incomplete(), "context": r.context_label()
    })).collect::<Vec<_>>()
    } else {
        vec![]
    };
    Ok(
        json!({"status":archive_label(a.status()),"enabled":a.enabled(),"busy":a.busy(),"count":a.rows().len(),"rows":rows}),
    )
}

#[tauri::command]
pub async fn archive_export(app: AppHandle) -> Result<bool, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("TXT", &["txt"])
        .set_file_name("sms-history.txt")
        .save_file(move |path| {
            let _ = tx.send(path);
        });
    let Some(path) = rx.await.map_err(|_| "保存窗口不可用")? else {
        return Ok(false);
    };
    let state = app.state::<BackendState>();
    let mut lock = state.desktop.archive.lock().unwrap();
    let a = lock.as_mut().ok_or("历史不可用")?;
    if a.busy() {
        return Err("历史正在处理，请稍后再试".into());
    }
    let lang = dji4g_panel::localization::Language::ZhCn;
    a.export_text(path.into_path().map_err(|_| "文件路径无效")?, lang);
    Ok(true)
}

#[tauri::command]
pub fn update_control(state: State<'_, BackendState>, action: String) -> Result<Value, String> {
    let mut u = state.desktop.updates.lock().unwrap();
    let ctx = &state.desktop.ctx;
    // Updater verifies the live process and the exact portable package layout.
    let portable = std::env::current_exe().is_ok_and(|p| {
        p.file_name() == Some(std::ffi::OsStr::new("dji4g-panel.exe"))
            && [
                "portable-manifest.json",
                "dji4g-updater.exe",
                "dji4g-helper.exe",
            ]
            .iter()
            .all(|n| p.with_file_name(n).is_file())
    });
    match action.as_str() {
        "status" => {}
        "check" => {
            u.request_check(ctx);
        }
        "download" if matches!(u.state(), UpdateState::Available { .. }) => u.request_download(ctx),
        "install" if portable && matches!(u.state(), UpdateState::Ready) => u.request_install(ctx),
        _ => return Err("当前状态或安装布局不支持此操作".into()),
    }
    let (phase, detail) = match u.state() {
        UpdateState::Idle => ("idle", format!("{:?}", u.check_status())),
        UpdateState::Checking => ("checking", String::new()),
        UpdateState::Available { version } => ("available", version.clone()),
        UpdateState::Downloading { downloaded, total } => {
            ("downloading", format!("{downloaded}/{total} B"))
        }
        UpdateState::Verifying => ("verifying", String::new()),
        UpdateState::Ready => ("ready", String::new()),
        UpdateState::Installing => ("installing", String::new()),
        UpdateState::Failed { error } => ("failed", format!("{error:?}")),
    };
    Ok(json!({"phase":phase,"detail":detail,"portable":portable}))
}

#[tauri::command]
pub fn proxy_action(
    state: State<'_, BackendState>,
    action: String,
    id: String,
) -> Result<(), String> {
    use dji4g_application::UiCommand;
    let id = id.parse::<u64>().map_err(|_| "操作编号无效")?;
    let cmd = match action.as_str() {
        "prepare" => UiCommand::PrepareProxyRepair { finding_id: id },
        "cancel" => UiCommand::CancelProxyRepair { plan_id: id },
        "confirm" => UiCommand::ConfirmProxyRepair { plan_id: id },
        "restore" => UiCommand::RestoreProxyRepair { backup_id: id },
        _ => return Err("操作无效".into()),
    };
    state
        .service
        .send_public(cmd)
        .map(|_| ())
        .map_err(|e| e.message)
}

#[tauri::command]
pub async fn driver_setup(app: AppHandle, install: bool) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|_| "无法确认程序位置")?;
    let helper = exe.with_file_name("dji4g-driver-setup.exe");
    if !helper.is_file() {
        return Err("同目录缺少官方驱动安装助手".into());
    }
    if install {
        if exe.file_name() != Some(std::ffi::OsStr::new("dji4g-panel.exe")) {
            return Err("需要正式便携包才能交接驱动安装并返回同一面板".into());
        }
        std::process::Command::new(helper)
            .arg(format!("--wait-for-panel={}", std::process::id()))
            .spawn()
            .map_err(|_| "无法启动驱动安装助手")?;
        app.exit(0);
    } else {
        let status = tauri::async_runtime::spawn_blocking(move || {
            std::process::Command::new(helper).arg("--check").status()
        })
        .await
        .map_err(|_| "检测任务异常")?
        .map_err(|_| "无法运行驱动检查")?;
        if !status.success() {
            return Err("驱动助手检查未通过，请核对便携包及驱动目录".into());
        }
    }
    Ok(())
}

#[tauri::command]
pub fn guide(state: State<'_, BackendState>, finish: bool) -> Result<bool, String> {
    if finish {
        state.service.finish_guide()?
    }
    Ok(state.service.preferences().onboarding_completed)
}

#[tauri::command]
pub fn quit_panel(app: AppHandle) {
    app.exit(0)
}

#[tauri::command]
pub fn open_official(site: String) -> Result<(), String> {
    let url = match site.as_str() {
        "cbn" => "https://www.10099.com.cn/",
        "project" => "https://github.com/zhu-hailin/dji4g-gen1-panel",
        _ => return Err("不支持的网站".into()),
    };
    open::that(url).map_err(|_| "无法打开浏览器".into())
}

#[tauri::command]
pub fn archive_clear(state: State<'_, BackendState>) -> Result<(), String> {
    let mut lock = state.desktop.archive.lock().unwrap();
    let a = lock.as_mut().ok_or("历史不可用")?;
    if a.busy() {
        return Err("历史正在处理".into());
    }
    a.clear();
    Ok(())
}
