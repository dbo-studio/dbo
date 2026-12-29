#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod menu;
mod recovery;
mod scripts;
mod sql_files;
#[cfg(any(target_os = "macos", target_os = "ios"))]
use sql_files::is_sql_file;
#[cfg_attr(not(desktop), path = "tray_mobile.rs")]
mod tray;

use std::env;
use std::fs;
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Emitter, Manager, RunEvent, State};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

type SidecarChild = Arc<Mutex<Option<CommandChild>>>;
type SidecarStopping = Arc<AtomicBool>;
type SidecarEventsHandle = Arc<Mutex<Option<tauri::async_runtime::JoinHandle<()>>>>;
type PendingOpenFiles = Arc<Mutex<Vec<String>>>;

const DEFAULT_PORT: u16 = 5124;
pub const SIDECAR_FAILED_EVENT: &str = "sidecar://failed";
const OPEN_FILES_EVENT: &str = "file://open";

#[derive(Clone, serde::Serialize)]
struct SidecarFailedPayload {
    reason: String,
}

fn main() {
    let _ = fix_path_env::fix();

    let sidecar_child: SidecarChild = Arc::new(Mutex::new(None));
    let sidecar_stopping: SidecarStopping = Arc::new(AtomicBool::new(false));
    let sidecar_events: SidecarEventsHandle = Arc::new(Mutex::new(None));
    let sidecar_child_for_cleanup = sidecar_child.clone();
    let sidecar_stopping_for_cleanup = sidecar_stopping.clone();
    let sidecar_events_for_cleanup = sidecar_events.clone();
    // Files passed at launch (Windows/Linux argv); macOS delivers them via RunEvent::Opened.
    let pending_open_files: PendingOpenFiles = Arc::new(Mutex::new(sql_files::sql_args(
        env::args(),
        &env::current_dir().unwrap_or_default(),
    )));

    let mut builder = tauri::Builder::default()
        // Must be registered first. Forwards files from a second launch to this instance.
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            queue_open_files(app, sql_files::sql_args(argv, cwd.as_ref()));
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_os::init())
        .manage(sidecar_child.clone())
        .manage(sidecar_stopping.clone())
        .manage(sidecar_events.clone())
        .manage(pending_open_files.clone())
        .manage(tray::TrayState::new())
        .invoke_handler(tauri::generate_handler![
            get_backend_host,
            restart_backend,
            take_pending_open_files,
            sql_files::read_sql_file,
            sql_files::write_sql_file,
            sql_files::stat_sql_file,
            sql_files::choose_sql_files,
            sql_files::choose_sql_destination,
            recovery::sql_recovery,
            recovery::sql_dirty,
            recovery::resolve_sql_exit,
            sql_files::recent_sql_files,
            sql_files::remember_sql_file,
            sql_files::pin_recent_sql_file,
            sql_files::clear_recent_sql_files,
            scripts::script_folders,
            scripts::add_script_folder,
            scripts::remove_script_folder,
            scripts::list_scripts,
            scripts::index_scripts,
            scripts::create_script,
            scripts::rename_script,
            scripts::delete_script,
            scripts::reveal_script,
            set_window_toolbar,
            tray::set_keep_running,
            tray::update_tray_status,
            tray::quit_app
        ]);

    #[cfg(any(
        target_os = "macos",
        target_os = "ios",
        target_os = "android",
        target_os = "windows"
    ))]
    {
        builder = builder.plugin(tauri_plugin_biometry::init());
    }

    #[cfg(any(target_os = "ios", target_os = "android"))]
    {
        builder = builder.plugin(tauri_plugin_haptics::init());
    }

    // Signing in starts DBO hidden in the tray (see --minimized in setup).
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ));
    }

    builder
        .setup(move |app| {
            let grants = sql_files::SqlFiles::load(app.path().app_data_dir()?);
            if let Ok(initial) = pending_open_files.lock() {
                grants.authorize(initial.iter().map(PathBuf::from));
            }
            app.manage(Arc::new(grants));
            app.manage(scripts::Watcher::default());
            let handle = app.handle().clone();
            tauri::async_runtime::spawn_blocking(move || scripts::watch(&handle));
            setup_macos_toolbar(app)?;
            menu::setup_menu(app)?;
            tray::setup(app)?;
            setup_close_to_tray(app)?;
            // Started at login: stay in the tray until the user opens DBO.
            if env::args().any(|arg| arg == "--minimized") {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
                tray::hide_dock(app.handle());
            }
            setup_environment();
            start_backend_server(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(move |app, event| {
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let RunEvent::Opened { urls } = &event {
                let paths: Vec<String> = urls
                    .iter()
                    .filter_map(|u| u.to_file_path().ok())
                    .map(|p| p.to_string_lossy().into_owned())
                    .filter(|p| is_sql_file(p))
                    .collect();
                queue_open_files(app, paths);
            }
            // Clicking the Dock icon while DBO sits in the tray brings the window back.
            #[cfg(target_os = "macos")]
            if let RunEvent::Reopen { .. } = event {
                tray::show_main(app);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = app;

            if let RunEvent::ExitRequested { ref api, .. } = event {
                if recovery::intercept(app) {
                    api.prevent_exit();
                    return;
                }
            }
            if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
                cleanup_sidecar(
                    &sidecar_child_for_cleanup,
                    &sidecar_stopping_for_cleanup,
                    &sidecar_events_for_cleanup,
                );
            }
        });
}

/// With "keep running in the background" on, the window's close button hides it to the tray.
fn setup_close_to_tray(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let main_window = app
        .get_webview_window("main")
        .ok_or("main window not found")?;
    let window = main_window.as_ref().window();
    let window_for_events = window.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
            window_for_events
                .state::<Arc<sql_files::SqlFiles>>()
                .authorize(paths.iter().cloned());
        }
        // A recent file may have been deleted while another app had the focus.
        if let tauri::WindowEvent::Focused(true) = event {
            let app = window_for_events.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || menu::refresh_recent(&app));
        }
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            if tray::hide_instead_of_close(&window_for_events)
                || recovery::intercept(window_for_events.app_handle())
            {
                api.prevent_close();
            }
        }
    });

    Ok(())
}

