//! `yearbook` command-line tool: MCP server for AI agents, local HTTP API,
//! and scripting helpers. All commands work on the same data directory as
//! the desktop app (override with --data-dir or YEARBOOK_DATA_DIR).

mod mcp;
mod serve;

use std::path::PathBuf;

use base64::Engine;
use serde_json::{json, Value};
use yearbook_core::api::Api;
use yearbook_core::store::Store;

const USAGE: &str = "yearbook - photo book layout

USAGE:
  yearbook [--data-dir DIR] <command> [args]

COMMANDS:
  mcp                                Run the MCP server on stdin/stdout (for AI agents)
  serve [--port N] [--static DIR]    Serve the JSON API (and optionally the web UI) on 127.0.0.1
  call <method> [json-params]        Call an API method and print the JSON result
  import <path>... [--album NAME]    Copy photos/folders into the library
  export <project-id> [--target blurb|diy] [--out DIR]
  preview <project-id> <spread-index> <out.png> [--width N]
  info                               Print the data directory
";

fn main() {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let mut data_dir: Option<PathBuf> = None;
    if let Some(i) = args.iter().position(|a| a == "--data-dir") {
        if i + 1 < args.len() {
            data_dir = Some(PathBuf::from(args.remove(i + 1)));
            args.remove(i);
        }
    }
    let root = data_dir.unwrap_or_else(Store::default_root);
    let cmd = args.first().cloned().unwrap_or_default();
    if cmd.is_empty() || cmd == "-h" || cmd == "--help" || cmd == "help" {
        print!("{USAGE}");
        return;
    }
    let store = match Store::open(&root) {
        Ok(s) => s,
        Err(e) => fail(&format!("cannot open data dir {}: {e}", root.display())),
    };
    let api = Api::new(store);
    let rest = &args[1..];
    let flag = |name: &str| -> Option<String> {
        rest.iter().position(|a| a == name).and_then(|i| rest.get(i + 1).cloned())
    };
    let result: Result<(), String> = match cmd.as_str() {
        "mcp" => mcp::run(api).map_err(|e| e.to_string()),
        "serve" => {
            let port = flag("--port").and_then(|p| p.parse().ok()).unwrap_or(4317);
            serve::run(api, port, flag("--static").map(PathBuf::from)).map_err(|e| e.to_string())
        }
        "info" => {
            println!("{}", root.display());
            Ok(())
        }
        "call" => {
            let method = rest.first().cloned().unwrap_or_default();
            let params: Value = rest
                .get(1)
                .map(|s| serde_json::from_str(s).unwrap_or_else(|e| fail(&format!("bad JSON: {e}"))))
                .unwrap_or(json!({}));
            print_result(api.call(&method, params))
        }
        "import" => {
            let mut paths = vec![];
            let mut album = None;
            let mut it = rest.iter();
            while let Some(a) = it.next() {
                if a == "--album" {
                    album = it.next().cloned();
                } else {
                    paths.push(std::fs::canonicalize(a).map(|p| p.display().to_string()).unwrap_or_else(|_| a.clone()));
                }
            }
            let album_id = match album {
                Some(name) => {
                    let lib = api.store.load_library().unwrap_or_default();
                    match lib.albums.iter().find(|a| a.name == name) {
                        Some(a) => Some(a.id.clone()),
                        None => api.call("album.create", json!({"name": name})).ok().and_then(|v| v["id"].as_str().map(String::from)),
                    }
                }
                None => None,
            };
            print_result(api.call("library.import", json!({"paths": paths, "albumId": album_id})).map(|r| {
                json!({"albumId": album_id, "imported": r["imported"].as_array().map(|a| a.len()), "existing": r["existing"], "errors": r["errors"]})
            }))
        }
        "export" => {
            let id = rest.first().cloned().unwrap_or_else(|| fail("project id required"));
            let mut params = json!({"projectId": id});
            if let Some(t) = flag("--target") {
                params["target"] = json!(t);
            }
            if let Some(o) = flag("--out") {
                params["outDir"] = json!(o);
            }
            let progress = |f: f64, msg: &str| eprintln!("[{:>3.0}%] {msg}", f * 100.0);
            print_result(api.call_with_progress("export.pdf", params, &progress))
        }
        "preview" => {
            let (Some(id), Some(idx), Some(out)) = (rest.first(), rest.get(1), rest.get(2)) else {
                fail("usage: preview <project-id> <spread-index> <out.png>");
            };
            let width: u64 = flag("--width").and_then(|w| w.parse().ok()).unwrap_or(1400);
            match api.call("preview.spread", json!({"projectId": id, "index": idx.parse::<u64>().unwrap_or(0), "width": width})) {
                Ok(v) => {
                    let png = base64::engine::general_purpose::STANDARD.decode(v["png"].as_str().unwrap_or("")).unwrap_or_default();
                    std::fs::write(out, png).map_err(|e| e.to_string())
                }
                Err(e) => Err(e.message),
            }
        }
        other => Err(format!("unknown command {other}\n\n{USAGE}")),
    };
    if let Err(e) = result {
        fail(&e);
    }
}

fn print_result(r: yearbook_core::Result<Value>) -> Result<(), String> {
    match r {
        Ok(v) => {
            println!("{}", serde_json::to_string_pretty(&v).unwrap_or_default());
            Ok(())
        }
        Err(e) => Err(format!("{} ({})", e.message, e.code)),
    }
}

fn fail(msg: &str) -> ! {
    eprintln!("yearbook: {msg}");
    std::process::exit(1)
}
