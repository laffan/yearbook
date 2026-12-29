//! JSON API shared by every front end: the Tauri app (`invoke("api")`),
//! the HTTP dev server and the MCP server. Methods take and return JSON.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::error::{Error, Result};
use crate::ids::new_id;
use crate::layout;
use crate::model::*;
use crate::ops::{self, NewProject, Op};
use crate::pdf::{self, Progress};
use crate::preview::{self, PreviewOptions};
use crate::store::{ImportHint, Store};
use crate::{blurb, templates};

const UNDO_LIMIT: usize = 200;

#[derive(Default)]
struct Session {
    undo: Vec<Project>,
    redo: Vec<Project>,
}

pub struct Api {
    pub store: Store,
    sessions: Mutex<HashMap<String, Session>>,
}

fn p<T: for<'de> Deserialize<'de>>(params: &Value) -> Result<T> {
    Ok(serde_json::from_value(params.clone())?)
}

fn s(params: &Value, key: &str) -> Result<String> {
    params
        .get(key)
        .and_then(|v| v.as_str())
        .map(|v| v.to_string())
        .ok_or_else(|| Error::invalid(format!("missing string parameter `{key}`")))
}

fn ids(params: &Value, key: &str) -> Result<Vec<String>> {
    let v = params.get(key).ok_or_else(|| Error::invalid(format!("missing parameter `{key}`")))?;
    Ok(serde_json::from_value(v.clone())?)
}

fn noop(_: f64, _: &str) {}

/// Import paths may be plain paths or `file://` URLs (percent-encoded),
/// which is what the iOS photo and file pickers return.
fn import_path(path: &str) -> PathBuf {
    if path.starts_with("file://") {
        if let Some(p) = url::Url::parse(path).ok().and_then(|u| u.to_file_path().ok()) {
            return p;
        }
    }
    PathBuf::from(path)
}

impl Api {
    pub fn new(store: Store) -> Api {
        Api { store, sessions: Mutex::new(HashMap::new()) }
    }

    pub fn call(&self, method: &str, params: Value) -> Result<Value> {
        self.call_with_progress(method, params, &noop)
    }

