use crate::sql_files::{RecentFile, SqlFiles};
use std::sync::{Arc, Mutex};
use tauri::{
    menu::{Menu, MenuBuilder, MenuItemBuilder, Submenu, SubmenuBuilder},
    AppHandle, Emitter, Manager, Runtime, Wry,
};

#[cfg(target_os = "macos")]
use tauri::menu::AboutMetadata;

#[cfg(not(target_os = "macos"))]
use tauri::menu::PredefinedMenuItem;

pub const MENU_ACTION_EVENT: &str = "menu://action";

#[derive(Clone, serde::Serialize)]
pub struct MenuActionPayload {
    pub id: String,
}

const RECENT_IN_MENU: usize = 15;
const RECENT_PREFIX: &str = "recentSql:";

/// The Open Recent submenu and what it shows, so it is only rebuilt when that changes.
struct RecentMenu {
    menu: Submenu<Wry>,
    shown: Mutex<Option<Vec<(RecentFile, bool)>>>,
}

pub fn setup_menu(app: &tauri::App) -> tauri::Result<()> {
    let handle = app.handle();
    let recent = SubmenuBuilder::new(handle, "Open Recent").build()?;
    app.set_menu(build_menu(handle, &recent)?)?;
    app.manage(RecentMenu {
        menu: recent,
        shown: Mutex::new(None),
    });
    refresh_recent(handle);

    let handle_for_events = handle.clone();
    app.on_menu_event(move |_app, event| {
        let raw_id = event.id().as_ref();
        if let Some(id) = normalize_menu_action(raw_id) {
            let _ =
                handle_for_events.emit(MENU_ACTION_EVENT, MenuActionPayload { id: id.to_string() });
        }
    });

    Ok(())
}

/// Fills the submenu again. Checks the disk, so call it off the main thread.
pub fn refresh_recent(app: &AppHandle) {
    let state = app.state::<RecentMenu>();
    let files: Vec<_> = app
        .state::<Arc<SqlFiles>>()
        .recent()
        .into_iter()
        .take(RECENT_IN_MENU)
        .map(|file| {
            let exists = file.path.exists();
            (file, exists)
        })
        .collect();
    let Ok(mut shown) = state.shown.lock() else {
        return;
    };
    if shown.as_ref() == Some(&files) {
        return;
    }
    if let Err(e) = fill_recent(app, &state.menu, &files) {
        eprintln!("open recent menu: {e}");
        return;
    }
    *shown = Some(files);
}

fn fill_recent(
    app: &AppHandle,
    menu: &Submenu<Wry>,
    files: &[(RecentFile, bool)],
) -> tauri::Result<()> {
    while menu.remove_at(0)?.is_some() {}
    for (file, exists) in files {
        let path = file.path.to_string_lossy();
        let mark = if file.pinned { "★ " } else { "" };
        // A single & marks the next letter as the menu key.
        let label = format!("{mark}{}", path.replace('&', "&&"));
        menu.append(
            &MenuItemBuilder::with_id(format!("{RECENT_PREFIX}{path}"), label)
                .enabled(*exists)
                .build(app)?,
        )?;
    }
    if !files.is_empty() {
        menu.append(&tauri::menu::PredefinedMenuItem::separator(app)?)?;
    }
    menu.append(&MenuItemBuilder::with_id("recentSql", "Manage Recent Files…").build(app)?)?;
    menu.append(
        &MenuItemBuilder::with_id("clearRecentSql", "Clear Recent Files")
            .enabled(!files.is_empty())
            .build(app)?,
    )?;
    Ok(())
}

fn normalize_menu_action(id: &str) -> Option<&str> {
    match id {
        "newConnection" | "connectionNewConnection" => Some("newConnection"),
        "newTab" => Some("newTab"),
        "openSqlFile" => Some("openSqlFile"),
        "saveSql" | "saveSqlAs" | "saveSqlAll" | "recentSql" | "clearRecentSql" => Some(id),
        _ if id.starts_with(RECENT_PREFIX) => Some(id),
        "closeTab" => Some("closeTab"),
        "openSettings" => Some("openSettings"),
        "openShortcuts" => Some("openShortcuts"),
        "refreshTree" | "connectionRefreshTree" => Some("refreshTree"),
        "openAbout" => Some("openAbout"),
        "checkUpdates" => Some("checkUpdates"),
        "openDocumentation" => Some("openDocumentation"),
        _ => None,
    }
}

