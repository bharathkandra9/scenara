//! Opening and saving text files for import and export. The dialogs run
//! here, so the webview never chooses or sees a file system path.

use std::fs;
use std::io::Read;

use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

/// The largest file `open_text_file` reads.
const MAX_FILE_BYTES: u64 = 16 << 20;

#[derive(Serialize)]
pub struct OpenedFile {
    name: String,
    text: String,
}

/// Asks the user for a text file and returns its name and contents, or
/// nothing if they cancel.
#[tauri::command]
pub async fn open_text_file(
    app: AppHandle,
    filter_name: String,
    extensions: Vec<String>,
) -> Result<Option<OpenedFile>, String> {
    let extensions: Vec<&str> = extensions.iter().map(String::as_str).collect();
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter(&filter_name, &extensions)
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|e| format!("unsupported file location: {e}"))?;
    let file = fs::File::open(&path).map_err(|e| format!("open file: {e}"))?;
    let mut bytes = Vec::new();
    file.take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("read file: {e}"))?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(format!("file is larger than {} MiB", MAX_FILE_BYTES >> 20));
    }
    let text = String::from_utf8(bytes).map_err(|_| "file is not UTF-8 text".to_string())?;
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(Some(OpenedFile { name, text }))
}

/// Asks the user where to save, then writes the text. Returns false if
/// they cancel.
#[tauri::command]
pub async fn save_text_file(
    app: AppHandle,
    suggested_name: String,
    filter_name: String,
    extensions: Vec<String>,
    text: String,
) -> Result<bool, String> {
    let extensions: Vec<&str> = extensions.iter().map(String::as_str).collect();
    let Some(picked) = app
        .dialog()
        .file()
        .set_file_name(&suggested_name)
        .add_filter(&filter_name, &extensions)
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = picked
        .into_path()
        .map_err(|e| format!("unsupported file location: {e}"))?;
    fs::write(&path, text).map_err(|e| format!("write file: {e}"))?;
    Ok(true)
}