    pub fn call_with_progress(&self, method: &str, params: Value, progress: Progress) -> Result<Value> {
        let st = &self.store;
        match method {
            "app.info" => Ok(json!({
                "dataDir": st.root().display().to_string(),
                "exportsDir": st.exports_dir().display().to_string(),
                "version": env!("CARGO_PKG_VERSION"),
                "identifier": crate::APP_IDENTIFIER,
            })),

            "settings.get" => Ok(serde_json::to_value(st.load_settings()?)?),
            "settings.set" => {
                let mut cur = serde_json::to_value(st.load_settings()?)?;
                merge(&mut cur, &params);
                let mut settings: Settings = serde_json::from_value(cur)?;
                settings.layout.margin = settings.layout.margin.clamp(0.0, 288.0);
                settings.layout.gap = settings.layout.gap.clamp(0.0, 144.0);
                st.save_settings(&settings)?;
                Ok(serde_json::to_value(settings)?)
            }
            "fonts.list" => Ok(json!({
                "families": crate::text::FAMILIES,
                "files": crate::text::FONT_FILES.iter().map(|f| json!({
                    "family": f.family, "bold": f.bold, "italic": f.italic, "name": f.ps_name,
                })).collect::<Vec<_>>(),
            })),
            "text.layout" => {
                // Line breaks for a text frame as the PDF will set them.
                let t: TextContent = serde_json::from_value(params.get("text").cloned().unwrap_or(json!({})))?;
                let w = params.get("width").and_then(|v| v.as_f64()).unwrap_or(200.0);
                Ok(serde_json::to_value(crate::text::layout(&t, w))?)
            }

            // -- library ---------------------------------------------------
            "library.get" => Ok(serde_json::to_value(st.load_library()?)?),
            "library.import" => {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct Req {
                    paths: Vec<String>,
                    #[serde(default)]
                    album_id: Option<String>,
                    #[serde(default)]
                    hints: Option<Vec<ImportHint>>,
                    /// Expand directories (non-recursive) into image files.
                    #[serde(default)]
                    expand_dirs: Option<bool>,
                }
                let req: Req = p(&params)?;
                let mut files: Vec<(PathBuf, ImportHint)> = vec![];
                for (i, path) in req.paths.iter().enumerate() {
                    let hint = req.hints.as_ref().and_then(|h| h.get(i).cloned()).unwrap_or_default();
                    let pb = import_path(path);
                    if pb.is_dir() && req.expand_dirs.unwrap_or(true) {
                        let mut entries: Vec<PathBuf> = std::fs::read_dir(&pb)
                            .map_err(|e| Error::io(&pb, e))?
                            .filter_map(|e| e.ok().map(|e| e.path()))
                            .filter(|p| p.is_file() && crate::imaging::is_supported(p))
                            .collect();
                        entries.sort();
                        files.extend(entries.into_iter().map(|p| (p, ImportHint::default())));
                    } else {
                        files.push((pb, hint));
                    }
                }
                let report = st.import(&files, req.album_id.as_deref())?;
                Ok(serde_json::to_value(report)?)
            }
            "library.deletePhotos" => {
                st.delete_photos(&ids(&params, "photoIds")?)?;
                Ok(json!({}))
            }
            "album.create" => {
                let name = s(&params, "name").unwrap_or_else(|_| "New album".into());
                let photo_ids: Vec<String> = params
                    .get("photoIds")
                    .map(|v| serde_json::from_value(v.clone()))
                    .transpose()?
                    .unwrap_or_default();
                let album = st.update_library(|lib| {
                    let a = Album {
                        id: new_id("al"),
                        name: if name.trim().is_empty() { "New album".into() } else { name.trim().into() },
                        photo_ids: photo_ids.into_iter().filter(|id| lib.photo(id).is_some()).collect(),
                        created_at: now_ms(),
                    };
                    lib.albums.push(a.clone());
                    Ok(a)
                })?;
                Ok(serde_json::to_value(album)?)
            }
            "album.rename" => {
                let (id, name) = (s(&params, "albumId")?, s(&params, "name")?);
                st.update_library(|lib| {
                    lib.album_mut(&id).ok_or_else(|| Error::not_found("album", &id))?.name = name;
                    Ok(())
                })?;
                Ok(json!({}))
            }
            "album.delete" => {
                let id = s(&params, "albumId")?;
                st.update_library(|lib| {
                    lib.albums.retain(|a| a.id != id);
                    Ok(())
                })?;
                Ok(json!({}))
            }
            "album.addPhotos" | "album.removePhotos" => {
                let id = s(&params, "albumId")?;
                let list = ids(&params, "photoIds")?;
                let add = method == "album.addPhotos";
                st.update_library(|lib| {
                    let valid: Vec<String> = list.iter().filter(|i| lib.photo(i).is_some()).cloned().collect();
                    let a = lib.album_mut(&id).ok_or_else(|| Error::not_found("album", &id))?;
                    if add {
                        for pid in valid {
                            if !a.photo_ids.contains(&pid) {
                                a.photo_ids.push(pid);
                            }
                        }
                    } else {
                        a.photo_ids.retain(|x| !list.contains(x));
                    }
                    Ok(())
                })?;
                Ok(json!({}))
            }

            // -- projects --------------------------------------------------
            "project.list" => Ok(serde_json::to_value(st.list_projects()?)?),
            "project.create" => {
                let req: NewProject = p(&params)?;
                let lib = st.load_library()?;
                let mut project = ops::new_project(&req, &lib)?;
                project.layout = st.load_settings()?.layout;
                st.save_project(&mut project)?;
                Ok(serde_json::to_value(project)?)
            }
            "project.get" => Ok(serde_json::to_value(st.load_project(&s(&params, "projectId")?)?)?),
            "project.revision" => {
                Ok(json!({ "revision": st.project_revision(&s(&params, "projectId")?)? }))
            }
            "project.delete" => {
                let id = s(&params, "projectId")?;
                st.delete_project(&id)?;
                self.sessions.lock().unwrap().remove(&id);
                Ok(json!({}))
            }
            "project.duplicate" => {
                let src = st.load_project(&s(&params, "projectId")?)?;
                let mut copy = src.clone();
                copy.id = new_id("pr");
                copy.name = params
                    .get("name")
                    .and_then(|v| v.as_str())
                    .map(|v| v.to_string())
                    .unwrap_or_else(|| format!("{} copy", src.name));
                copy.revision = 0;
                copy.created_at = now_ms();
                st.save_project(&mut copy)?;
                Ok(serde_json::to_value(copy)?)
            }
            "project.apply" => {
                let id = s(&params, "projectId")?;
                let ops_list: Vec<Op> = serde_json::from_value(
                    params.get("ops").cloned().ok_or_else(|| Error::invalid("missing `ops`"))?,
                )?;
                let (project, results) = self.apply(&id, &ops_list)?;
                let (can_undo, can_redo) = self.history_state(&id);
                Ok(json!({ "project": project, "results": results, "canUndo": can_undo, "canRedo": can_redo }))
            }
            "project.undo" | "project.redo" => {
                let id = s(&params, "projectId")?;
                let project = self.step_history(&id, method == "project.undo")?;
                let (can_undo, can_redo) = self.history_state(&id);
                Ok(json!({ "project": project, "canUndo": can_undo, "canRedo": can_redo }))
            }
            "project.info" => {
                let project = st.load_project(&s(&params, "projectId")?)?;
                Ok(project_info(&project))
            }

            // -- catalogues ------------------------------------------------
            "templates.list" => {
                let (format, prefs) = match params.get("projectId").and_then(|v| v.as_str()) {
                    Some(id) => {
                        let pr = st.load_project(id)?;
                        (pr.format, pr.layout)
                    }
                    None => (
                        Format { target: Target::Diy, width: 576.0, height: 576.0, bleed: 9.0, blurb: None },
                        LayoutPrefs::default(),
                    ),
                };
                Ok(serde_json::to_value(templates::catalog(&format, &prefs))?)
            }
            "blurb.products" => Ok(json!({
                "products": blurb::PRODUCTS,
                "papers": blurb::PAPERS,
            })),

            // -- output ----------------------------------------------------
            "export.plan" => {
                let project = st.load_project(&s(&params, "projectId")?)?;
                Ok(serde_json::to_value(pdf::diy_plan(&project))?)
            }
            "export.pdf" => {
                let project = st.load_project(&s(&params, "projectId")?)?;
                let lib = st.load_library()?;
                let target = params.get("target").and_then(|v| v.as_str()).unwrap_or(match project.format.target {
                    Target::Blurb => "blurb",
                    Target::Diy => "diy",
                });
                // `outDir` receives the PDFs; in `booksDir` each book gets a
                // folder of its own (the iPad app's folder in Files).
                let dir = |key: &str| params.get(key).and_then(|v| v.as_str()).map(PathBuf::from);
                let out_dir = match (dir("outDir"), dir("booksDir")) {
                    (Some(d), _) => d,
                    (None, Some(books)) => books.join(pdf::book_folder_name(&project, &st.list_projects()?)),
                    (None, None) => st.exports_dir().join(&project.id),
                };
                let report = match target {
                    "blurb" => pdf::export_blurb(st, &lib, &project, &out_dir, progress)?,
                    "diy" => pdf::export_diy(st, &lib, &project, &out_dir, progress)?,
                    other => return Err(Error::invalid(format!("unknown export target {other}"))),
                };
                Ok(serde_json::to_value(report)?)
            }
            "preview.spread" => {
                let project = st.load_project(&s(&params, "projectId")?)?;
                let lib = st.load_library()?;
                let spread_id = match params.get("spreadId").and_then(|v| v.as_str()) {
                    Some(id) => id.to_string(),
                    None => {
                        let idx = params.get("index").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                        project
                            .spreads
                            .get(idx)
                            .map(|s| s.id.clone())
                            .ok_or_else(|| Error::not_found("spread index", &idx.to_string()))?
                    }
                };
                let opts = PreviewOptions {
                    width: params.get("width").and_then(|v| v.as_u64()).unwrap_or(1200).clamp(200, 4000) as u32,
                    labels: params.get("labels").and_then(|v| v.as_bool()).unwrap_or(true),
                    guides: params.get("guides").and_then(|v| v.as_bool()).unwrap_or(true),
                };
                let png = preview::render_spread(st, &lib, &project, &spread_id, &opts)?;
                Ok(json!({ "spreadId": spread_id, "png": base64::engine::general_purpose::STANDARD.encode(png) }))
            }
            other => Err(Error { code: "unknown_method", message: format!("unknown method {other}") }),
        }
    }

