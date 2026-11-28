//! Model Context Protocol server (JSON-RPC 2.0 over stdio, one message per
//! line). Exposes the photo-book API as tools so AI agents can inspect
//! photos, lay out spreads and export PDFs. Changes are written to the same
//! data directory the desktop app uses; the app picks them up live.

use std::io::{BufRead, Write};

use base64::Engine;
use serde_json::{json, Value};
use yearbook_core::api::Api;
use yearbook_core::geom::Rect;
use yearbook_core::layout::{self, Side};
use yearbook_core::model::Project;
use yearbook_core::{Error, Result};

const PROTOCOLS: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS: &str = "Yearbook lays out photo books. Geometry is in PostScript points (72 pt = 1 inch), \
origin at the top-left trim corner of a spread's LEFT page, y grows downward. A spread is two pages wide \
(2 x page width). Spread 0 only prints its right half (page 1) and the last spread only its left half (last page); \
the cover (if any) is a separate spread laid out back | spine | front. Typical workflow: list_projects -> get_project -> \
list_photos / view_photos (look at the pictures) -> add_spread or apply_template with photo_ids -> render_spread to check \
the result visually -> adjust with update_frame. Frames ('template spaces') hold one photo each; crop is controlled by \
zoom (>=1 fills the frame) and offset_x/offset_y (fractions of the frame size). The user may be editing in the app at \
the same time: keep changes focused and describe what you did.";

pub fn run(api: Api) -> std::io::Result<()> {
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout();
    for line in stdin.lock().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let msg: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(e) => {
                let err = json!({"jsonrpc": "2.0", "id": null, "error": {"code": -32700, "message": e.to_string()}});
                writeln!(stdout, "{err}")?;
                stdout.flush()?;
                continue;
            }
        };
        let batch = if let Value::Array(items) = msg { items } else { vec![msg] };
        let mut replies = vec![];
        for m in batch {
            if let Some(r) = handle(&api, &m) {
                replies.push(r);
            }
        }
        for r in replies {
            writeln!(stdout, "{r}")?;
        }
        stdout.flush()?;
    }
    Ok(())
}

fn handle(api: &Api, msg: &Value) -> Option<Value> {
    let id = msg.get("id").cloned();
    let method = msg.get("method").and_then(|m| m.as_str()).unwrap_or("");
    let params = msg.get("params").cloned().unwrap_or(json!({}));
    let id = id?; // notifications get no reply
    let result: std::result::Result<Value, (i64, String)> = match method {
        "initialize" => {
            let asked = params.get("protocolVersion").and_then(|v| v.as_str()).unwrap_or("");
            let version = if PROTOCOLS.contains(&asked) { asked } else { PROTOCOLS[1] };
            Ok(json!({
                "protocolVersion": version,
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": { "name": "yearbook", "title": "Yearbook photo books", "version": env!("CARGO_PKG_VERSION") },
                "instructions": INSTRUCTIONS,
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools() })),
        "tools/call" => {
            let name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            Ok(match call_tool(api, name, &args) {
                Ok(content) => json!({ "content": content, "isError": false }),
                Err(e) => json!({ "content": [{"type": "text", "text": format!("Error ({}): {}", e.code, e.message)}], "isError": true }),
            })
        }
        "resources/list" => Ok(json!({ "resources": [] })),
        "prompts/list" => Ok(json!({ "prompts": [] })),
        _ => Err((-32601, format!("method not found: {method}"))),
    };
    Some(match result {
        Ok(r) => json!({"jsonrpc": "2.0", "id": id, "result": r}),
        Err((code, message)) => json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}}),
    })
}

fn text(v: impl Into<String>) -> Value {
    json!({"type": "text", "text": v.into()})
}

fn json_text(v: &Value) -> Value {
    text(serde_json::to_string_pretty(v).unwrap_or_default())
}

fn str_arg(args: &Value, key: &str) -> Result<String> {
    args.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| Error::invalid(format!("`{key}` is required")))
}

fn opt_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(|v| v.as_str()).map(|s| s.to_string())
}

