//! Local HTTP server exposing the JSON API, photo files and (optionally) the
//! built web UI. Lets the UI run in a normal browser for development and
//! automated testing. Binds to 127.0.0.1 only and rejects cross-site
//! requests from non-localhost origins.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::{json, Value};
use tiny_http::{Header, Method, Request, Response, Server};
use yearbook_core::api::Api;
use yearbook_core::store::ImportHint;

pub fn run(api: Api, port: u16, static_dir: Option<PathBuf>) -> std::io::Result<()> {
    let server = Arc::new(Server::http(("127.0.0.1", port)).map_err(|e| std::io::Error::other(e.to_string()))?);
    eprintln!("yearbook: serving {} on http://127.0.0.1:{port}", api.store.root().display());
    let api = Arc::new(api);
    let static_dir = Arc::new(static_dir);
    let pool: Vec<_> = (0..4)
        .map(|_| {
            let api = api.clone();
            let server = server.clone();
            let static_dir = static_dir.clone();
            std::thread::spawn(move || {
                while let Ok(req) = server.recv() {
                    handle(&api, req, static_dir.as_ref().as_deref());
                }
            })
        })
        .collect();
    for t in pool {
        let _ = t.join();
    }
    Ok(())
}

fn header(k: &str, v: &str) -> Header {
    Header::from_bytes(k.as_bytes(), v.as_bytes()).unwrap()
}

fn origin_ok(req: &Request) -> Option<String> {
    let origin = req.headers().iter().find(|h| h.field.equiv("Origin")).map(|h| h.value.as_str().to_string());
    match origin {
        None => Some(String::new()),
        Some(o) => {
            let host = o.trim_start_matches("http://").trim_start_matches("https://");
            let host = host.split(':').next().unwrap_or("");
            if host == "localhost" || host == "127.0.0.1" || o == "tauri://localhost" {
                Some(o)
            } else {
                None
            }
        }
    }
}

fn respond(req: Request, status: u16, body: Vec<u8>, ctype: &str, origin: &str) {
    let mut r = Response::from_data(body).with_status_code(status).with_header(header("Content-Type", ctype));
    if !origin.is_empty() {
        r = r
            .with_header(header("Access-Control-Allow-Origin", origin))
            .with_header(header("Access-Control-Allow-Headers", "content-type"))
            .with_header(header("Access-Control-Allow-Methods", "GET, POST, OPTIONS"));
    }
    let _ = req.respond(r);
}

fn json_reply(req: Request, v: Value, origin: &str) {
    respond(req, 200, serde_json::to_vec(&v).unwrap_or_default(), "application/json", origin);
}

fn content_type(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref() {
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("tif" | "tiff") => "image/tiff",
        Some("pdf") => "application/pdf",
        Some("html") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "text/javascript",
        Some("css") => "text/css",
        Some("svg") => "image/svg+xml",
        Some("json") => "application/json",
        Some("woff2") => "font/woff2",
        Some("ttf") => "font/ttf",
        _ => "application/octet-stream",
    }
}