    /// Apply ops to the latest on-disk state and record an undo step.
    pub fn apply(&self, project_id: &str, ops_list: &[Op]) -> Result<(Project, Vec<Value>)> {
        let lib = self.store.load_library()?;
        let mut before: Option<Project> = None;
        let (project, results) = self.store.update_project(project_id, |proj| {
            let mut work = proj.clone();
            let results = ops::apply_all(&mut work, &lib, ops_list)?;
            before = Some(std::mem::replace(proj, work));
            Ok(results)
        })?;
        if let Some(b) = before {
            let mut sessions = self.sessions.lock().unwrap();
            let sess = sessions.entry(project_id.to_string()).or_default();
            sess.undo.push(b);
            if sess.undo.len() > UNDO_LIMIT {
                sess.undo.remove(0);
            }
            sess.redo.clear();
        }
        Ok((project, results))
    }

    fn step_history(&self, project_id: &str, undo: bool) -> Result<Project> {
        let mut sessions = self.sessions.lock().unwrap();
        let sess = sessions.entry(project_id.to_string()).or_default();
        let target = if undo { sess.undo.pop() } else { sess.redo.pop() };
        let Some(mut target) = target else {
            return self.store.load_project(project_id);
        };
        let current = self.store.load_project(project_id)?;
        target.revision = current.revision;
        target.name = if target.name.is_empty() { current.name.clone() } else { target.name };
        self.store.save_project(&mut target)?;
        if undo {
            sess.redo.push(current);
        } else {
            sess.undo.push(current);
        }
        Ok(target)
    }

