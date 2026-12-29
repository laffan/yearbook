//! On-disk storage. Layout of the data directory:
//!
//! ```text
//! library.json            photos + albums
//! photos/<id>.<ext>       copied originals (HEIC converted to JPEG on macOS)
//! thumbs/<id>.jpg         360px thumbnails
//! previews/<id>.jpg       1600px previews for the editor canvas
//! projects/<id>.json      one file per project
//! exports/                default export folder
//! .lock                   advisory lock shared by the app, CLI and MCP server
//! ```
//!
//! Every mutation takes the lock, re-reads the file, applies the change and
//! writes atomically, so the desktop app and an agent can work on the same
//! data concurrently.

use std::fs::{self, File, OpenOptions};
use std::path::{Path, PathBuf};

use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::ids::new_id;
use crate::imaging;
use crate::model::*;

pub struct Store {
    root: PathBuf,
}

pub struct LockGuard {
    _file: File,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    /// Photos added to the library by this import.
    pub imported: Vec<Photo>,
    /// Ids of photos that were already in the library (same content).
    pub existing: Vec<String>,
    pub errors: Vec<ImportError>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportError {
    pub path: String,
    /// `io`, `image` or `error` (see `Error::code`).
    pub code: &'static str,
    pub message: String,
}

/// Optional metadata supplied by the caller (used by browser uploads where
/// the original file's timestamps are not on disk).
#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportHint {
    pub filename: Option<String>,
    pub file_created: Option<i64>,
    pub file_modified: Option<i64>,
}

impl Store {
    pub fn open(root: impl Into<PathBuf>) -> Result<Store> {
        let root = root.into();
        for d in ["", "photos", "thumbs", "previews", "projects", "exports"] {
            let p = root.join(d);
            fs::create_dir_all(&p).map_err(|e| Error::io(&p, e))?;
        }
        Ok(Store { root })
    }

    /// Default data directory shared with the desktop app
    /// (`~/Library/Application Support/com.laffan.yearbook` on macOS).
    pub fn default_root() -> PathBuf {
        if let Ok(p) = std::env::var("YEARBOOK_DATA_DIR") {
            return PathBuf::from(p);
        }
        let home = std::env::var("HOME").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from("."));
        let base = if cfg!(target_os = "macos") {
            home.join("Library/Application Support")
        } else if cfg!(target_os = "windows") {
            std::env::var("APPDATA").map(PathBuf::from).unwrap_or(home)
        } else {
            std::env::var("XDG_DATA_HOME").map(PathBuf::from).unwrap_or_else(|_| home.join(".local/share"))
        };
        base.join(crate::APP_IDENTIFIER)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn photo_path(&self, p: &Photo) -> PathBuf {
        self.root.join("photos").join(format!("{}.{}", p.id, p.ext))
    }

    pub fn thumb_path(&self, id: &str) -> PathBuf {
        self.root.join("thumbs").join(format!("{id}.jpg"))
    }

    pub fn preview_path(&self, id: &str) -> PathBuf {
        self.root.join("previews").join(format!("{id}.jpg"))
    }

    pub fn exports_dir(&self) -> PathBuf {
        self.root.join("exports")
    }

