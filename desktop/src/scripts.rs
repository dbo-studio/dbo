//! The Scripts panel: folders the user added, their .sql files and a watcher that reports changes.
use crate::sql_files::{is_sql_file, FileError, SqlFiles};
use notify_debouncer_mini::{
    new_debouncer,
    notify::{RecommendedWatcher, RecursiveMode},
    DebounceEventResult, Debouncer,
};
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const CHANGED_EVENT: &str = "scripts://changed";
const MAX_INDEXED: usize = 10_000;
const MAX_DEPTH: usize = 20;

type Files<'a> = State<'a, Arc<SqlFiles>>;

#[derive(Default)]
pub struct Watcher(Mutex<Option<Debouncer<RecommendedWatcher>>>);

#[derive(Serialize, Debug, PartialEq)]
pub struct Entry {
    path: PathBuf,
    name: String,
    dir: bool,
}

fn ignored(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules"
}

fn list(dir: &Path) -> Result<Vec<Entry>, FileError> {
    let mut entries: Vec<Entry> = fs::read_dir(dir)?
        .flatten()
        .filter_map(|entry| {
            // Not following links keeps the tree inside the folder and free of loops.
            let kind = entry.file_type().ok()?;
            let name = entry.file_name().into_string().ok()?;
            let shown =
                !ignored(&name) && (kind.is_dir() || (kind.is_file() && is_sql_file(&name)));
            shown.then(|| Entry {
                path: entry.path(),
                name,
                dir: kind.is_dir(),
            })
        })
        .collect();
    entries.sort_by_key(|entry| (!entry.dir, entry.name.to_lowercase()));
    Ok(entries)
}

/// Every .sql file below `dir`, for search.
// shortcut: stops at 10k files, move to an incremental index when the search worker (B1) lands.
fn index(dir: &Path, depth: usize, found: &mut Vec<PathBuf>) {
    for entry in list(dir).unwrap_or_default() {
        if found.len() >= MAX_INDEXED {
            return;
        }
        if !entry.dir {
            found.push(entry.path);
        } else if depth < MAX_DEPTH {
            index(&entry.path, depth + 1, found);
        }
    }
}

/// A plain file name typed by the user, ending in .sql. Never a path.
fn file_name(name: &str) -> Result<String, FileError> {
    let name = name.trim();
    if name.is_empty()
        || name.starts_with('.')
        || name.contains(|c: char| c.is_control() || r#"/\:*?"<>|"#.contains(c))
    {
        return Err(FileError::InvalidPath);
    }
    Ok(if is_sql_file(name) {
        name.to_owned()
    } else {
        format!("{name}.sql")
    })
}

fn create(dir: &Path, name: &str) -> Result<PathBuf, FileError> {
    let path = dir.join(file_name(name)?);
    fs::File::create_new(&path).map_err(|e| match e.kind() {
        std::io::ErrorKind::AlreadyExists => FileError::Exists,
        _ => e.into(),
    })?;
    Ok(path)
}

fn rename(path: &Path, name: &str) -> Result<PathBuf, FileError> {
    let target = path.with_file_name(file_name(name)?);
    // Changing only the case finds the file itself on a case-insensitive disk.
    if target.symlink_metadata().is_ok() && target.canonicalize().ok().as_deref() != Some(path) {
        return Err(FileError::Exists);
    }
    fs::rename(path, &target)?;
    Ok(target)
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, FileError> + Send + 'static,
) -> Result<T, FileError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| FileError::Io)?
}

/// Watches the current folders. Called at start and whenever the list of folders changes.
pub fn watch(app: &AppHandle) {
    let handle = app.clone();
    let watcher = new_debouncer(
        Duration::from_millis(400),
        move |result: DebounceEventResult| {
            let relevant = match result {
                Ok(events) => events.iter().any(|event| {
                    let hidden = |part: std::path::Component| {
                        matches!(part.as_os_str().to_str(), Some(".git" | "node_modules"))
                    };
                    !event.path.components().any(hidden)
                }),
                // Dropped events: list again rather than miss a change.
                Err(_) => true,
            };
            if relevant {
                let _ = handle.emit(CHANGED_EVENT, ());
            }
        },
    );
    let Ok(mut watcher) = watcher else {
        eprintln!("scripts: could not start the folder watcher");
        return;
    };
    let roots = app
        .state::<Arc<SqlFiles>>()
        .roots
        .lock()
        .map(|v| v.clone())
        .unwrap_or_default();
    for root in roots {
        if let Err(e) = watcher.watcher().watch(&root, RecursiveMode::Recursive) {
            eprintln!("scripts: cannot watch a folder: {e}");
        }
    }
    if let Ok(mut current) = app.state::<Watcher>().0.lock() {
        *current = Some(watcher);
    };
}

#[tauri::command]
pub fn script_folders(files: Files<'_>) -> Vec<PathBuf> {
    files.roots.lock().map(|v| v.clone()).unwrap_or_default()
}

#[tauri::command]
pub async fn add_script_folder(
    app: AppHandle,
    files: Files<'_>,
) -> Result<Vec<PathBuf>, FileError> {
    let mut added = Vec::new();
    for item in app
        .dialog()
        .file()
        .blocking_pick_folders()
        .unwrap_or_default()
    {
        let path = item.into_path().map_err(|_| FileError::InvalidPath)?;
        added.push(path.canonicalize()?);
    }
    let roots = files.update_roots(|roots| {
        for path in added {
            if !roots.contains(&path) {
                roots.push(path);
            }
        }
    });
    let _ = blocking(move || {
        watch(&app);
        Ok(())
    })
    .await;
    Ok(roots)
}

