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
#[cfg(target_os = "ios")]
mod ios_menu;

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
    // iPadOS has no folder picker here: export to the app's own folder,
    // which the Files app shows (UIFileSharingEnabled in Info.ios.plist).
    let books_dir = if cfg!(target_os = "ios") { Some(app.path().document_dir().map_err(internal)?) } else { None };
    tauri::async_runtime::spawn_blocking(move || {
        let mut params = json!({ "projectId": project_id, "target": target });
        if let Some(dir) = out_dir {
            params["outDir"] = json!(dir);
        }
        if let Some(dir) = books_dir {
            params["booksDir"] = json!(dir);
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

/// Where a popover points: the element it belongs to, in CSS pixels, which
/// are points in the web view.
#[derive(serde::Deserialize)]
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
struct Anchor {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Open the iPadOS share sheet for exported PDFs.
#[tauri::command]
async fn share_files(window: tauri::WebviewWindow, paths: Vec<PathBuf>, anchor: Anchor) -> Result<(), ApiError> {
    #[cfg(target_os = "ios")]
    {
        let documents = window.path().document_dir().and_then(|d| Ok(d.canonicalize()?)).map_err(internal)?;
        let mut files = Vec::new();
        for path in paths {
            let file = path.canonicalize().map_err(|_| internal("The exported PDF is no longer there. Export it again."))?;
            if !file.starts_with(&documents) {
                return Err(internal("Only exported files can be shared"));
            }
            files.push(file);
        }
        let (tx, rx) = std::sync::mpsc::channel();
        window
            .with_webview(move |w| {
                let _ = tx.send(ios::share(&w, &files, (anchor.x, anchor.y, anchor.width, anchor.height)));
            })
            .map_err(internal)?;
        match rx.recv_timeout(std::time::Duration::from_secs(5)) {
            Ok(true) => Ok(()),
            _ => Err(internal("The share sheet could not be opened")),
        }
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = (window, paths, anchor);
        Err(internal("Sharing is only available on iPad"))
    }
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

/// Show the menu bar's commands (iPad; on the Mac the UI builds the menu bar
/// itself, through Tauri). Called again whenever their state changes.
#[tauri::command]
async fn set_menu(app: tauri::AppHandle, menus: Value) -> Result<(), ApiError> {
    #[cfg(target_os = "ios")]
    {
        let menus: Vec<ios_menu::MenuSpec> = serde_json::from_value(menus).map_err(internal)?;
        let handle = app.clone();
        app.run_on_main_thread(move || ios_menu::set(&handle, menus)).map_err(internal)
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = (app, menus);
        Ok(())
    }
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
        .invoke_handler(tauri::generate_handler![api, export_pdf, share_files, window_controls, set_menu])
        .run(tauri::generate_context!())
        .expect("error while running Yearbook");
}