/// An empty unified toolbar gives the window native toolbar chrome: AppKit places
/// the traffic lights and applies the toolbar window corner radius.
/// In native fullscreen the toolbar becomes a visible strip that hides the web
/// header, so the frontend removes it there (`set_window_toolbar`).
#[cfg(target_os = "macos")]
fn apply_macos_toolbar(app: &AppHandle, visible: bool) -> Result<(), Box<dyn std::error::Error>> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSTitlebarSeparatorStyle, NSToolbar, NSWindow, NSWindowToolbarStyle};

    let window = app
        .get_webview_window("main")
        .ok_or("main window not found")?;
    let mtm = MainThreadMarker::new().ok_or("toolbar must be applied on the main thread")?;
    // SAFETY: ns_window is the live NSWindow owned by the main webview window.
    let ns_window = unsafe { &*(window.ns_window()? as *const NSWindow) };
    if !visible {
        ns_window.setToolbar(None);
        return Ok(());
    }
    let toolbar = NSToolbar::new(mtm);
    ns_window.setToolbar(Some(&toolbar));
    ns_window.setToolbarStyle(NSWindowToolbarStyle::UnifiedCompact);
    ns_window.setTitlebarSeparatorStyle(NSTitlebarSeparatorStyle::None);
    Ok(())
}

#[cfg(target_os = "macos")]
fn setup_macos_toolbar(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    apply_macos_toolbar(app.handle(), true)
}

#[cfg(not(target_os = "macos"))]
fn setup_macos_toolbar(_app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    Ok(())
}

#[tauri::command]
fn set_window_toolbar(app: AppHandle, visible: bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let handle = app.clone();
        app.run_on_main_thread(move || {
            if let Err(e) = apply_macos_toolbar(&handle, visible) {
                eprintln!("set_window_toolbar failed: {e}");
            }
        })
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, visible);
    Ok(())
}

#[tauri::command]
fn get_backend_host() -> String {
    let port = env::var("APP_PORT").unwrap_or_else(|_| DEFAULT_PORT.to_string());
    format!("http://127.0.0.1:{}/api", port)
}

#[tauri::command]
fn restart_backend(
    app: AppHandle,
    sidecar: State<'_, SidecarChild>,
    stopping: State<'_, SidecarStopping>,
    events: State<'_, SidecarEventsHandle>,
) -> Result<(), String> {
    cleanup_sidecar(&sidecar, &stopping, &events);
    start_backend_server(&app);
    Ok(())
}

fn queue_open_files(app: &AppHandle, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }
    app.state::<Arc<sql_files::SqlFiles>>()
        .authorize(paths.iter().map(PathBuf::from));
    if let Ok(mut pending) = app.state::<PendingOpenFiles>().lock() {
        pending.extend(paths);
    }
    let _ = app.emit(OPEN_FILES_EVENT, ());
}

