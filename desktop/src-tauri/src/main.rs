// Hide the console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;
mod sidecar;

use std::time::Duration;

use tauri::{Manager, RunEvent, State};

use sidecar::{Connection, Options, Sidecar};

/// How long to wait for the sidecar's handshake. Cold starts on slow disks
/// include opening and migrating the database.
const SIDECAR_STARTUP_TIMEOUT: Duration = Duration::from_secs(20);
/// How long the sidecar gets to finish requests before it is killed.
const SIDECAR_SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(5);

/// Gives the webview the sidecar's address and per-launch token.
#[tauri::command]
fn sidecar_connection(sidecar: State<'_, Sidecar>) -> Connection {
    sidecar.connection().clone()
}

/// The origins the webview's requests carry, which the sidecar allows.
fn webview_origins() -> Vec<String> {
    let mut origins = vec![
        "tauri://localhost".to_string(),      // macOS and Linux
        "http://tauri.localhost".to_string(), // Windows
    ];
    if tauri::is_dev() {
        origins.push("http://localhost:1420".to_string()); // Vite dev server
    }
    origins
}

/// The sidecar is bundled next to the app's executable (bundle.externalBin).
fn sidecar_binary() -> std::io::Result<std::path::PathBuf> {
    let exe = std::env::current_exe()?;
    let dir = exe
        .parent()
        .ok_or_else(|| std::io::Error::other("executable has no directory"))?;
    Ok(dir.join(format!("scenara-sidecar{}", std::env::consts::EXE_SUFFIX)))
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let options = Options {
                binary: sidecar_binary()?,
                data_dir: app.path().app_data_dir()?,
                allowed_origins: webview_origins(),
                startup_timeout: SIDECAR_STARTUP_TIMEOUT,
                shutdown_timeout: SIDECAR_SHUTDOWN_TIMEOUT,
            };
            app.manage(Sidecar::start(&options)?);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            sidecar_connection,
            files::open_text_file,
            files::save_text_file
        ])
        .build(tauri::generate_context!());

    let app = match app {
        Ok(app) => app,
        Err(e) => {
            eprintln!("SCENARA could not start: {e}");
            std::process::exit(1);
        }
    };
    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            if let Some(sidecar) = handle.try_state::<Sidecar>() {
                sidecar.stop();
            }
        }
    });
}