#[tauri::command]
pub async fn remove_script_folder(
    app: AppHandle,
    files: Files<'_>,
    path: PathBuf,
) -> Result<Vec<PathBuf>, FileError> {
    let roots = files.update_roots(|roots| roots.retain(|root| root != &path));
    let _ = blocking(move || {
        watch(&app);
        Ok(())
    })
    .await;
    Ok(roots)
}

#[tauri::command]
pub async fn list_scripts(files: Files<'_>, path: PathBuf) -> Result<Vec<Entry>, FileError> {
    let files = files.inner().clone();
    blocking(move || list(&files.in_roots(&path)?)).await
}

#[tauri::command]
pub async fn index_scripts(files: Files<'_>) -> Result<Vec<PathBuf>, FileError> {
    let files = files.inner().clone();
    blocking(move || {
        let roots = files.roots.lock().map_err(|_| FileError::Io)?.clone();
        let mut found = Vec::new();
        for root in roots {
            index(&root, 0, &mut found);
        }
        // One added folder can contain another.
        found.sort();
        found.dedup();
        Ok(found)
    })
    .await
}

#[tauri::command]
pub async fn create_script(
    files: Files<'_>,
    path: PathBuf,
    name: String,
) -> Result<PathBuf, FileError> {
    let files = files.inner().clone();
    blocking(move || create(&files.in_roots(&path)?, &name)).await
}

fn script(files: &SqlFiles, path: &Path) -> Result<PathBuf, FileError> {
    let target = files.in_roots(path)?;
    if target.is_file() && target.to_str().is_some_and(is_sql_file) {
        Ok(target)
    } else {
        Err(FileError::InvalidPath)
    }
}

#[tauri::command]
pub async fn rename_script(
    app: AppHandle,
    files: Files<'_>,
    path: PathBuf,
    name: String,
) -> Result<PathBuf, FileError> {
    let files = files.inner().clone();
    blocking(move || {
        let from = script(&files, &path)?;
        let to = rename(&from, &name)?;
        files.renamed(&from, &to);
        crate::menu::refresh_recent(&app);
        Ok(to)
    })
    .await
}

#[tauri::command]
pub async fn delete_script(
    app: AppHandle,
    files: Files<'_>,
    path: PathBuf,
) -> Result<(), FileError> {
    let files = files.inner().clone();
    blocking(move || {
        let target = script(&files, &path)?;
        #[allow(unused_mut)]
        let mut trash = trash::TrashContext::default();
        // The default drives Finder with AppleScript, which asks for automation access.
        #[cfg(target_os = "macos")]
        {
            use trash::macos::{DeleteMethod, TrashContextExtMacos};
            trash.set_delete_method(DeleteMethod::NsFileManager);
        }
        trash.delete(&target).map_err(|_| FileError::Io)?;
        crate::menu::refresh_recent(&app);
        Ok(())
    })
    .await
}

/// Shows an open file or a scripts folder in Finder or Explorer.
#[tauri::command]
pub fn reveal_script(app: AppHandle, files: Files<'_>, path: String) -> Result<(), FileError> {
    let target = files
        .in_roots(Path::new(&path))
        .or_else(|_| files.approved(&path))?;
    app.opener()
        .reveal_item_in_dir(target)
        .map_err(|_| FileError::Io)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn lists_and_indexes_only_sql_files() {
        let dir = tempdir().unwrap();
        for path in [
            "b/deep.sql",
            "node_modules/x.sql",
            ".git/y.sql",
            "a.SQL",
            "notes.txt",
        ] {
            let path = dir.path().join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, "").unwrap();
        }
        let names: Vec<_> = list(dir.path())
            .unwrap()
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert_eq!(names, ["b", "a.SQL"]);
        let mut found = Vec::new();
        index(dir.path(), 0, &mut found);
        assert_eq!(found.len(), 2);
    }

    #[test]
    fn new_and_renamed_files_stay_in_their_folder_and_never_replace_another() {
        let dir = tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let path = create(&root, "report").unwrap();
        assert_eq!(path, root.join("report.sql"));
        assert_eq!(create(&root, "report.sql"), Err(FileError::Exists));
        for name in ["../out", "a/b", "a\\b", "..", " ", ".hidden"] {
            assert_eq!(create(&root, name), Err(FileError::InvalidPath), "{name}");
        }
        let other = create(&root, "other").unwrap();
        assert_eq!(rename(&path, "other"), Err(FileError::Exists));
        assert_eq!(rename(&path, "Report"), Ok(root.join("Report.sql")));
        assert!(other.exists());
    }

    #[test]
    fn paths_outside_the_added_folders_are_refused() {
        let dir = tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let root = base.join("scripts");
        fs::create_dir(&root).unwrap();
        fs::write(base.join("secret.sql"), "").unwrap();
        fs::write(root.join("mine.sql"), "").unwrap();
        let files = SqlFiles::load(base.join("data"));
        files.update_roots(|roots| roots.push(root.clone()));

        assert!(script(&files, &root.join("mine.sql")).is_ok());
        let outside = script(&files, &root.join("../secret.sql"));
        assert_eq!(outside, Err(FileError::InvalidPath));
        #[cfg(unix)]
        {
            let link = root.join("link.sql");
            std::os::unix::fs::symlink(base.join("secret.sql"), &link).unwrap();
            assert_eq!(script(&files, &link), Err(FileError::InvalidPath));
            assert_eq!(
                files.approved(link.to_str().unwrap()),
                Err(FileError::InvalidPath)
            );
        }
        files.update_roots(|roots| roots.clear());
        assert_eq!(
            script(&files, &root.join("mine.sql")),
            Err(FileError::InvalidPath)
        );
    }
}
