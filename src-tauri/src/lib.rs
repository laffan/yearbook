//! Tauri shell: hosts the web UI and exposes the shared JSON API
//! (`yearbook_core::api`) over IPC. Heavy work runs on blocking threads.

use std::path::PathBuf;
use std::sync::Arc;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{Emitter, Manager};
use yearbook_core::api::Api;
use yearbook_core::store::Store;

#[cfg(target_os = "ios")]
mod ios;

struct AppState {
    api: Arc<Api>,
}

#[derive(Serialize)]
struct ApiError {
    code: String,
    message: String,
}

impl From<yearbook_core::Error> for ApiError {
    fn from(e: yearbook_core::Error) -> Self {
        ApiError { code: e.code.to_string(), message: e.message }
    }
}

fn internal(e: impl std::fmt::Display) -> ApiError {
    ApiError { code: "internal".into(), message: e.to_string() }
}

/// Generic entry point used by the UI for every API method.
#[tauri::command]
async fn api(state: tauri::State<'_, AppState>, method: String, params: Value) -> Result<Value, ApiError> {
    let api = state.api.clone();
    tauri::async_runtime::spawn_blocking(move || api.call(&method, params))
        .await
        .map_err(internal)?
        .map_err(ApiError::from)
}

/// PDF export with progress events (`export-progress`).
#[tauri::command]
async fn export_pdf(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    project_id: String,
    target: String,
    out_dir: Option<String>,
) -> Result<Value, ApiError> {
    let api = state.api.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut params = json!({ "projectId": project_id, "target": target });
        if let Some(dir) = out_dir {
            params["outDir"] = json!(dir);
        }
        let progress = |fraction: f64, message: &str| {
            let _ = app.emit("export-progress", json!({ "fraction": fraction, "message": message }));
        };
        api.call_with_progress("export.pdf", params, &progress)
    })
    .await
    .map_err(internal)?
    .map_err(ApiError::from)
}

/// Points the system's window buttons take at the top left of the window
/// (iPadOS 26 windowed apps); the toolbars start after them.
#[tauri::command]
async fn window_controls(window: tauri::WebviewWindow) -> f64 {
    #[cfg(target_os = "ios")]
    {
        let (tx, rx) = std::sync::mpsc::channel();
        let sent = window.with_webview(move |w| {
            let _ = tx.send(ios::window_controls_width(&w));
        });
        if sent.is_ok() {
            return rx.recv_timeout(std::time::Duration::from_secs(1)).unwrap_or(0.0);
        }
    }
    let _ = window;
    0.0
}

#[cfg(target_os = "ios")]
fn hide_status_bar(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.with_webview(|w| ios::hide_status_bar(&w));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // Same directory the `yearbook` CLI / MCP server uses by default,
            // so agents and the app share one library.
            let dir = match std::env::var("YEARBOOK_DATA_DIR") {
                Ok(d) => PathBuf::from(d),
                Err(_) => app.path().app_data_dir()?,
            };
            let store = Store::open(&dir).map_err(|e| e.message)?;
            app.asset_protocol_scope().allow_directory(&dir, true)?;
            app.manage(AppState { api: Arc::new(Api::new(store)) });
            #[cfg(target_os = "ios")]
            hide_status_bar(app.handle());
            Ok(())
        })
        .on_window_event(|_window, _event| {
            // Again when the app comes to the front, in case the window was
            // not in its scene yet at launch.
            #[cfg(target_os = "ios")]
            if let tauri::WindowEvent::Focused(true) = _event {
                hide_status_bar(_window.app_handle());
            }
        })
        .invoke_handler(tauri::generate_handler![api, export_pdf, window_controls])
        .run(tauri::generate_context!())
        .expect("error while running Yearbook");
}
