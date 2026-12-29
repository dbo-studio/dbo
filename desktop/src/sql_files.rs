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

const MAX_BYTES: u64 = 64 * 1024 * 1024;
const MAX_RECENT: usize = 50;
const BOM: &[u8] = &[0xef, 0xbb, 0xbf];
const BOM_LE: &[u8] = &[0xff, 0xfe];
const BOM_BE: &[u8] = &[0xfe, 0xff];

#[derive(Debug, Serialize, PartialEq)]
pub enum FileError {
    ReadOnly,
    NotFound,
    Changed,
    Exists,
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
    #[serde(rename = "utf-16le")]
    Utf16Le,
    #[serde(rename = "utf-16be")]
    Utf16Be,
    /// Decoded from a guessed legacy encoding, so it is never written back.
    #[serde(rename = "other")]
    Other,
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
    /// Name of the guessed encoding when `encoding` is `Other`.
    #[serde(skip_serializing_if = "Option::is_none")]
    detected: Option<&'static str>,
    eol: Eol,
    text: String,
}

/// Turns file bytes into text. Only encodings that can be written back unchanged are editable.
fn decode(bytes: Vec<u8>) -> (String, Encoding, Option<&'static str>) {
    if let Some(body) = bytes.strip_prefix(BOM) {
        if let Ok(text) = std::str::from_utf8(body) {
            return (text.to_owned(), Encoding::Bom, None);
        }
    }
    for (mark, codec, encoding) in [
        (BOM_LE, encoding_rs::UTF_16LE, Encoding::Utf16Le),
        (BOM_BE, encoding_rs::UTF_16BE, Encoding::Utf16Be),
    ] {
        if let Some(body) = bytes.strip_prefix(mark) {
            if let Some(text) = codec.decode_without_bom_handling_and_without_replacement(body) {
                return (text.into_owned(), encoding, None);
            }
        }
    }
    let codec = match utf16_without_mark(&bytes) {
        Some(codec) => codec,
        None => match String::from_utf8(bytes) {
            Ok(text) => return (text, Encoding::Utf8, None),
            Err(e) => {
                let bytes = e.into_bytes();
                let mut detector =
                    chardetng::EncodingDetector::new(chardetng::Iso2022JpDetection::Deny);
                detector.feed(&bytes, true);
                let codec = detector.guess(None, chardetng::Utf8Detection::Deny);
                return guessed(codec, &bytes);
            }
        },
    };
    guessed(codec, &bytes)
}

fn guessed(
    codec: &'static encoding_rs::Encoding,
    bytes: &[u8],
) -> (String, Encoding, Option<&'static str>) {
    let (text, _) = codec.decode_without_bom_handling(bytes);
    (text.into_owned(), Encoding::Other, Some(codec.name()))
}

/// UTF-16 saved without a mark is valid UTF-8 full of NULs: Latin text has one in every other byte.
fn utf16_without_mark(bytes: &[u8]) -> Option<&'static encoding_rs::Encoding> {
    let sample = &bytes[..bytes.len().min(4096)];
    let nuls = |offset: usize| {
        sample
            .iter()
            .skip(offset)
            .step_by(2)
            .filter(|b| **b == 0)
            .count()
    };
    let many = sample.len() / 5;
    if many == 0 {
        return None;
    }
    match (nuls(0) > many, nuls(1) > many) {
        (false, true) => Some(encoding_rs::UTF_16LE),
        (true, false) => Some(encoding_rs::UTF_16BE),
        _ => None,
    }
}