    fn project_path(&self, id: &str) -> Result<PathBuf> {
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
            return Err(Error::invalid(format!("bad project id: {id}")));
        }
        Ok(self.root.join("projects").join(format!("{id}.json")))
    }

    pub fn lock(&self) -> Result<LockGuard> {
        let p = self.root.join(".lock");
        let file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(&p)
            .map_err(|e| Error::io(&p, e))?;
        file.lock().map_err(|e| Error::io(&p, e))?;
        Ok(LockGuard { _file: file })
    }

    // -- library -----------------------------------------------------------

    pub fn load_library(&self) -> Result<Library> {
        let p = self.root.join("library.json");
        if !p.exists() {
            return Ok(Library { version: LIBRARY_VERSION, ..Default::default() });
        }
        let s = fs::read_to_string(&p).map_err(|e| Error::io(&p, e))?;
        Ok(serde_json::from_str(&s)?)
    }

    fn save_library_unlocked(&self, lib: &Library) -> Result<()> {
        write_atomic(&self.root.join("library.json"), &serde_json::to_vec_pretty(lib)?)
    }

    /// Lock, load, mutate and save the library.
    pub fn update_library<T>(&self, f: impl FnOnce(&mut Library) -> Result<T>) -> Result<T> {
        let _g = self.lock()?;
        let mut lib = self.load_library()?;
        let out = f(&mut lib)?;
        lib.version = LIBRARY_VERSION;
        self.save_library_unlocked(&lib)?;
        Ok(out)
    }

    /// Copy files into the library (in parallel), generating thumbnails and
    /// previews. Already-imported files are reported in `existing`. When
    /// `album_id` is given, all photos (new and existing) are added to it.
    pub fn import(
        &self,
        files: &[(PathBuf, ImportHint)],
        album_id: Option<&str>,
    ) -> Result<ImportReport> {
        let known: std::collections::HashMap<String, String> = self
            .load_library()?
            .photos
            .iter()
            .map(|p| (p.hash.clone(), p.id.clone()))
            .collect();

        enum Outcome {
            New(Photo),
            Existing(String),
            Failed(ImportError),
        }

        let outcomes: Vec<Outcome> = files
            .par_iter()
            .map(|(path, hint)| match self.import_one(path, hint, &known) {
                Ok(Ok(photo)) => Outcome::New(photo),
                Ok(Err(existing)) => Outcome::Existing(existing),
                Err(e) => Outcome::Failed(ImportError {
                    path: path.display().to_string(),
                    code: e.code,
                    message: e.message,
                }),
            })
            .collect();

        let mut report = ImportReport { imported: vec![], existing: vec![], errors: vec![] };
        for o in outcomes {
            match o {
                Outcome::New(p) => report.imported.push(p),
                Outcome::Existing(id) => report.existing.push(id),
                Outcome::Failed(e) => report.errors.push(e),
            }
        }

        let imported = std::mem::take(&mut report.imported);
        let mut duplicates: Vec<Photo> = vec![];
        self.update_library(|lib| {
            for p in imported {
                // The same picture may be in this batch twice, or another
                // process may have imported it meanwhile: keep the copy that
                // is already in the library and report that one.
                match lib.photos.iter().find(|q| q.hash == p.hash && !p.hash.is_empty()) {
                    Some(q) => {
                        if !report.existing.contains(&q.id) && !report.imported.iter().any(|r| r.id == q.id) {
                            report.existing.push(q.id.clone());
                        }
                        duplicates.push(p);
                    }
                    None => {
                        lib.photos.push(p.clone());
                        report.imported.push(p);
                    }
                }
            }
            if let Some(aid) = album_id {
                let album = lib.album_mut(aid).ok_or_else(|| Error::not_found("album", aid))?;
                for id in report.imported.iter().map(|p| &p.id).chain(&report.existing) {
                    if !album.photo_ids.contains(id) {
                        album.photo_ids.push(id.clone());
                    }
                }
            }
            Ok(())
        })?;
        for p in &duplicates {
            self.remove_photo_files(p);
        }
        Ok(report)
    }

    /// Returns Ok(Ok(photo)) for a new import, Ok(Err(id)) for a duplicate.
    fn import_one(
        &self,
        src: &Path,
        hint: &ImportHint,
        known: &std::collections::HashMap<String, String>,
    ) -> Result<std::result::Result<Photo, String>> {
        let bytes = fs::read(src).map_err(|e| Error::io(src, e))?;
        let hash = imaging::content_hash(&bytes);
        if let Some(id) = known.get(&hash) {
            return Ok(Err(id.clone()));
        }
        let meta = fs::metadata(src).ok();
        let to_ms = |t: std::io::Result<std::time::SystemTime>| {
            t.ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
        };
        let file_created = hint.file_created.or_else(|| meta.as_ref().and_then(|m| to_ms(m.created())));
        let file_modified =
            hint.file_modified.or_else(|| meta.as_ref().and_then(|m| to_ms(m.modified())));

        let filename = hint.filename.clone().unwrap_or_else(|| {
            src.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default()
        });
        let ext = Path::new(&filename)
            .extension()
            .or_else(|| src.extension())
            .map(|e| e.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_else(|| "jpg".into());
        let id = new_id_photo();

        let (stored_ext, stored) = if ext == "heic" || ext == "heif" {
            let dst = self.root.join("photos").join(format!("{id}.jpg"));
            imaging::convert_heic(src, &dst)?;
            ("jpg".to_string(), dst)
        } else {
            let ext = if ext == "jpeg" { "jpg".to_string() } else { ext };
            let dst = self.root.join("photos").join(format!("{id}.{ext}"));
            fs::write(&dst, &bytes).map_err(|e| Error::io(&dst, e))?;
            (ext, dst)
        };

        let result = (|| {
            let img = imaging::decode_oriented(&stored)?;
            let (w, h) = (img.width(), img.height());
            let preview = imaging::fit_within(&img, imaging::PREVIEW_SIZE);
            let thumb = imaging::fit_within(&preview, imaging::THUMB_SIZE);
            let pv = imaging::encode_jpeg(&imaging::to_rgb_on_white(&preview), 85)?;
            let th = imaging::encode_jpeg(&imaging::to_rgb_on_white(&thumb), 80)?;
            write_atomic(&self.preview_path(&id), &pv)?;
            write_atomic(&self.thumb_path(&id), &th)?;
            Ok::<_, Error>((w, h))
        })();
        let (width, height) = match result {
            Ok(v) => v,
            Err(e) => {
                let _ = fs::remove_file(&stored);
                return Err(e);
            }
        };
        let taken_at = imaging::exif_taken_at(&stored);

        Ok(Ok(Photo {
            id,
            filename,
            ext: stored_ext,
            width,
            height,
            bytes: bytes.len() as u64,
            hash,
            file_created,
            file_modified,
            taken_at,
            imported_at: now_ms(),
            source_path: Some(src.display().to_string()),
        }))
    }

    /// Remove photos from the library and every album. Files are deleted;
    /// frames that referenced them keep the id and render as missing.
    pub fn delete_photos(&self, ids: &[String]) -> Result<()> {
        let removed: Vec<Photo> = self.update_library(|lib| {
            let (gone, keep): (Vec<Photo>, Vec<Photo>) =
                lib.photos.drain(..).partition(|p| ids.contains(&p.id));
            lib.photos = keep;
            for a in lib.albums.iter_mut() {
                a.photo_ids.retain(|id| !ids.contains(id));
            }
            Ok(gone)
        })?;
        for p in &removed {
            self.remove_photo_files(p);
        }
        Ok(())
    }

    fn remove_photo_files(&self, p: &Photo) {
        let _ = fs::remove_file(self.photo_path(p));
        let _ = fs::remove_file(self.thumb_path(&p.id));
        let _ = fs::remove_file(self.preview_path(&p.id));
    }

    // -- settings ----------------------------------------------------------

    /// App-wide preferences (persist between sessions; shared with agents).
    pub fn load_settings(&self) -> Result<Settings> {
        let p = self.root.join("settings.json");
        if !p.exists() {
            return Ok(Settings::default());
        }
        let s = fs::read_to_string(&p).map_err(|e| Error::io(&p, e))?;
        Ok(serde_json::from_str(&s).unwrap_or_default())
    }

    pub fn save_settings(&self, settings: &Settings) -> Result<()> {
        let _g = self.lock()?;
        write_atomic(&self.root.join("settings.json"), &serde_json::to_vec_pretty(settings)?)
    }

    // -- projects ----------------------------------------------------------

    pub fn list_projects(&self) -> Result<Vec<ProjectSummary>> {
        let dir = self.root.join("projects");
        let mut out = Vec::new();
        for entry in fs::read_dir(&dir).map_err(|e| Error::io(&dir, e))? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            if let Ok(s) = fs::read_to_string(&path) {
                if let Ok(p) = serde_json::from_str::<Project>(&s) {
                    out.push(ProjectSummary::from(&p));
                }
            }
        }
        out.sort_by_key(|p| std::cmp::Reverse(p.updated_at));
        Ok(out)
    }

    pub fn load_project(&self, id: &str) -> Result<Project> {
        let p = self.project_path(id)?;
        if !p.exists() {
            return Err(Error::not_found("project", id));
        }
        let s = fs::read_to_string(&p).map_err(|e| Error::io(&p, e))?;
        Ok(serde_json::from_str(&s)?)
    }

    pub fn project_revision(&self, id: &str) -> Result<u64> {
        #[derive(Deserialize)]
        struct Rev {
            #[serde(default)]
            revision: u64,
        }
        let p = self.project_path(id)?;
        let s = fs::read_to_string(&p).map_err(|e| Error::io(&p, e))?;
        Ok(serde_json::from_str::<Rev>(&s)?.revision)
    }

    /// Save a project, bumping its revision past whatever is on disk.
    pub fn save_project(&self, project: &mut Project) -> Result<()> {
        let _g = self.lock()?;
        self.save_project_unlocked(project)
    }

    fn save_project_unlocked(&self, project: &mut Project) -> Result<()> {
        let path = self.project_path(&project.id)?;
        let disk_rev = if path.exists() { self.project_revision(&project.id).unwrap_or(0) } else { 0 };
        project.revision = project.revision.max(disk_rev) + 1;
        project.updated_at = now_ms();
        project.version = PROJECT_VERSION;
        write_atomic(&path, &serde_json::to_vec_pretty(project)?)
    }

    /// Lock, load, mutate and save a project.
    pub fn update_project<T>(
        &self,
        id: &str,
        f: impl FnOnce(&mut Project) -> Result<T>,
    ) -> Result<(Project, T)> {
        let _g = self.lock()?;
        let mut p = self.load_project(id)?;
        let out = f(&mut p)?;
        self.save_project_unlocked(&mut p)?;
        Ok((p, out))
    }

    pub fn delete_project(&self, id: &str) -> Result<()> {
        let p = self.project_path(id)?;
        let _g = self.lock()?;
        fs::remove_file(&p).map_err(|e| Error::io(&p, e))
    }
}

fn new_id_photo() -> String {
    crate::ids::new_id_len("ph", 10)
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    let tmp = path.with_extension(format!("tmp-{}", &new_id("t")[2..]));
    fs::write(&tmp, bytes).map_err(|e| Error::io(&tmp, e))?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        Error::io(path, e)
    })
}
