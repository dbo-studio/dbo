use crate::sql_files::{atomic_write, FileError};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};
use tauri::{AppHandle, Emitter, Manager};

const LIMIT: usize = 50 * 1024 * 1024;
static IO: Mutex<()> = Mutex::new(());
static DIRTY: AtomicBool = AtomicBool::new(false);
static ASKING: AtomicBool = AtomicBool::new(false);

#[derive(Serialize, Deserialize)]
pub struct Draft {
    id: String,
    tab: serde_json::Value,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    text: String,
}

fn valid(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 128
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn folder(app: &AppHandle, scope: String) -> Result<PathBuf, FileError> {
    if !valid(&scope) {
        return Err(FileError::InvalidPath);
    }
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|_| FileError::Io)?
        .join("recovery")
        .join(scope))
}

fn replace(path: &Path, data: &[u8]) -> Result<(), FileError> {
    atomic_write(path, data, || match fs::metadata(path) {
        Ok(meta) => Ok(Some(meta.permissions())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    })
}

fn store(dir: &Path, mut drafts: Vec<Draft>) -> Result<(), FileError> {
    let mut contents = Vec::new();
    for draft in &mut drafts {
        if !valid(&draft.id) {
            return Err(FileError::InvalidPath);
        }
        contents.push((
            dir.join(format!("{}.sql", draft.id)),
            std::mem::take(&mut draft.text),
        ));
    }
    let json = serde_json::to_vec(&drafts).map_err(|_| FileError::Io)?;
    if json.len() + contents.iter().map(|(_, s)| s.len()).sum::<usize>() > LIMIT {
        return Err(FileError::TooLarge);
    }
    fs::create_dir_all(dir)?;
    for (path, text) in &contents {
        if fs::read(path).ok().as_deref() != Some(text.as_bytes()) {
            replace(path, text.as_bytes())?;
        }
    }
    let index = dir.join("index.json");
    if fs::read(&index).ok().as_deref() != Some(&json) {
        replace(&index, &json)?;
    }
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        if path.extension().is_some_and(|ext| ext == "sql")
            && !contents.iter().any(|(p, _)| p == &path)
        {
            fs::remove_file(path)?;
        }
    }
    Ok(())
}

fn load(dir: &Path) -> Result<Vec<Draft>, FileError> {
    let index = dir.join("index.json");
    if !index.try_exists()? {
        return Ok(vec![]);
    }
    let mut drafts: Vec<Draft> =
        serde_json::from_slice(&fs::read(index)?).map_err(|_| FileError::Io)?;
    for draft in &mut drafts {
        if !valid(&draft.id) {
            return Err(FileError::InvalidPath);
        }
        draft.text = fs::read_to_string(dir.join(format!("{}.sql", draft.id)))?;
    }
    Ok(drafts)
}

#[tauri::command]
pub async fn sql_recovery(
    app: AppHandle,
    scope: String,
    drafts: Option<Vec<Draft>>,
) -> Result<Vec<Draft>, FileError> {
    let dir = folder(&app, scope)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = IO.lock().map_err(|_| FileError::Io)?;
        if let Some(items) = drafts {
            store(&dir, items)?;
            Ok(vec![])
        } else {
            load(&dir)
        }
    })
    .await
    .map_err(|_| FileError::Io)?
}

#[tauri::command]
pub fn sql_dirty(dirty: bool) {
    DIRTY.store(dirty, Ordering::SeqCst);
    // A page that was asked and then went away never answers, so the next quit asks again.
    if !dirty {
        ASKING.store(false, Ordering::SeqCst);
    }
}

pub fn intercept(app: &AppHandle) -> bool {
    if !DIRTY.load(Ordering::SeqCst) {
        return false;
    }
    if !ASKING.swap(true, Ordering::SeqCst) {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.set_focus();
        }
        if app
            .emit(
                crate::menu::MENU_ACTION_EVENT,
                crate::menu::MenuActionPayload {
                    id: "quitSql".into(),
                },
            )
            .is_err()
        {
            ASKING.store(false, Ordering::SeqCst);
        }
    }
    true
}

#[tauri::command]
pub fn resolve_sql_exit(app: AppHandle, allow: bool) {
    if allow {
        sql_dirty(false);
        app.exit(0);
    }
    ASKING.store(false, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recovery_after_kill() {
        if let Some(root) = std::env::var_os("DBO_RECOVERY_TEST_DIR") {
            let dir = Path::new(&root);
            store(
                dir,
                vec!["bound", "untitled"]
                    .into_iter()
                    .map(|id| Draft {
                        id: id.into(),
                        tab: serde_json::json!({"id":id}),
                        text: format!("SELECT '{id}';"),
                    })
                    .collect(),
            )
            .unwrap();
            fs::write(dir.join("ready"), []).unwrap();
            loop {
                std::thread::park();
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let mut child = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "recovery::tests::recovery_after_kill"])
            .env("DBO_RECOVERY_TEST_DIR", dir.path())
            .spawn()
            .unwrap();
        for _ in 0..500 {
            if dir.path().join("ready").exists() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        child.kill().unwrap();
        let status = child.wait().unwrap();
        #[cfg(unix)]
        assert_eq!(
            std::os::unix::process::ExitStatusExt::signal(&status),
            Some(9)
        );
        #[cfg(not(unix))]
        assert!(!status.success());
        let drafts = load(dir.path()).unwrap();
        assert_eq!(drafts.len(), 2);
        assert_eq!(drafts[0].text, "SELECT 'bound';");
        assert_eq!(drafts[1].text, "SELECT 'untitled';");
        store(dir.path(), vec![]).unwrap();
        assert!(!dir.path().join("bound.sql").exists());
        assert!(load(dir.path()).unwrap().is_empty());
    }
}
