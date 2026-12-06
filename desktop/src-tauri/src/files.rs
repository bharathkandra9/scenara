//! Opening and saving text files for import and export. The dialogs run
//! here, so the webview never chooses or sees a file system path.

use std::fs;
use std::io::Read;

use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

/// The largest file `open_text_file` reads.
const MAX_FILE_BYTES: u64 = 16 << 20;

/// The longest file name suggested in the save dialog.
const MAX_NAME_CHARS: usize = 120;

/// Makes a suggested file name safe to show in the save dialog. It comes
/// from the webview, and often from a document title that a collaborator
/// on a synced project can set, so it keeps no path separators, control
/// or reserved characters, or leading dots.
fn safe_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                ' '
            } else {
                c
            }
        })
        .take(MAX_NAME_CHARS)
        .collect();
    // Leading dots would hide the file; trailing ones Windows refuses.
    let trimmed = cleaned.trim_matches(|c: char| c == '.' || c.is_whitespace());
    if trimmed.is_empty() {
        "Untitled".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Keeps only plain extensions, such as "fountain" or "txt", for the
/// dialog's file type filter.
fn safe_extensions(extensions: &[String]) -> Vec<&str> {
    extensions
        .iter()
        .map(String::as_str)
        .filter(|e| !e.is_empty() && e.len() <= 16 && e.chars().all(|c| c.is_ascii_alphanumeric()))
        .collect()
}

/// Keeps the filter's label short and on one line.
fn safe_label(label: &str) -> String {
    let label: String = label.chars().filter(|c| !c.is_control()).take(60).collect();
    if label.trim().is_empty() {
        "Text".to_string()
    } else {
        label
    }
}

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
    let extensions = safe_extensions(&extensions);
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter(safe_label(&filter_name), &extensions)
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
    let extensions = safe_extensions(&extensions);
    let Some(picked) = app
        .dialog()
        .file()
        .set_file_name(safe_file_name(&suggested_name))
        .add_filter(safe_label(&filter_name), &extensions)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn suggested_names_cannot_name_a_path() {
        assert_eq!(safe_file_name("My Script.fountain"), "My Script.fountain");
        assert_eq!(
            safe_file_name("../../.ssh/authorized_keys"),
            "ssh authorized_keys"
        );
        assert!(!safe_file_name("a/b\\c:d").contains(['/', '\\', ':']));
        assert_eq!(safe_file_name("..."), "Untitled");
        assert_eq!(safe_file_name("line\nbreak"), "line break");
        assert_eq!(
            safe_file_name(&"x".repeat(500)).chars().count(),
            MAX_NAME_CHARS
        );
    }

    #[test]
    fn only_plain_extensions_are_kept() {
        let given = vec![
            "fountain".to_string(),
            "*".to_string(),
            "t/xt".to_string(),
            String::new(),
        ];
        assert_eq!(safe_extensions(&given), vec!["fountain"]);
    }
}
