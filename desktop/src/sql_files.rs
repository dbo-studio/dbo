use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::UNIX_EPOCH,
};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tempfile::NamedTempFile;

const MAX_BYTES: u64 = 50 * 1024 * 1024;
const BOM: &str = "\u{feff}";

#[derive(Debug, Serialize, PartialEq)]
pub enum FileError {
    ReadOnly,
    NotFound,
    Changed,
    TooLarge,
    NotUtf8,
    InvalidPath,
    Io,
}

impl From<io::Error> for FileError {
    fn from(e: io::Error) -> Self {
        match e.kind() {
            io::ErrorKind::PermissionDenied => Self::ReadOnly,
            io::ErrorKind::NotFound => Self::NotFound,
            io::ErrorKind::AlreadyExists => Self::Changed,
            _ => Self::Io,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileStat {
    path: PathBuf,
    mtime_ms: u64,
    read_only: bool,
}

#[derive(Serialize, Deserialize, Debug, PartialEq, Copy, Clone)]
pub enum Encoding {
    #[serde(rename = "utf-8")]
    Utf8,
    #[serde(rename = "utf-8-bom")]
    Bom,
}

#[derive(Serialize, Deserialize, Debug, PartialEq, Copy, Clone)]
pub enum Eol {
    #[serde(rename = "LF")]
    Lf,
    #[serde(rename = "CRLF")]
    Crlf,
    #[serde(rename = "CR")]
    Cr,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlFile {
    #[serde(flatten)]
    stat: FileStat,
    encoding: Encoding,
    eol: Eol,
    text: String,
}

/// The SQL files among launch arguments. A terminal passes them relative to the folder it was in.
pub fn sql_args(args: impl IntoIterator<Item = String>, cwd: &Path) -> Vec<String> {
    args.into_iter()
        .skip(1)
        .filter(|arg| is_sql_file(arg))
        .map(|arg| cwd.join(arg).to_string_lossy().into_owned())
        .collect()
}

pub fn is_sql_file(path: &str) -> bool {
    Path::new(path)
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("sql"))
}

fn sql_path(path: &Path) -> Result<PathBuf, FileError> {
    if !path.is_absolute() || !path.to_str().is_some_and(is_sql_file) {
        return Err(FileError::InvalidPath);
    }
    // Bind the tab to the selected target, never replace a symlink itself.
    let target = match path.canonicalize() {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::NotFound && !path.is_symlink() => path
            .parent()
            .ok_or(FileError::InvalidPath)?
            .canonicalize()?
            .join(path.file_name().ok_or(FileError::InvalidPath)?),
        Err(e) => return Err(e.into()),
    };
    if !target.to_str().is_some_and(is_sql_file) {
        return Err(FileError::InvalidPath);
    }
    Ok(target)
}

fn metadata(path: &Path) -> Result<FileStat, FileError> {
    let info = fs::metadata(path)?;
    if !info.is_file() {
        return Err(FileError::InvalidPath);
    }
    if info.len() > MAX_BYTES {
        return Err(FileError::TooLarge);
    }
    let mtime_ms = info
        .modified()?
        .duration_since(UNIX_EPOCH)
        .map_err(|_| FileError::Io)?
        .as_millis() as u64;
    Ok(FileStat {
        path: path.to_owned(),
        mtime_ms,
        read_only: info.permissions().readonly(),
    })
}

fn read(path: &Path) -> Result<SqlFile, FileError> {
    let stat = metadata(path)?;
    let mut text = String::new();
    File::open(path)?
        .take(MAX_BYTES + 1)
        .read_to_string(&mut text)
        .map_err(|err| {
            if err.kind() == io::ErrorKind::InvalidData {
                FileError::NotUtf8
            } else {
                err.into()
            }
        })?;
    if text.len() as u64 > MAX_BYTES {
        return Err(FileError::TooLarge);
    }
    let encoding = if text.starts_with(BOM) {
        text.drain(..BOM.len());
        Encoding::Bom
    } else {
        Encoding::Utf8
    };
    let eol = if text.contains("\r\n") {
        Eol::Crlf
    } else if text.contains('\r') {
        Eol::Cr
    } else {
        Eol::Lf
    };
    if metadata(path)?.mtime_ms != stat.mtime_ms {
        return Err(FileError::Changed);
    }
    Ok(SqlFile {
        stat,
        encoding,
        eol,
        text,
    })
}

// A missing expected time means create only. Save As confirms replacement in
// the picker and supplies the version observed there.
fn check(
    path: &Path,
    expected: Option<u64>,
    force: bool,
) -> Result<Option<fs::Permissions>, FileError> {
    match metadata(path) {
        Err(FileError::NotFound) if expected.is_none() || force => Ok(None),
        Ok(stat) => {
            if stat.read_only {
                return Err(FileError::ReadOnly);
            }
            if !force && Some(stat.mtime_ms) != expected {
                return Err(FileError::Changed);
            }
            Ok(Some(fs::metadata(path)?.permissions()))
        }
        Err(e) => Err(e),
    }
}

pub(crate) fn atomic_write(
    path: &Path,
    bytes: &[u8],
    before_replace: impl FnOnce() -> Result<Option<fs::Permissions>, FileError>,
) -> Result<(), FileError> {
    let parent = path.parent().ok_or(FileError::InvalidPath)?;
    let mut temp = NamedTempFile::new_in(parent)?;
    temp.write_all(bytes)?;
    // Without this a power cut after the rename can leave an empty file in place of the old one.
    temp.as_file().sync_all()?;
    if let Some(mode) = before_replace()? {
        temp.as_file().set_permissions(mode)?;
        temp.persist(path).map_err(|e| FileError::from(e.error))?;
    } else {
        temp.persist_noclobber(path)
            .map_err(|e| FileError::from(e.error))?;
    }
    Ok(())
}

fn write(
    path: &Path,
    text: &str,
    expected: Option<u64>,
    force: bool,
    encoding: Option<Encoding>,
    eol: Option<Eol>,
) -> Result<FileStat, FileError> {
    check(path, expected, force)?;
    let previous = if (encoding.is_none() || eol.is_none()) && path.exists() {
        Some(read(path)?)
    } else {
        None
    };
    let encoding = encoding
        .or_else(|| previous.as_ref().map(|v| v.encoding))
        .unwrap_or(Encoding::Utf8);
    let eol = eol
        .or_else(|| previous.as_ref().map(|v| v.eol))
        .unwrap_or(Eol::Lf);
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut data = match eol {
        Eol::Lf => normalized,
        Eol::Crlf => normalized.replace('\n', "\r\n"),
        Eol::Cr => normalized.replace('\n', "\r"),
    };
    if encoding == Encoding::Bom {
        data.insert_str(0, BOM)
    }
    if data.len() as u64 > MAX_BYTES {
        return Err(FileError::TooLarge);
    }
    atomic_write(path, data.as_bytes(), || check(path, expected, force))?;
    metadata(path)
}

// The webview cannot register arbitrary paths. Only native dialogs, drops and
// launch events add grants. Retain them across launches for restored tabs.
pub struct SqlFiles {
    recent: Mutex<Vec<PathBuf>>,
    data: PathBuf,
    writes: Mutex<()>,
}

impl SqlFiles {
    pub fn load(dir: PathBuf) -> Self {
        let data = dir.join("sql-paths.json");
        let recent = fs::read(&data)
            .ok()
            .and_then(|data| serde_json::from_slice(&data).ok())
            .unwrap_or_default();
        Self {
            recent: Mutex::new(recent),
            data,
            writes: Mutex::new(()),
        }
    }

    pub fn authorize(&self, paths: impl IntoIterator<Item = PathBuf>) {
        if let Ok(mut recent) = self.recent.lock() {
            for path in paths {
                if let Ok(checked) = sql_path(&path) {
                    recent.retain(|entry| entry != &checked);
                    recent.insert(0, checked);
                }
            }
            if let Ok(data) = serde_json::to_vec(&*recent) {
                let _ = fs::create_dir_all(self.data.parent().unwrap());
                let _ = atomic_write(&self.data, &data, || {
                    Ok(fs::metadata(&self.data).ok().map(|v| v.permissions()))
                });
            }
        }
    }

    fn approved(&self, path: &str) -> Result<PathBuf, FileError> {
        let target = sql_path(Path::new(path))?;
        if !self
            .recent
            .lock()
            .map_err(|_| FileError::Io)?
            .contains(&target)
        {
            return Err(FileError::InvalidPath);
        }
        Ok(target)
    }
}

#[tauri::command]
pub async fn read_sql_file(
    files: State<'_, std::sync::Arc<SqlFiles>>,
    path: String,
) -> Result<SqlFile, FileError> {
    let target = files.approved(&path)?;
    tauri::async_runtime::spawn_blocking(move || read(&target))
        .await
        .map_err(|_| FileError::Io)?
}

#[tauri::command]
pub fn stat_sql_file(
    files: State<'_, std::sync::Arc<SqlFiles>>,
    path: String,
) -> Result<FileStat, FileError> {
    metadata(&files.approved(&path)?)
}

#[tauri::command]
pub async fn write_sql_file(
    files: State<'_, std::sync::Arc<SqlFiles>>,
    path: String,
    text: String,
    expected_mtime_ms: Option<u64>,
    force: Option<bool>,
    encoding: Option<Encoding>,
    eol: Option<Eol>,
) -> Result<FileStat, FileError> {
    let files = files.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = files.writes.lock().map_err(|_| FileError::Io)?;
        let path = files.approved(&path)?;
        write(
            &path,
            &text,
            expected_mtime_ms,
            force.unwrap_or(false),
            encoding,
            eol,
        )
    })
    .await
    .map_err(|_| FileError::Io)?
}

#[tauri::command]
pub async fn choose_sql_files(
    app: AppHandle,
    files: State<'_, std::sync::Arc<SqlFiles>>,
) -> Result<Vec<PathBuf>, FileError> {
    let picked = app
        .dialog()
        .file()
        .add_filter("SQL", &["sql"])
        .blocking_pick_files()
        .unwrap_or_default();
    let mut paths = Vec::new();
    for item in picked {
        let path = item.into_path().map_err(|_| FileError::InvalidPath)?;
        paths.push(sql_path(&path)?);
    }
    files.authorize(paths.clone());
    Ok(paths)
}

#[tauri::command]
pub async fn choose_sql_destination(
    app: AppHandle,
    files: State<'_, std::sync::Arc<SqlFiles>>,
    name: String,
) -> Result<Option<PathBuf>, FileError> {
    let filename = Path::new(&name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("query.sql");
    let mut picker = app
        .dialog()
        .file()
        .add_filter("SQL", &["sql"])
        .set_file_name(filename);
    if let Some(dir) = files
        .recent
        .lock()
        .map_err(|_| FileError::Io)?
        .first()
        .and_then(|p| p.parent())
    {
        picker = picker.set_directory(dir);
    }
    let Some(item) = picker.blocking_save_file() else {
        return Ok(None);
    };
    let mut path = item.into_path().map_err(|_| FileError::InvalidPath)?;
    if path.extension().is_none() {
        path.set_extension("sql");
    }
    let path = sql_path(&path)?;
    files.authorize([path.clone()]);
    Ok(Some(path))
}

#[tauri::command]
pub fn recent_sql_files(files: State<'_, std::sync::Arc<SqlFiles>>) -> Vec<PathBuf> {
    files
        .recent
        .lock()
        .map(|recent| recent.iter().take(20).cloned().collect())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn replacement_is_atomic_and_rejects_stale_edits() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("report.sql");
        write(&path, "initial", None, false, None, None).unwrap();
        let old = File::open(&path).unwrap();
        let stat = metadata(&path).unwrap();
        let stale = write(&path, "unsafe", Some(stat.mtime_ms - 1), false, None, None);
        assert_eq!(stale.err(), Some(FileError::Changed));
        assert_eq!(fs::read_to_string(&path).unwrap(), "initial");
        write(&path, "replacement", Some(stat.mtime_ms), false, None, None).unwrap();
        let mut body = String::new();
        old.take(MAX_BYTES).read_to_string(&mut body).unwrap();
        assert_eq!(body, "initial");
        assert_eq!(read(&path).unwrap().text, "replacement");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn launch_arguments_are_resolved_against_the_callers_folder() {
        let cwd = tempdir().unwrap();
        let absolute = cwd.path().join("other.sql").to_string_lossy().into_owned();
        let args = ["dbo", "report.sql", "--minimized", "notes.txt", &absolute];
        assert_eq!(
            sql_args(args.map(String::from), cwd.path()),
            [
                cwd.path().join("report.sql").to_string_lossy().into_owned(),
                absolute.clone()
            ]
        );
    }

    #[test]
    fn a_deleted_file_is_written_again_when_forced_or_expected_missing() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("gone.sql");
        let missing = write(&path, "edit", Some(1), false, None, None);
        assert_eq!(missing.err(), Some(FileError::NotFound));
        write(&path, "edit", None, false, None, None).unwrap();
        fs::remove_file(&path).unwrap();
        write(&path, "forced", Some(1), true, None, None).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "forced");
    }