fn ops(api: &Api, project_id: &str, ops: Value) -> Result<Value> {
    let r = api.call("project.apply", json!({"projectId": project_id, "ops": ops}))?;
    Ok(json!({ "results": r["results"], "pageCount": r["project"]["spreads"].as_array().map(|a| if a.len() < 2 { a.len() } else { 2 * a.len() - 2 }) }))
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

/// The box that frame coordinates are relative to.
fn reference_box(project: &Project, spread_id: &str, relative_to: &str) -> Result<Rect> {
    if project.is_cover(spread_id) {
        let g = layout::cover_geometry(project).ok_or_else(|| Error::invalid("no cover"))?;
        return Ok(match relative_to {
            "left" | "back" => g.back,
            "right" | "front" => g.front,
            "spine" => g.spine,
            _ => g.trim(),
        });
    }
    let f = &project.format;
    Ok(match relative_to {
        "left" => layout::page_trim(f, Side::Left),
        "right" => layout::page_trim(f, Side::Right),
        _ => Rect::new(0.0, 0.0, layout::spread_width(f), f.height),
    })
}

/// Convert x/y/w/h arguments in the given units into spread points.
type MaybeRect = (Option<f64>, Option<f64>, Option<f64>, Option<f64>);

fn to_spread_rect(project: &Project, spread_id: &str, args: &Value) -> Result<MaybeRect> {
    let units = opt_str(args, "units").unwrap_or_else(|| "pt".into());
    let rel = opt_str(args, "relative_to").unwrap_or_else(|| "spread".into());
    let bx = reference_box(project, spread_id, &rel)?;
    let get = |k: &str| args.get(k).and_then(|v| v.as_f64());
    let (sx, sy) = match units.as_str() {
        "pt" => (1.0, 1.0),
        "in" => (72.0, 72.0),
        "mm" => (72.0 / 25.4, 72.0 / 25.4),
        "fraction" => (bx.w, bx.h),
        u => return Err(Error::invalid(format!("unknown units {u} (pt, in, mm, fraction)"))),
    };
    Ok((
        get("x").map(|v| bx.x + v * sx),
        get("y").map(|v| bx.y + v * sy),
        get("w").map(|v| v * sx),
        get("h").map(|v| v * sy),
    ))
}

fn project_summary(api: &Api, project_id: &str) -> Result<Value> {
    let project = api.store.load_project(project_id)?;
    let lib = api.store.load_library()?;
    let used = project.used_photo_ids();
    let n = project.spreads.len();
    let photo_name = |id: &Option<String>| -> Value {
        match id {
            None => Value::Null,
            Some(id) => json!({"id": id, "filename": lib.photo(id).map(|p| p.filename.clone()).unwrap_or_else(|| "(missing)".into())}),
        }
    };
    let frame_json = |i: usize, f: &yearbook_core::model::Frame| {
        json!({
            "n": i + 1,
            "id": f.id,
            "x": round1(f.x), "y": round1(f.y), "w": round1(f.w), "h": round1(f.h),
            "rotation": f.rotation,
            "photo": photo_name(&f.photo_id),
            "zoom": f.crop.zoom, "offsetX": f.crop.x, "offsetY": f.crop.y, "imageRotation": f.crop.rotation,
            "text": f.text,
        })
    };
    let spreads: Vec<Value> = project
        .spreads
        .iter()
        .enumerate()
        .map(|(i, s)| {
            json!({
                "index": i,
                "id": s.id,
                "leftPage": layout::page_number(n, i, Side::Left),
                "rightPage": layout::page_number(n, i, Side::Right),
                "background": s.background,
                "backgroundLeft": s.background_left,
                "backgroundRight": s.background_right,
                "frames": s.frames.iter().enumerate().map(|(j, f)| frame_json(j, f)).collect::<Vec<_>>(),
            })
        })
        .collect();
    let cover = project.cover.as_ref().map(|c| {
        json!({
            "id": c.id,
            "geometry": layout::cover_geometry(&project),
            "frames": c.frames.iter().enumerate().map(|(j, f)| frame_json(j, f)).collect::<Vec<_>>(),
        })
    });
    let f = &project.format;
    Ok(json!({
        "id": project.id,
        "name": project.name,
        "target": f.target,
        "blurb": f.blurb,
        "page": { "widthPt": f.width, "heightPt": f.height, "widthIn": f.width / 72.0, "heightIn": f.height / 72.0, "bleedPt": f.bleed },
        "spreadSizePt": [layout::spread_width(f), f.height],
        "pageCount": project.page_count(),
        "layoutDefaults": project.layout,
        "trayPhotos": project.photo_ids.len(),
        "unusedPhotos": project.photo_ids.iter().filter(|id| !used.contains(*id)).count(),
        "cover": cover,
        "spreads": spreads,
    }))
}

fn call_tool(api: &Api, name: &str, a: &Value) -> Result<Vec<Value>> {
    match name {
        "list_projects" => Ok(vec![json_text(&api.call("project.list", json!({}))?)]),
        "create_project" => {
            let mut req = json!({
                "name": opt_str(a, "name").unwrap_or_else(|| "Untitled book".into()),
                "target": opt_str(a, "target").unwrap_or_else(|| "blurb".into()),
            });
            for (k, rk) in [("product", "product"), ("cover", "cover"), ("paper", "paper"), ("album_id", "albumId")] {
                if let Some(v) = opt_str(a, k) {
                    req[rk] = json!(v);
                }
            }
            if let Some(v) = a.get("width_in").and_then(|v| v.as_f64()) {
                req["width"] = json!(v * 72.0);
            }
            if let Some(v) = a.get("height_in").and_then(|v| v.as_f64()) {
                req["height"] = json!(v * 72.0);
            }
            if let Some(v) = a.get("pages").and_then(|v| v.as_u64()) {
                req["pages"] = json!(v);
            }
            if let Some(v) = a.get("with_cover").and_then(|v| v.as_bool()) {
                req["withCover"] = json!(v);
            }
            let p = api.call("project.create", req)?;
            let id = p["id"].as_str().unwrap_or_default().to_string();
            Ok(vec![json_text(&project_summary(api, &id)?)])
        }
        "get_project" => Ok(vec![json_text(&project_summary(api, &str_arg(a, "project_id")?)?)]),
        "get_print_info" => Ok(vec![json_text(&api.call("project.info", json!({"projectId": str_arg(a, "project_id")?}))?)]),
        "list_albums" => {
            let lib = api.store.load_library()?;
            let albums: Vec<Value> = lib
                .albums
                .iter()
                .map(|al| json!({"id": al.id, "name": al.name, "photoCount": al.photo_ids.len()}))
                .collect();
            Ok(vec![json_text(&json!(albums))])
        }
        "list_photos" => {
            let lib = api.store.load_library()?;
            let project = opt_str(a, "project_id").map(|id| api.store.load_project(&id)).transpose()?;
            let used = project.as_ref().map(|p| p.used_photo_ids()).unwrap_or_default();
            let ids: Vec<String> = if let Some(aid) = opt_str(a, "album_id") {
                lib.album(&aid).ok_or_else(|| Error::not_found("album", &aid))?.photo_ids.clone()
            } else if let Some(p) = &project {
                p.photo_ids.clone()
            } else {
                lib.photos.iter().map(|p| p.id.clone()).collect()
            };
            let only_unused = a.get("only_unused").and_then(|v| v.as_bool()).unwrap_or(false);
            let list: Vec<Value> = ids
                .iter()
                .filter_map(|id| lib.photo(id))
                .filter(|p| !only_unused || !used.contains(&p.id))
                .map(|p| {
                    let orient = if p.width as f64 > p.height as f64 * 1.05 {
                        "landscape"
                    } else if (p.height as f64) > p.width as f64 * 1.05 {
                        "portrait"
                    } else {
                        "square"
                    };
                    json!({
                        "id": p.id, "filename": p.filename, "width": p.width, "height": p.height,
                        "orientation": orient, "aspect": round1(p.aspect() * 100.0) / 100.0,
                        "takenAt": p.taken_at, "fileCreated": p.file_created, "fileModified": p.file_modified,
                        "used": used.contains(&p.id),
                    })
                })
                .collect();
            Ok(vec![json_text(&json!(list))])
        }
        "view_photos" => {
            let lib = api.store.load_library()?;
            let ids: Vec<String> = serde_json::from_value(a.get("photo_ids").cloned().unwrap_or(json!([])))?;
            if ids.is_empty() || ids.len() > 12 {
                return Err(Error::invalid("pass 1 to 12 photo_ids"));
            }
            let large = opt_str(a, "size").as_deref() == Some("large");
            let mut out = vec![];
            for id in ids {
                let photo = lib.photo(&id).ok_or_else(|| Error::not_found("photo", &id))?;
                let path = if large { api.store.preview_path(&id) } else { api.store.thumb_path(&id) };
                let bytes = std::fs::read(&path).map_err(|e| Error::io(&path, e))?;
                out.push(text(format!("{} — {} ({}×{})", id, photo.filename, photo.width, photo.height)));
                out.push(json!({
                    "type": "image",
                    "mimeType": "image/jpeg",
                    "data": base64::engine::general_purpose::STANDARD.encode(bytes),
                }));
            }
            Ok(out)
        }
        "list_templates" => {
            let v = api.call("templates.list", json!({"projectId": opt_str(a, "project_id")}))?;
            let slim: Vec<Value> = v
                .as_array()
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .map(|t| json!({"id": t["id"], "name": t["name"], "scope": t["scope"], "photoCount": t["photoCount"], "bleed": t["bleed"], "slotAspects": t["aspects"]}))
                .collect();
            Ok(vec![json_text(&json!(slim))])
        }
        "import_photos" => {
            let paths: Vec<String> = serde_json::from_value(a.get("paths").cloned().unwrap_or(json!([])))?;
            let mut album_id = opt_str(a, "album_id");
            if album_id.is_none() {
                if let Some(name) = opt_str(a, "new_album_name") {
                    album_id = api.call("album.create", json!({"name": name}))?["id"].as_str().map(|s| s.to_string());
                }
            }
            let r = api.call("library.import", json!({"paths": paths, "albumId": album_id}))?;
            let ids: Vec<Value> = r["imported"].as_array().cloned().unwrap_or_default().iter().map(|p| p["id"].clone()).collect();
            if let Some(pid) = opt_str(a, "project_id") {
                let mut all: Vec<Value> = ids.clone();
                all.extend(r["existing"].as_array().cloned().unwrap_or_default());
                api.call("project.apply", json!({"projectId": pid, "ops": [{"op": "addPhotos", "photoIds": all}]}))?;
            }
            Ok(vec![json_text(&json!({"albumId": album_id, "imported": ids, "existing": r["existing"], "errors": r["errors"]}))])
        }
        "add_photos_to_project" => {
            let pid = str_arg(a, "project_id")?;
            let mut list: Vec<String> = a
                .get("photo_ids")
                .map(|v| serde_json::from_value(v.clone()))
                .transpose()?
                .unwrap_or_default();
            if let Some(aid) = opt_str(a, "album_id") {
                let lib = api.store.load_library()?;
                list.extend(lib.album(&aid).ok_or_else(|| Error::not_found("album", &aid))?.photo_ids.clone());
            }
            Ok(vec![json_text(&ops(api, &pid, json!([{"op": "addPhotos", "photoIds": list}]))?)])
        }
        "add_spread" => {
            let pid = str_arg(a, "project_id")?;
            let mut op = json!({"op": "addSpread"});
            for (k, rk) in [("after_spread_id", "after"), ("spread_template", "spreadTemplate"), ("left_template", "leftTemplate"), ("right_template", "rightTemplate")] {
                if let Some(v) = opt_str(a, k) {
                    op[rk] = json!(v);
                }
            }
            if let Some(v) = a.get("index") {
                op["index"] = v.clone();
            }
            if let Some(v) = a.get("photo_ids") {
                op["photoIds"] = v.clone();
            }
            Ok(vec![json_text(&ops(api, &pid, json!([op]))?)])
        }
        "apply_template" => {
            let pid = str_arg(a, "project_id")?;
            let mut op = json!({"op": "applyTemplate", "spreadId": str_arg(a, "spread_id")?, "side": opt_str(a, "side").unwrap_or_else(|| "spread".into()), "templateId": str_arg(a, "template_id")?});
            if let Some(v) = a.get("photo_ids") {
                op["photoIds"] = v.clone();
            }
            Ok(vec![json_text(&ops(api, &pid, json!([op]))?)])
        }
        "place_photo" => {
            let pid = str_arg(a, "project_id")?;
            Ok(vec![json_text(&ops(api, &pid, json!([{"op": "placePhoto", "frameId": str_arg(a, "frame_id")?, "photoId": str_arg(a, "photo_id")?}]))?)])
        }
        "add_frame" => {
            let pid = str_arg(a, "project_id")?;
            let sid = str_arg(a, "spread_id")?;
            let project = api.store.load_project(&pid)?;
            let (x, y, w, h) = to_spread_rect(&project, &sid, a)?;
            let (Some(x), Some(y), Some(w), Some(h)) = (x, y, w, h) else {
                return Err(Error::invalid("x, y, w and h are required"));
            };
            let mut op = json!({"op": "addFrame", "spreadId": sid, "x": x, "y": y, "w": w, "h": h});
            if let Some(r) = a.get("rotation") {
                op["rotation"] = r.clone();
            }
            if let Some(ph) = opt_str(a, "photo_id") {
                op["photoId"] = json!(ph);
            }
            Ok(vec![json_text(&ops(api, &pid, json!([op]))?)])
        }
        "update_frame" => {
            let pid = str_arg(a, "project_id")?;
            let fid = str_arg(a, "frame_id")?;
            let project = api.store.load_project(&pid)?;
            let (sid, frame) = project.frame(&fid).map(|(s, f)| (s.id.clone(), f.clone())).ok_or_else(|| Error::not_found("frame", &fid))?;
            let (x, y, w, h) = to_spread_rect(&project, &sid, a)?;
            let mut op = json!({"op": "updateFrame", "frameId": fid});
            for (k, v) in [("x", x), ("y", y), ("w", w), ("h", h)] {
                if let Some(v) = v {
                    op[k] = json!(v);
                }
            }
            if let Some(r) = a.get("rotation") {
                op["rotation"] = r.clone();
            }
            let crop_keys = ["zoom", "offset_x", "offset_y", "image_rotation"];
            if crop_keys.iter().any(|k| a.get(*k).is_some()) {
                let g = |k: &str, d: f64| a.get(k).and_then(|v| v.as_f64()).unwrap_or(d);
                op["crop"] = json!({
                    "zoom": g("zoom", frame.crop.zoom),
                    "x": g("offset_x", frame.crop.x),
                    "y": g("offset_y", frame.crop.y),
                    "rotation": g("image_rotation", frame.crop.rotation),
                });
            }
            Ok(vec![json_text(&ops(api, &pid, json!([op]))?)])
        }
        "clear_frame" | "remove_frame" => {
            let pid = str_arg(a, "project_id")?;
            let op = if name == "clear_frame" { "clearFrame" } else { "deleteFrame" };
            Ok(vec![json_text(&ops(api, &pid, json!([{"op": op, "frameId": str_arg(a, "frame_id")?}]))?)])
        }
        "swap_photos" => {
            let pid = str_arg(a, "project_id")?;
            Ok(vec![json_text(&ops(api, &pid, json!([{"op": "swapPhotos", "a": str_arg(a, "frame_a")?, "b": str_arg(a, "frame_b")?}]))?)])
        }
        "delete_spread" | "duplicate_spread" => {
            let pid = str_arg(a, "project_id")?;
            let op = if name == "delete_spread" { "deleteSpread" } else { "duplicateSpread" };
            Ok(vec![json_text(&ops(api, &pid, json!([{"op": op, "spreadId": str_arg(a, "spread_id")?}]))?)])
        }
        "move_spread" => {
            let pid = str_arg(a, "project_id")?;
            let index = a.get("index").and_then(|v| v.as_u64()).ok_or_else(|| Error::invalid("`index` is required"))?;
            Ok(vec![json_text(&ops(api, &pid, json!([{"op": "moveSpread", "spreadId": str_arg(a, "spread_id")?, "index": index}]))?)])
        }
        "set_background" => {
            let pid = str_arg(a, "project_id")?;
            let mut op = json!({"op": "setBackground", "spreadId": str_arg(a, "spread_id")?, "color": opt_str(a, "color")});
            if let Some(side) = opt_str(a, "side") {
                op["side"] = json!(side);
            }
            Ok(vec![json_text(&ops(api, &pid, json!([op]))?)])
        }
        "list_fonts" => {
            let v = api.call("fonts.list", json!({}))?;
            Ok(vec![json_text(&v["families"])])
        }
        "add_text" => {
            let pid = str_arg(a, "project_id")?;
            let sid = str_arg(a, "spread_id")?;
            let project = api.store.load_project(&pid)?;
            let (x, y, w, h) = to_spread_rect(&project, &sid, a)?;
            let (Some(x), Some(y), Some(w), Some(h)) = (x, y, w, h) else {
                return Err(Error::invalid("x, y, w and h are required"));
            };
            let mut op = json!({"op": "addText", "spreadId": sid, "x": x, "y": y, "w": w, "h": h, "text": str_arg(a, "text")?});
            copy_text_style(a, &mut op);
            if let Some(r) = a.get("rotation") {
                op["rotation"] = r.clone();
            }
            Ok(vec![json_text(&ops(api, &pid, json!([op]))?)])
        }
        "update_text" => {
            let pid = str_arg(a, "project_id")?;
            let mut op = json!({"op": "updateText", "frameId": str_arg(a, "frame_id")?});
            if let Some(t) = opt_str(a, "text") {
                op["text"] = json!(t);
            }
            copy_text_style(a, &mut op);
            Ok(vec![json_text(&ops(api, &pid, json!([op]))?)])
        }
        "move_page" => {
            let pid = str_arg(a, "project_id")?;
            let from = a.get("from").and_then(|v| v.as_u64()).ok_or_else(|| Error::invalid("`from` is required"))?;
            let to = a.get("to").and_then(|v| v.as_u64()).ok_or_else(|| Error::invalid("`to` is required"))?;
            Ok(vec![json_text(&ops(api, &pid, json!([{"op": "movePage", "from": from, "to": to}]))?)])
        }
        "autofill" => {
            let pid = str_arg(a, "project_id")?;
            let mut op = json!({"op": "autoFill"});
            if let Some(v) = a.get("spread_ids") {
                op["spreadIds"] = v.clone();
            }
            if let Some(v) = a.get("photo_ids") {
                op["photoIds"] = v.clone();
            }
            Ok(vec![json_text(&ops(api, &pid, json!([op]))?)])
        }
        "apply_ops" => {
            let pid = str_arg(a, "project_id")?;
            Ok(vec![json_text(&ops(api, &pid, a.get("ops").cloned().unwrap_or(json!([])))?)])
        }
        "undo" => {
            let pid = str_arg(a, "project_id")?;
            let r = api.call("project.undo", json!({"projectId": pid}))?;
            Ok(vec![text(format!("Undone. canUndo={} canRedo={}", r["canUndo"], r["canRedo"]))])
        }
        "render_spread" => {
            let pid = str_arg(a, "project_id")?;
            let mut req = json!({"projectId": pid, "width": a.get("width").and_then(|v| v.as_u64()).unwrap_or(1200)});
            if let Some(s) = opt_str(a, "spread_id") {
                req["spreadId"] = json!(s);
            } else {
                req["index"] = json!(a.get("index").and_then(|v| v.as_u64()).unwrap_or(0));
            }
            let r = api.call("preview.spread", req)?;
            let sid = r["spreadId"].as_str().unwrap_or_default().to_string();
            let project = api.store.load_project(&pid)?;
            let legend: Vec<String> = project
                .spread(&sid)
                .map(|s| s.frames.iter().enumerate().map(|(i, f)| format!("{}: {}{}", i + 1, f.id, if f.photo_id.is_none() { " (empty)" } else { "" })).collect())
                .unwrap_or_default();
            Ok(vec![
                text(format!("Spread {sid}. Numbers on the image are frames: {}. Red line = trim, dashed = gutter/spine.", legend.join(", "))),
                json!({"type": "image", "mimeType": "image/png", "data": r["png"]}),
            ])
        }
        "export_pdf" => {
            let pid = str_arg(a, "project_id")?;
            let mut req = json!({"projectId": pid});
            if let Some(t) = opt_str(a, "target") {
                req["target"] = json!(t);
            }
            if let Some(o) = opt_str(a, "out_dir") {
                req["outDir"] = json!(o);
            }
            Ok(vec![json_text(&api.call("export.pdf", req)?)])
        }
        other => Err(Error::invalid(format!("unknown tool {other}"))),
    }
}

fn copy_text_style(a: &Value, op: &mut Value) {
    for (k, rk) in [("font", "font"), ("bold", "bold"), ("italic", "italic"), ("size", "size"), ("color", "color"), ("align", "align"), ("line_height", "lineHeight")] {
        if let Some(v) = a.get(k) {
            op[rk] = v.clone();
        }
    }
}

fn schema(props: Value, required: &[&str]) -> Value {
    json!({"type": "object", "properties": props, "required": required})
}

fn text_props(geom: &Value, pid: &Value, sid: &Value, adding: bool) -> Value {
    let mut p = geom.clone();
    p["project_id"] = pid.clone();
    if adding {
        p["spread_id"] = sid.clone();
    } else {
        p["frame_id"] = json!({"type": "string", "description": "Text frame id"});
    }
    p["text"] = json!({"type": "string"});
    p["font"] = json!({"type": "string", "description": "Font family id from list_fonts"});
    p["bold"] = json!({"type": "boolean"});
    p["italic"] = json!({"type": "boolean"});
    p["size"] = json!({"type": "number", "description": "Font size in points"});
    p["color"] = json!({"type": "string", "description": "#rrggbb"});
    p["align"] = json!({"type": "string", "enum": ["left", "center", "right"]});
    p["line_height"] = json!({"type": "number", "description": "Multiple of the font size"});
    p
}

fn tools() -> Vec<Value> {
    let pid = json!({"type": "string", "description": "Project id (pr_...)"});
    let sid = json!({"type": "string", "description": "Spread id (s_...)"});
    let fid = json!({"type": "string", "description": "Frame id (f_...)"});
    let ids = json!({"type": "array", "items": {"type": "string"}});
    let geom = json!({
        "x": {"type": "number"}, "y": {"type": "number"}, "w": {"type": "number"}, "h": {"type": "number"},
        "units": {"type": "string", "enum": ["pt", "in", "mm", "fraction"], "description": "Default pt. 'fraction' is relative to relative_to's box."},
        "relative_to": {"type": "string", "enum": ["spread", "left", "right", "back", "front", "spine"], "description": "Box the coordinates are measured from (default spread). left/right = page trim boxes; back/front/spine = cover panels."},
        "rotation": {"type": "number", "description": "Frame rotation in degrees clockwise"},
    });
    let mut add_frame_props = geom.clone();
    add_frame_props["project_id"] = pid.clone();
    add_frame_props["spread_id"] = sid.clone();
    add_frame_props["photo_id"] = json!({"type": "string"});
    let mut update_props = geom.clone();
    update_props["project_id"] = pid.clone();
    update_props["frame_id"] = fid.clone();
    update_props["zoom"] = json!({"type": "number", "description": "Image zoom inside the frame; 1 = just fills the frame"});
    update_props["offset_x"] = json!({"type": "number", "description": "Image centre offset as a fraction of frame width (-0.5..0.5 typical)"});
    update_props["offset_y"] = json!({"type": "number", "description": "Image centre offset as a fraction of frame height"});
    update_props["image_rotation"] = json!({"type": "number", "description": "Image rotation inside the frame, degrees clockwise"});
    let side = json!({"type": "string", "enum": ["left", "right", "spread", "back", "front"]});

    vec![
        json!({"name": "list_projects", "description": "List photo-book projects.", "inputSchema": schema(json!({}), &[])}),
        json!({"name": "create_project", "description": "Create a project. target 'blurb' needs product (see get_print_info / Blurb ids: mini_square, small_square, standard_portrait_true8x10, standard_landscape, large_format_landscape, large_square, ingram5x8, ingram6x9, ingram8x10, premium_magazine), cover (softcover, dustJacket, imageWrap) and paper (standard, premium-matte, pro-uncoated-paper, pro-medium-gloss-paper; trade: standard_trade_matte_paper ...). target 'diy' takes width_in/height_in.",
            "inputSchema": schema(json!({"name": {"type": "string"}, "target": {"type": "string", "enum": ["blurb", "diy"]}, "product": {"type": "string"}, "cover": {"type": "string"}, "paper": {"type": "string"}, "width_in": {"type": "number"}, "height_in": {"type": "number"}, "pages": {"type": "integer"}, "album_id": {"type": "string"}, "with_cover": {"type": "boolean"}}), &["name", "target"])}),
        json!({"name": "get_project", "description": "Full layout of a project: page size, spreads (with page numbers), frames with ids, geometry (pt) and placed photos.", "inputSchema": schema(json!({"project_id": pid}), &["project_id"])}),
        json!({"name": "get_print_info", "description": "Print specs and validation: page map, cover/spine geometry, Blurb PDF sizes, DIY signature plan, issues.", "inputSchema": schema(json!({"project_id": pid}), &["project_id"])}),
        json!({"name": "list_albums", "description": "List photo albums in the library.", "inputSchema": schema(json!({}), &[])}),
        json!({"name": "list_photos", "description": "List photos (project tray by default, or an album, or the whole library) with size, orientation, dates and whether they are already placed.", "inputSchema": schema(json!({"project_id": pid, "album_id": {"type": "string"}, "only_unused": {"type": "boolean"}}), &[])}),
        json!({"name": "view_photos", "description": "Look at up to 12 photos (returns thumbnails, or 1600px previews with size='large').", "inputSchema": schema(json!({"photo_ids": ids, "size": {"type": "string", "enum": ["thumb", "large"]}}), &["photo_ids"])}),
        json!({"name": "list_templates", "description": "Layout templates (page or spread scope) with photo counts and slot aspect ratios (w/h).", "inputSchema": schema(json!({"project_id": pid}), &[])}),
        json!({"name": "import_photos", "description": "Copy image files or folders from disk into the library (optionally into an album and a project's tray).", "inputSchema": schema(json!({"paths": ids, "album_id": {"type": "string"}, "new_album_name": {"type": "string"}, "project_id": pid}), &["paths"])}),
        json!({"name": "add_photos_to_project", "description": "Add library photos (or a whole album) to a project's photo tray.", "inputSchema": schema(json!({"project_id": pid, "photo_ids": ids, "album_id": {"type": "string"}}), &["project_id"])}),
        json!({"name": "add_spread", "description": "Insert a two-page spread (default: at the end, before the last single page). Optionally lay it out with spread_template, or left_template/right_template, and fill its frames in order with photo_ids.", "inputSchema": schema(json!({"project_id": pid, "after_spread_id": sid, "index": {"type": "integer"}, "spread_template": {"type": "string"}, "left_template": {"type": "string"}, "right_template": {"type": "string"}, "photo_ids": ids}), &["project_id"])}),
        json!({"name": "apply_template", "description": "Replace the frames on one page (side left/right), the whole spread (spread templates) or a cover panel (back/front) with a template. Existing photos carry over unless photo_ids is given.", "inputSchema": schema(json!({"project_id": pid, "spread_id": sid, "side": side, "template_id": {"type": "string"}, "photo_ids": ids}), &["project_id", "spread_id", "template_id"])}),
        json!({"name": "place_photo", "description": "Put a photo into a frame (replaces what was there; crop resets).", "inputSchema": schema(json!({"project_id": pid, "frame_id": fid, "photo_id": {"type": "string"}}), &["project_id", "frame_id", "photo_id"])}),
        json!({"name": "add_frame", "description": "Add a photo frame at a position (see units/relative_to).", "inputSchema": schema(add_frame_props, &["project_id", "spread_id", "x", "y", "w", "h"])}),
        json!({"name": "update_frame", "description": "Move/resize/rotate a frame and/or adjust the crop of its photo. Only the given fields change.", "inputSchema": schema(update_props, &["project_id", "frame_id"])}),
        json!({"name": "clear_frame", "description": "Remove the photo from a frame but keep the empty frame.", "inputSchema": schema(json!({"project_id": pid, "frame_id": fid}), &["project_id", "frame_id"])}),
        json!({"name": "remove_frame", "description": "Delete a frame (its photo returns to the unused pool).", "inputSchema": schema(json!({"project_id": pid, "frame_id": fid}), &["project_id", "frame_id"])}),
        json!({"name": "swap_photos", "description": "Swap the photos of two frames.", "inputSchema": schema(json!({"project_id": pid, "frame_a": fid, "frame_b": fid}), &["project_id", "frame_a", "frame_b"])}),
        json!({"name": "duplicate_spread", "description": "Duplicate a spread right after itself.", "inputSchema": schema(json!({"project_id": pid, "spread_id": sid}), &["project_id", "spread_id"])}),
        json!({"name": "delete_spread", "description": "Delete a two-page spread (not the first or last).", "inputSchema": schema(json!({"project_id": pid, "spread_id": sid}), &["project_id", "spread_id"])}),
        json!({"name": "move_spread", "description": "Move a spread to another index (1..count-2).", "inputSchema": schema(json!({"project_id": pid, "spread_id": sid, "index": {"type": "integer"}}), &["project_id", "spread_id", "index"])}),
        json!({"name": "set_background", "description": "Set the background colour (#rrggbb) of a whole spread, or of one page with side left/right; omit color to clear.", "inputSchema": schema(json!({"project_id": pid, "spread_id": sid, "color": {"type": "string"}, "side": {"type": "string", "enum": ["left", "right"]}}), &["project_id", "spread_id"])}),
        json!({"name": "list_fonts", "description": "Font families available for text (ids for the `font` field).", "inputSchema": schema(json!({}), &[])}),
        json!({"name": "add_text", "description": "Add a text box. Text wraps at the box width (it is not clipped to the height); \n starts a new line. Style defaults: font lato, 24 pt, #222222, centred, line_height 1.25.", "inputSchema": schema(text_props(&geom, &pid, &sid, true), &["project_id", "spread_id", "x", "y", "w", "h", "text"])}),
        json!({"name": "update_text", "description": "Change a text box's text or style. Move/resize/rotate it with update_frame.", "inputSchema": schema(text_props(&json!({}), &pid, &json!(null), false), &["project_id", "frame_id"])}),
        json!({"name": "move_page", "description": "Move a single interior page: page `from` becomes page `to` (1-based); the pages in between shift by one and switch sides. Use move_spread to move both pages of a spread together.", "inputSchema": schema(json!({"project_id": pid, "from": {"type": "integer"}, "to": {"type": "integer"}}), &["project_id", "from", "to"])}),
        json!({"name": "autofill", "description": "Fill empty frames with unused tray photos, matching orientation.", "inputSchema": schema(json!({"project_id": pid, "spread_ids": ids, "photo_ids": ids}), &["project_id"])}),
        json!({"name": "render_spread", "description": "Render a spread (by spread_id or index) as a PNG so you can check the layout visually. Frames are numbered.", "inputSchema": schema(json!({"project_id": pid, "spread_id": sid, "index": {"type": "integer"}, "width": {"type": "integer"}}), &["project_id"])}),
        json!({"name": "apply_ops", "description": "Apply a batch of raw editing operations atomically (see AGENTS.md for the op list).", "inputSchema": schema(json!({"project_id": pid, "ops": {"type": "array", "items": {"type": "object"}}}), &["project_id", "ops"])}),
        json!({"name": "undo", "description": "Undo the last change made through this server.", "inputSchema": schema(json!({"project_id": pid}), &["project_id"])}),
        json!({"name": "export_pdf", "description": "Export print-ready PDFs (target blurb or diy). Returns file paths and warnings.", "inputSchema": schema(json!({"project_id": pid, "target": {"type": "string", "enum": ["blurb", "diy"]}, "out_dir": {"type": "string"}}), &["project_id"])}),
    ]
}