fn build_menu<R: Runtime, M: Manager<R>>(
    manager: &M,
    recent: &Submenu<R>,
) -> tauri::Result<Menu<R>> {
    let builder = MenuBuilder::new(manager);

    #[cfg(target_os = "macos")]
    let builder = {
        let app_menu = SubmenuBuilder::new(manager, "DBO")
            .about(Some(AboutMetadata {
                name: Some("DBO".into()),
                ..Default::default()
            }))
            .separator()
            .services()
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            .quit()
            .build()?;
        builder.item(&app_menu)
    };

    let file_menu = {
        #[allow(unused_mut)]
        let mut file = SubmenuBuilder::new(manager, "File")
            .item(
                &MenuItemBuilder::with_id("newConnection", "New Connection")
                    .accelerator("CmdOrCtrl+Shift+C")
                    .build(manager)?,
            )
            .item(
                &MenuItemBuilder::with_id("newTab", "New Query Tab")
                    .accelerator("CmdOrCtrl+T")
                    .build(manager)?,
            )
            .item(
                &MenuItemBuilder::with_id("openSqlFile", "Open…")
                    .accelerator("CmdOrCtrl+O")
                    .build(manager)?,
            )
            .item(recent)
            .separator()
            .item(
                &MenuItemBuilder::with_id("saveSql", "Save")
                    .accelerator("CmdOrCtrl+S")
                    .build(manager)?,
            )
            .item(
                &MenuItemBuilder::with_id("saveSqlAs", "Save As…")
                    .accelerator("CmdOrCtrl+Shift+S")
                    .build(manager)?,
            )
            .item(
                &MenuItemBuilder::with_id("saveSqlAll", "Save All")
                    .accelerator("CmdOrCtrl+Alt+S")
                    .build(manager)?,
            )
            .item(
                &MenuItemBuilder::with_id("closeTab", "Close Tab")
                    .accelerator("CmdOrCtrl+W")
                    .build(manager)?,
            )
            .separator()
            .item(
                &MenuItemBuilder::with_id("openSettings", "Settings")
                    .accelerator("CmdOrCtrl+,")
                    .build(manager)?,
            );

        #[cfg(not(target_os = "macos"))]
        {
            file = file
                .separator()
                .item(&PredefinedMenuItem::quit(manager, Some("Quit"))?);
        }

        file.build()?
    };

    let edit_menu = SubmenuBuilder::new(manager, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;

    let view_menu = SubmenuBuilder::new(manager, "View")
        .item(
            &MenuItemBuilder::with_id("refreshTree", "Refresh")
                .accelerator("CmdOrCtrl+R")
                .build(manager)?,
        )
        .build()?;

    let connection_menu = SubmenuBuilder::new(manager, "Connection")
        .item(
            &MenuItemBuilder::with_id("connectionNewConnection", "New Connection")
                .build(manager)?,
        )
        .item(&MenuItemBuilder::with_id("connectionRefreshTree", "Refresh Tree").build(manager)?)
        .build()?;

    let window_menu = SubmenuBuilder::new(manager, "Window")
        .minimize()
        .maximize()
        .separator()
        .fullscreen()
        .build()?;

    let help_menu = SubmenuBuilder::new(manager, "Help")
        .item(&MenuItemBuilder::with_id("openDocumentation", "Documentation").build(manager)?)
        .item(
            &MenuItemBuilder::with_id("openShortcuts", "Keyboard Shortcuts")
                .accelerator("CmdOrCtrl+/")
                .build(manager)?,
        )
        .separator()
        .item(&MenuItemBuilder::with_id("checkUpdates", "Check for Updates").build(manager)?)
        .item(&MenuItemBuilder::with_id("openAbout", "About DBO").build(manager)?)
        .build()?;

    builder
        .item(&file_menu)
        .item(&edit_menu)
        .item(&view_menu)
        .item(&connection_menu)
        .item(&window_menu)
        .item(&help_menu)
        .build()
}