    #[test]
    fn roundtrip_bom_and_crlf_through_editor() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("draft.SQL");
        fs::write(&path, "\u{feff}select 1;\r\n").unwrap();
        let original = read(&path).unwrap();
        assert_eq!(original.encoding, Encoding::Bom);
        assert_eq!(original.eol, Eol::Crlf);
        assert_eq!(original.text, "select 1;\r\n");
        write(
            &path,
            "select 2;\nselect 3;",
            Some(original.stat.mtime_ms),
            false,
            None,
            None,
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(path).unwrap(),
            "\u{feff}select 2;\r\nselect 3;"
        );
    }

    #[test]
    fn refuse_read_only_and_invalid_files_without_touching_them() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("sample.sql");
        assert_eq!(read(&path).err(), Some(FileError::NotFound));
        fs::write(&path, [0xff]).unwrap();
        assert_eq!(read(&path).err(), Some(FileError::NotUtf8));
        let mode = fs::metadata(&path).unwrap().permissions();
        let mut locked = mode.clone();
        locked.set_readonly(true);
        fs::set_permissions(&path, locked).unwrap();
        assert_eq!(
            write(&path, "", None, true, None, None).err(),
            Some(FileError::ReadOnly)
        );
        fs::set_permissions(&path, mode).unwrap();
        assert_eq!(fs::read(&path).unwrap(), [0xff]);
        File::create(&path).unwrap().set_len(MAX_BYTES + 1).unwrap();
        assert_eq!(read(&path).err(), Some(FileError::TooLarge));
        let files = SqlFiles::load(dir.path().to_path_buf());
        assert_eq!(
            files.approved(path.to_str().unwrap()).err(),
            Some(FileError::InvalidPath)
        );
        assert_eq!(
            sql_path(&path.with_extension("txt")).err(),
            Some(FileError::InvalidPath)
        );
    }

    #[cfg(unix)]
    #[test]
    fn writes_follow_the_approved_symlink_target() {
        let dir = tempdir().unwrap();
        let link = dir.path().join("link.sql");
        let path = dir.path().join("actual.sql");
        fs::write(&path, "old").unwrap();
        std::os::unix::fs::symlink(&path, &link).unwrap();
        let files = SqlFiles::load(dir.path().to_owned());
        files.authorize([link.clone()]);
        let checked = files.approved(link.to_str().unwrap()).unwrap();
        write(
            &checked,
            "new",
            Some(metadata(&checked).unwrap().mtime_ms),
            false,
            None,
            None,
        )
        .unwrap();
        assert!(link.is_symlink());
        assert_eq!(fs::read_to_string(path).unwrap(), "new");
    }

    #[test]
    #[ignore = "local storage benchmark: cargo test sql_save_latency -- --ignored --nocapture"]
    fn sql_save_latency() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("latency.sql");
        let contents = "select 1;\n".repeat(90000);
        let mut elapsed = Vec::new();
        let mut version = None;
        for _ in 0..60 {
            let start = std::time::Instant::now();
            version = Some(
                write(
                    &path,
                    &contents,
                    version,
                    false,
                    Some(Encoding::Utf8),
                    Some(Eol::Crlf),
                )
                .unwrap()
                .mtime_ms,
            );
            elapsed.push(start.elapsed());
        }
        elapsed.sort();
        let p95 = elapsed[56];
        println!("SQL save 900 KB, p95 {p95:?}");
        assert!(p95 < std::time::Duration::from_millis(50));
    }
}