    fn history_state(&self, project_id: &str) -> (bool, bool) {
        let sessions = self.sessions.lock().unwrap();
        sessions.get(project_id).map(|s| (!s.undo.is_empty(), !s.redo.is_empty())).unwrap_or((false, false))
    }
}

/// Shallow-recursive JSON merge (objects merge, other values replace).
fn merge(dst: &mut Value, src: &Value) {
    match (dst, src) {
        (Value::Object(d), Value::Object(s)) => {
            for (k, v) in s {
                merge(d.entry(k.clone()).or_insert(Value::Null), v);
            }
        }
        (d, s) => *d = s.clone(),
    }
}

/// Derived information about a project: page map, cover geometry,
/// print specs and validation issues.
pub fn project_info(project: &Project) -> Value {
    let pages: Vec<Value> = layout::pages(project)
        .iter()
        .map(|pg| {
            json!({
                "number": pg.number,
                "spreadIndex": pg.spread_index,
                "spreadId": project.spreads[pg.spread_index].id,
                "side": pg.side,
                "trim": pg.trim,
                "bleed": pg.bleed,
            })
        })
        .collect();
    let cover = layout::cover_geometry(project);
    let blurb_spec = project.format.blurb.as_ref().and_then(|b| {
        let prod = blurb::product(&b.product)?;
        let (pw, ph) = blurb::page_pdf_size(prod);
        let (min, max) = blurb::page_limits(prod, &b.paper, b.cover);
        Some(json!({
            "product": prod,
            "pagePdfIn": [pw / 72.0, ph / 72.0],
            "minPages": min,
            "maxPages": max,
            "cover": blurb::cover_spec(&b.product, b.cover, &b.paper, project.page_count()),
            "spineApproximate": b.paper == "standard_trade_bw_matte_paper" && b.cover == CoverKind::Softcover,
        }))
    });
    let mut issues = vec![];
    if project.format.target == Target::Blurb {
        issues.extend(pdf::blurb_issues(project));
    }
    json!({
        "pageCount": project.page_count(),
        "spreadCount": project.spreads.len(),
        "pages": pages,
        "cover": cover,
        "blurb": blurb_spec,
        "diy": pdf::diy_plan(project),
        "issues": issues,
        "usedPhotoIds": project.used_photo_ids(),
    })
}