fn safe_join(root: &Path, rel: &str) -> Option<PathBuf> {
    let rel = percent_decode(rel);
    if rel.split('/').any(|seg| seg == ".." || seg.starts_with('.')) {
        return None;
    }
    Some(root.join(rel.trim_start_matches('/')))
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(if b[i] == b'+' { b' ' } else { b[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn query(url: &str) -> Vec<(String, String)> {
    url.split_once('?')
        .map(|(_, q)| {
            q.split('&')
                .filter_map(|kv| kv.split_once('='))
                .map(|(k, v)| (percent_decode(k), percent_decode(v)))
                .collect()
        })
        .unwrap_or_default()
}

fn serve_file(req: Request, path: &Path, origin: &str) {
    match std::fs::read(path) {
        Ok(bytes) => respond(req, 200, bytes, content_type(path), origin),
        Err(_) => respond(req, 404, b"not found".to_vec(), "text/plain", origin),
    }
}

fn handle(api: &Api, mut req: Request, static_dir: Option<&Path>) {
    let Some(origin) = origin_ok(&req) else {
        respond(req, 403, b"forbidden origin".to_vec(), "text/plain", "");
        return;
    };
    let url = req.url().to_string();
    let path = url.split('?').next().unwrap_or("/").to_string();
    match (req.method().clone(), path.as_str()) {
        (Method::Options, _) => respond(req, 204, vec![], "text/plain", &origin),
        (Method::Post, "/api") => {
            let mut body = String::new();
            if req.as_reader().read_to_string(&mut body).is_err() {
                respond(req, 400, b"bad body".to_vec(), "text/plain", &origin);
                return;
            }
            let v: Value = serde_json::from_str(&body).unwrap_or(json!({}));
            let method = v.get("method").and_then(|m| m.as_str()).unwrap_or("").to_string();
            let params = v.get("params").cloned().unwrap_or(json!({}));
            let out = match api.call(&method, params) {
                Ok(r) => json!({"ok": true, "result": r}),
                Err(e) => json!({"ok": false, "error": {"code": e.code, "message": e.message}}),
            };
            json_reply(req, out, &origin);
        }
        (Method::Post, "/upload") => {
            let q = query(&url);
            let get = |k: &str| q.iter().find(|(kk, _)| kk == k).map(|(_, v)| v.clone());
            let name = get("name").unwrap_or_else(|| "upload.jpg".into());
            let ext = Path::new(&name).extension().and_then(|e| e.to_str()).unwrap_or("jpg").to_string();
            let mut bytes = vec![];
            if req.as_reader().read_to_end(&mut bytes).is_err() {
                respond(req, 400, b"bad body".to_vec(), "text/plain", &origin);
                return;
            }
            let tmp_dir = api.store.root().join("tmp");
            let _ = std::fs::create_dir_all(&tmp_dir);
            let tmp = tmp_dir.join(format!("{}.{ext}", yearbook_core::ids::new_id("up")));
            if std::fs::write(&tmp, &bytes).is_err() {
                respond(req, 500, b"write failed".to_vec(), "text/plain", &origin);
                return;
            }
            let hint = ImportHint {
                filename: Some(name),
                file_created: get("created").and_then(|v| v.parse().ok()),
                file_modified: get("modified").and_then(|v| v.parse().ok()),
            };
            let album = get("albumId");
            let result = api.store.import(&[(tmp.clone(), hint)], album.as_deref());
            let _ = std::fs::remove_file(&tmp);
            let out = match result {
                Ok(mut r) => {
                    for p in r.imported.iter_mut() {
                        p.source_path = None;
                    }
                    json!({"ok": true, "result": r})
                }
                Err(e) => json!({"ok": false, "error": {"code": e.code, "message": e.message}}),
            };
            json_reply(req, out, &origin);
        }
        (Method::Get, p) if p.starts_with("/files/") => {
            let rel = &p["/files/".len()..];
            let allowed = ["thumbs/", "previews/", "photos/", "exports/"];
            if !allowed.iter().any(|a| rel.starts_with(a)) {
                respond(req, 404, b"not found".to_vec(), "text/plain", &origin);
                return;
            }
            match safe_join(api.store.root(), rel) {
                Some(f) => serve_file(req, &f, &origin),
                None => respond(req, 400, b"bad path".to_vec(), "text/plain", &origin),
            }
        }
        (Method::Get, p) => {
            let Some(dir) = static_dir else {
                respond(req, 404, b"no static dir (run with --static dist)".to_vec(), "text/plain", &origin);
                return;
            };
            let file = safe_join(dir, if p == "/" { "index.html" } else { p });
            match file {
                Some(f) if f.is_file() => serve_file(req, &f, &origin),
                _ => serve_file(req, &dir.join("index.html"), &origin),
            }
        }
        _ => respond(req, 405, b"method not allowed".to_vec(), "text/plain", &origin),
    }
}