fn encode(text: &str, encoding: Encoding) -> Result<Vec<u8>, FileError> {
    let units = |mark: &[u8], bytes: fn(u16) -> [u8; 2]| {
        let mut data = mark.to_vec();
        data.extend(text.encode_utf16().flat_map(bytes));
        data
    };
    Ok(match encoding {
        Encoding::Utf8 => text.as_bytes().to_vec(),
        Encoding::Bom => [BOM, text.as_bytes()].concat(),
        Encoding::Utf16Le => units(BOM_LE, u16::to_le_bytes),
        Encoding::Utf16Be => units(BOM_BE, u16::to_be_bytes),
        Encoding::Other => return Err(FileError::NotUtf8),
    })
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

pub(crate) fn sql_path(path: &Path) -> Result<PathBuf, FileError> {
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
    let mut bytes = Vec::new();
    File::open(path)?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(FileError::TooLarge);
    }
    let (text, encoding, detected) = decode(bytes);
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
        detected,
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
    let text = match eol {
        Eol::Lf => normalized,
        Eol::Crlf => normalized.replace('\n', "\r\n"),
        Eol::Cr => normalized.replace('\n', "\r"),
    };
    let data = encode(&text, encoding)?;
    if data.len() as u64 > MAX_BYTES {
        return Err(FileError::TooLarge);
    }
    atomic_write(path, &data, || check(path, expected, force))?;
    metadata(path)
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct RecentFile {
    pub path: PathBuf,
    pub pinned: bool,
}

fn load_json<T: serde::de::DeserializeOwned + Default>(path: &Path) -> T {
    fs::read(path)
        .ok()
        .and_then(|data| serde_json::from_slice(&data).ok())
        .unwrap_or_default()
}

fn store_json(path: &Path, value: &impl Serialize) {
    if let (Ok(data), Some(dir)) = (serde_json::to_vec(value), path.parent()) {
        let _ = fs::create_dir_all(dir);
        let _ = atomic_write(path, &data, || {
            Ok(fs::metadata(path).ok().map(|v| v.permissions()))
        });
    }
}

// The webview cannot register arbitrary paths. Only native dialogs, drops and
// launch events add grants. Retain them across launches for restored tabs.
// Recent files are a separate list, so clearing it never cuts off an open tab.
pub struct SqlFiles {
    grants: Mutex<Vec<PathBuf>>,
    recent: Mutex<Vec<RecentFile>>,
    pub(crate) roots: Mutex<Vec<PathBuf>>,
    dir: PathBuf,
    writes: Mutex<()>,
}

impl SqlFiles {
    pub fn load(dir: PathBuf) -> Self {
        Self {
            grants: Mutex::new(load_json(&dir.join("sql-paths.json"))),
            recent: Mutex::new(load_json(&dir.join("recent_files.json"))),
            roots: Mutex::new(load_json(&dir.join("script_folders.json"))),
            dir,
            writes: Mutex::new(()),
        }
    }

    pub fn authorize(&self, paths: impl IntoIterator<Item = PathBuf>) {
        if let Ok(mut grants) = self.grants.lock() {
            for path in paths {
                if let Ok(checked) = sql_path(&path) {
                    grants.retain(|entry| entry != &checked);
                    grants.insert(0, checked);
                }
            }
            store_json(&self.dir.join("sql-paths.json"), &*grants);
        }
    }

    pub(crate) fn update_roots(&self, change: impl FnOnce(&mut Vec<PathBuf>)) -> Vec<PathBuf> {
        let Ok(mut roots) = self.roots.lock() else {
            return vec![];
        };
        change(&mut roots);
        store_json(&self.dir.join("script_folders.json"), &*roots);
        roots.clone()
    }

    fn update_recent(&self, change: impl FnOnce(&mut Vec<RecentFile>)) {
        if let Ok(mut recent) = self.recent.lock() {
            change(&mut recent);
            store_json(&self.dir.join("recent_files.json"), &*recent);
        }
    }

    /// Pinned files first, then the most recently used.
    pub fn recent(&self) -> Vec<RecentFile> {
        let mut list = self.recent.lock().map(|v| v.clone()).unwrap_or_default();
        list.sort_by_key(|entry| !entry.pinned);
        list
    }

    fn remember(&self, path: PathBuf) {
        // Keeps the file open to its tab after its scripts folder is removed from the panel.
        self.authorize([path.clone()]);
        self.update_recent(|recent| {
            let pinned = recent.iter().any(|v| v.path == path && v.pinned);
            recent.retain(|v| v.path != path);
            recent.insert(0, RecentFile { path, pinned });
            while recent.len() > MAX_RECENT {
                let last = recent.iter().rposition(|v| !v.pinned);
                recent.remove(last.unwrap_or(MAX_RECENT));
            }
        });
    }

    /// A renamed file keeps its access and its place among the recent files.
    pub(crate) fn renamed(&self, from: &Path, to: &Path) {
        if self
            .grants
            .lock()
            .is_ok_and(|v| v.iter().any(|p| p == from))
        {
            self.authorize([to.to_owned()]);
        }
        self.update_recent(|recent| {
            for entry in recent.iter_mut().filter(|v| v.path == from) {
                entry.path = to.to_owned();
            }
        });
    }

    /// The canonical path, when it is inside a folder the user added. Symlinks that leave it are refused.
    pub(crate) fn in_roots(&self, path: &Path) -> Result<PathBuf, FileError> {
        let target = path.canonicalize()?;
        let roots = self.roots.lock().map_err(|_| FileError::Io)?;
        if roots.iter().any(|root| target.starts_with(root)) {
            Ok(target)
        } else {
            Err(FileError::InvalidPath)
        }
    }

    pub(crate) fn approved(&self, path: &str) -> Result<PathBuf, FileError> {
        let target = sql_path(Path::new(path))?;
        let granted = self
            .grants
            .lock()
            .map_err(|_| FileError::Io)?
            .contains(&target);
        let roots = self.roots.lock().map_err(|_| FileError::Io)?;
        if !granted && !roots.iter().any(|root| target.starts_with(root)) {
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
        .grants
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
pub fn recent_sql_files(files: State<'_, std::sync::Arc<SqlFiles>>) -> Vec<RecentFile> {
    files.recent()
}

/// Puts an opened or saved file at the top of the recent files.
#[tauri::command]
pub async fn remember_sql_file(
    app: AppHandle,
    files: State<'_, std::sync::Arc<SqlFiles>>,
    path: String,
) -> Result<(), FileError> {
    files.remember(files.approved(&path)?);
    crate::menu::refresh_recent(&app);
    Ok(())
}

#[tauri::command]
pub async fn pin_recent_sql_file(
    app: AppHandle,
    files: State<'_, std::sync::Arc<SqlFiles>>,
    path: PathBuf,
    pinned: bool,
) -> Result<Vec<RecentFile>, FileError> {
    files.update_recent(|recent| {
        for entry in recent.iter_mut().filter(|v| v.path == path) {
            entry.pinned = pinned;
        }
    });
    crate::menu::refresh_recent(&app);
    Ok(files.recent())
}

/// Clears the list but keeps pinned files.
#[tauri::command]
pub async fn clear_recent_sql_files(
    app: AppHandle,
    files: State<'_, std::sync::Arc<SqlFiles>>,
) -> Result<Vec<RecentFile>, FileError> {
    files.update_recent(|recent| recent.retain(|v| v.pinned));
    crate::menu::refresh_recent(&app);
    Ok(files.recent())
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
        assert_eq!(read(&path).unwrap().encoding, Encoding::Other);
        let legacy = write(&path, "x", None, true, Some(Encoding::Other), None);
        assert_eq!(legacy.err(), Some(FileError::NotUtf8));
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

    #[test]
    fn utf16_is_saved_back_in_its_own_encoding_and_line_endings() {
        let dir = tempdir().unwrap();
        for (encoding, bytes) in [
            (Encoding::Utf16Le, u16::to_le_bytes as fn(u16) -> [u8; 2]),
            (Encoding::Utf16Be, u16::to_be_bytes),
        ] {
            let raw = |text: &str| -> Vec<u8> { text.encode_utf16().flat_map(bytes).collect() };
            let path = dir.path().join("wide.sql");
            fs::write(&path, raw("\u{feff}select 'سلام 😀';\r\n")).unwrap();
            let file = read(&path).unwrap();
            assert_eq!((file.encoding, file.eol), (encoding, Eol::Crlf));
            assert_eq!(file.text, "select 'سلام 😀';\r\n");
            let time = Some(file.stat.mtime_ms);
            write(
                &path,
                "select 'é';\n",
                time,
                false,
                Some(encoding),
                Some(file.eol),
            )
            .unwrap();
            assert_eq!(fs::read(&path).unwrap(), raw("\u{feff}select 'é';\r\n"));

            // Without the mark it is only a guess, so it opens read-only.
            fs::write(&path, raw("select 1 from table_name;")).unwrap();
            let file = read(&path).unwrap();
            assert_eq!(file.encoding, Encoding::Other);
            assert_eq!(file.text, "select 1 from table_name;");
        }
    }

    #[test]
    fn a_legacy_encoding_is_guessed() {
        let (bytes, ..) = encoding_rs::WINDOWS_1256.encode("-- گزارش فروش ماهانه مشتریان شرکت");
        let (text, encoding, detected) = decode(bytes.into_owned());
        assert_eq!(
            (encoding, detected),
            (Encoding::Other, Some("windows-1256"))
        );
        assert!(text.contains("گزارش"));
    }

    #[test]
    fn recent_files_are_unique_capped_and_keep_pins_and_grants() {
        let dir = tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let files = SqlFiles::load(root.join("data"));
        for i in 0..60 {
            let path = root.join(format!("{i}.sql"));
            fs::write(&path, "").unwrap();
            files.remember(path);
            if i == 0 {
                files.update_recent(|v| v[0].pinned = true);
            }
        }
        files.remember(root.join("30.sql"));
        let recent = SqlFiles::load(root.join("data")).recent();
        assert_eq!(recent.len(), MAX_RECENT);
        assert_eq!(recent[0].path, root.join("0.sql"));
        assert_eq!(recent[1].path, root.join("30.sql"));
        files.update_recent(|v| v.retain(|v| v.pinned));
        assert_eq!(files.recent().len(), 1);
        assert!(files
            .approved(root.join("59.sql").to_str().unwrap())
            .is_ok());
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