#[tauri::command]
fn take_pending_open_files(pending: State<'_, PendingOpenFiles>) -> Vec<String> {
    pending
        .lock()
        .map(|mut files| std::mem::take(&mut *files))
        .unwrap_or_default()
}

fn setup_environment() {
    let port = find_free_port();
    unsafe {
        env::set_var("APP_ENV", "production");
        env::set_var("APP_PORT", port.to_string());
        env::set_var("APP_CLIENT", "desktop");
    }
}

fn start_backend_server(app: &AppHandle) {
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        run_sidecar(app_handle).await;
    });
}

fn emit_sidecar_failed(app: &AppHandle, reason: impl Into<String>) {
    let _ = app.emit(
        SIDECAR_FAILED_EVENT,
        SidecarFailedPayload {
            reason: reason.into(),
        },
    );
}

async fn run_sidecar(app: AppHandle) {
    let sidecar_command = match app.shell().sidecar("dbo-bin") {
        Ok(cmd) => cmd,
        Err(e) => {
            let reason = format!("Failed to create sidecar command: {e}");
            eprintln!("{reason}");
            emit_sidecar_failed(&app, reason);
            return;
        }
    };

    // Backend writes backups/exports relative to cwd; the bundle's cwd is read-only.
    let sidecar_command = match app.path().app_data_dir() {
        Ok(dir) if fs::create_dir_all(&dir).is_ok() => sidecar_command.current_dir(dir),
        _ => sidecar_command,
    };

    let (mut rx, child) = match sidecar_command.spawn() {
        Ok(result) => result,
        Err(e) => {
            let reason = format!("Failed to spawn sidecar process: {e}");
            eprintln!("{reason}");
            emit_sidecar_failed(&app, reason);
            return;
        }
    };

    let sidecar_state = app.state::<SidecarChild>();
    if let Ok(mut child_opt) = sidecar_state.lock() {
        *child_opt = Some(child);
    }

    let sidecar_state_for_events = sidecar_state.inner().clone();
    let stopping = app.state::<SidecarStopping>().inner().clone();
    let events_handle = app.state::<SidecarEventsHandle>().inner().clone();

    let event_task = tauri::async_runtime::spawn(async move {
        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stdout(data) => {
                    println!("Sidecar: {}", String::from_utf8_lossy(&data));
                }
                CommandEvent::Stderr(data) => {
                    eprintln!("Sidecar error: {}", String::from_utf8_lossy(&data));
                }
                CommandEvent::Terminated(status) => {
                    if let Ok(mut child_opt) = sidecar_state_for_events.lock() {
                        child_opt.take();
                    }
                    let intentional = stopping.swap(false, Ordering::SeqCst);
                    if !intentional {
                        let reason = format!("Sidecar terminated unexpectedly: {status:?}");
                        eprintln!("{reason}");
                        emit_sidecar_failed(&app, reason);
                    }
                    break;
                }
                CommandEvent::Error(error) => {
                    if stopping.load(Ordering::SeqCst) {
                        continue;
                    }
                    let reason = format!("Sidecar error event: {error}");
                    eprintln!("{reason}");
                    emit_sidecar_failed(&app, reason);
                }
                _ => {}
            }
        }
    });

    if let Ok(mut handle_opt) = events_handle.lock() {
        *handle_opt = Some(event_task);
    };
}

fn cleanup_sidecar(
    sidecar_child: &SidecarChild,
    stopping: &SidecarStopping,
    events_handle: &SidecarEventsHandle,
) {
    if stopping.swap(true, Ordering::SeqCst) {
        return;
    }

    println!("Cleaning up sidecar...");

    if let Ok(mut handle_opt) = events_handle.lock() {
        if let Some(handle) = handle_opt.take() {
            handle.abort();
        }
    }

    if let Ok(mut child_opt) = sidecar_child.lock() {
        if let Some(child) = child_opt.take() {
            if let Err(e) = child.kill() {
                eprintln!("Failed to terminate sidecar: {e}");
            } else {
                println!("Sidecar process terminated successfully");
            }
        }
    }

    #[cfg(windows)]
    force_kill_sidecar_process();
}

#[cfg(windows)]
fn force_kill_sidecar_process() {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let _ = Command::new("taskkill")
        .args(["/F", "/IM", "dbo-bin.exe"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
}

fn find_free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .ok()
        .and_then(|listener| listener.local_addr().ok())
        .map(|addr| addr.port())
        .unwrap_or(DEFAULT_PORT)
}
