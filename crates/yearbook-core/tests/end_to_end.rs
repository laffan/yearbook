//! Import → layout → export, through the same JSON API the app and the MCP
//! server use.

use std::path::PathBuf;

use serde_json::{json, Value};
use yearbook_core::api::Api;
use yearbook_core::store::Store;

fn make_photos(dir: &std::path::Path) -> Vec<String> {
    let mut paths = vec![];
    for (i, (w, h)) in [(1200u32, 800u32), (800, 1200), (1000, 1000), (1600, 900), (900, 1600), (1200, 800)]
        .iter()
        .enumerate()
    {
        let img = image::RgbImage::from_fn(*w, *h, |x, y| {
            image::Rgb([(x * 255 / w) as u8, (y * 255 / h) as u8, (i * 40) as u8])
        });
        let p = dir.join(format!("IMG_{i:03}.jpg"));
        img.save(&p).unwrap();
        paths.push(p.display().to_string());
    }
    paths
}

fn call(api: &Api, method: &str, params: Value) -> Value {
    api.call(method, params).unwrap_or_else(|e| panic!("{method} failed: {e}"))
}

/// Count `/Type /Page` objects (not `/Pages`).
fn page_count(pdf: &[u8]) -> usize {
    let s = String::from_utf8_lossy(pdf);
    s.matches("/Type /Page").count() - s.matches("/Type /Pages").count()
}

#[test]
fn import_layout_and_export_both_targets() {
    let tmp = tempfile::tempdir().unwrap();
    let photos_dir = tmp.path().join("in");
    std::fs::create_dir_all(&photos_dir).unwrap();
    let paths = make_photos(&photos_dir);
    let api = Api::new(Store::open(tmp.path().join("data")).unwrap());

    let album = call(&api, "album.create", json!({"name": "Test"}));
    let report = call(&api, "library.import", json!({"paths": paths, "albumId": album["id"]}));
    assert_eq!(report["imported"].as_array().unwrap().len(), 6);
    // Re-importing is a no-op.
    let again = call(&api, "library.import", json!({"paths": paths, "albumId": album["id"]}));
    assert_eq!(again["existing"].as_array().unwrap().len(), 6);

    // Blurb project
    let p = call(
        &api,
        "project.create",
        json!({"name": "Blurb test", "target": "blurb", "product": "small_square", "cover": "softcover", "paper": "standard", "albumId": album["id"]}),
    );
    let pid = p["id"].as_str().unwrap().to_string();
    let s1 = p["spreads"][1]["id"].clone();
    let cover = p["cover"]["id"].clone();
    let r = call(
        &api,
        "project.apply",
        json!({"projectId": pid, "ops": [
            {"op": "applyTemplate", "spreadId": s1, "side": "left", "templateId": "full-bleed"},
            {"op": "applyTemplate", "spreadId": s1, "side": "right", "templateId": "grid-4"},
            {"op": "applyTemplate", "spreadId": cover, "side": "front", "templateId": "full-bleed"},
            {"op": "autoFill"}
        ]}),
    );
    assert_eq!(r["results"][3]["filled"], 6);
    assert_eq!(r["canUndo"], true);

    let out = tmp.path().join("out");
    call(
        &api,
        "project.apply",
        json!({"projectId": pid, "ops": [
            {"op": "addText", "spreadId": cover, "x": 520, "y": 60, "w": 420, "h": 60, "text": "Summer — été 2026", "font": "playfair-display", "size": 32}
        ]}),
    );
    let rep = call(&api, "export.pdf", json!({"projectId": pid, "outDir": out.join("blurb").display().to_string()}));
    let files: Vec<String> = serde_json::from_value(rep["files"].clone()).unwrap();
    assert_eq!(files.len(), 2);
    let interior = std::fs::read(&files[0]).unwrap();
    assert!(interior.starts_with(b"%PDF-1.3"));
    assert_eq!(page_count(&interior), 20);
    let text = String::from_utf8_lossy(&interior);
    assert!(text.contains("/GTS_PDFXVersion (PDF/X-3:2002)"));
    assert!(text.contains("/MediaBox [0 0 495 495]"), "6.875 x 6.875 in interior pages");
    let cover_pdf = std::fs::read(&files[1]).unwrap();
    assert_eq!(page_count(&cover_pdf), 1);
    let cover_text = String::from_utf8_lossy(&cover_pdf);
    assert!(cover_text.contains("/FontFile2"), "text font is embedded");
    assert!(cover_text.contains("/PlayfairDisplay-Regular"));
    assert!(cover_text.contains("/ToUnicode"));
    // 13.806 x 6.875 in softcover at 20 pages
    assert!(String::from_utf8_lossy(&cover_pdf).contains("/MediaBox [0 0 994.032 495]"));

    // DIY project: 14 pages in signatures of 2 sheets (8 pages): 8 + 8, the
    // second signature padded with 2 blank pages.
    let d = call(
        &api,
        "project.create",
        json!({"name": "Zine", "target": "diy", "width": 360, "height": 504, "pages": 14, "albumId": album["id"]}),
    );
    let did = d["id"].as_str().unwrap().to_string();
    let mut diy = d["export"]["diy"].clone();
    diy["sheetsPerSignature"] = json!(2);
    let spread = d["spreads"][2]["id"].clone();
    call(
        &api,
        "project.apply",
        json!({"projectId": did, "ops": [
            {"op": "setExport", "diy": diy},
            {"op": "applyTemplate", "spreadId": spread, "side": "spread", "templateId": "panorama-bleed"},
            {"op": "autoFill"}
        ]}),
    );
    let plan = call(&api, "export.plan", json!({"projectId": did}));
    assert_eq!(plan["signatures"], 2);
    assert_eq!(plan["paddedPages"], 16);
    assert_eq!(plan["sheets"], 4);
    let rep = call(&api, "export.pdf", json!({"projectId": did, "outDir": out.join("diy").display().to_string()}));
    assert_eq!(rep["sheets"], 4);
    assert_eq!(rep["blankPagesAdded"], 2);
    let sig = std::fs::read(rep["files"][0].as_str().unwrap()).unwrap();
    assert_eq!(page_count(&sig), 8, "4 sheets x 2 sides");

    // Preview rendering works for spreads and covers.
    let png = call(&api, "preview.spread", json!({"projectId": pid, "spreadId": cover, "width": 600}));
    assert!(png["png"].as_str().unwrap().len() > 1000);

    // Undo restores the previous state.
    let before = call(&api, "project.get", json!({"projectId": did}));
    let used_before = before["spreads"][2]["frames"].as_array().unwrap().len();
    call(&api, "project.apply", json!({"projectId": did, "ops": [{"op": "deleteSpread", "spreadId": spread}]}));
    let undone = call(&api, "project.undo", json!({"projectId": did}));
    assert_eq!(undone["project"]["spreads"][2]["frames"].as_array().unwrap().len(), used_before);
}

/// The iOS pickers return percent-encoded `file://` URLs, not paths.
#[test]
fn imports_file_urls() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("My Photos é");
    std::fs::create_dir_all(&dir).unwrap();
    let paths = make_photos(&dir);
    let url = url::Url::from_file_path(&paths[0]).unwrap().to_string();
    assert!(url.contains("My%20Photos"));
    let api = Api::new(Store::open(tmp.path().join("data")).unwrap());

    let r = call(&api, "library.import", json!({"paths": [url]}));
    assert_eq!(r["errors"], json!([]));
    assert_eq!(r["imported"][0]["filename"], "IMG_000.jpg");
}

/// The same picture twice in one batch is stored once, and the report and
/// the album only name photos that are in the library.
#[test]
fn duplicates_within_a_batch_are_stored_once() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = make_photos(tmp.path());
    let copy = tmp.path().join("copy.jpg");
    std::fs::copy(&paths[0], &copy).unwrap();
    let data = tmp.path().join("data");
    let api = Api::new(Store::open(&data).unwrap());
    let album = call(&api, "album.create", json!({"name": "Test"}));

    let r = call(&api, "library.import", json!({"paths": [paths[0], copy, paths[1]], "albumId": album["id"]}));
    let ids: Vec<&str> = r["imported"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap()).collect();
    assert_eq!((ids.len(), r["existing"].clone(), r["errors"].clone()), (2, json!([]), json!([])));

    let lib = call(&api, "library.get", json!({}));
    let known: Vec<&str> = lib["photos"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap()).collect();
    assert_eq!(ids, known);
    assert_eq!(lib["albums"][0]["photoIds"], json!(ids));
    assert_eq!(std::fs::read_dir(data.join("photos")).unwrap().count(), 2);
    assert_eq!(std::fs::read_dir(data.join("thumbs")).unwrap().count(), 2);

    // Every reported id can go straight into a book.
    let p = call(&api, "project.create", json!({"name": "B", "target": "diy", "width": 400, "height": 400, "pages": 4}));
    let r = call(&api, "project.apply", json!({"projectId": p["id"], "ops": [{"op": "addPhotos", "photoIds": ids}]}));
    assert_eq!(r["results"][0]["added"], 2);
}

#[test]
fn books_dir_gives_each_book_its_own_folder() {
    let dir = tempfile::tempdir().unwrap();
    let api = Api::new(Store::open(dir.path().join("data")).unwrap());
    let books = dir.path().join("Documents");
    let export = |id: &str| {
        let rep = call(&api, "export.pdf", json!({"projectId": id, "booksDir": books.display().to_string()}));
        let file = PathBuf::from(rep["files"][0].as_str().unwrap());
        assert!(file.exists());
        file.parent().unwrap().strip_prefix(&books).unwrap().display().to_string()
    };
    let create = |name: &str| {
        let p = call(&api, "project.create", json!({"name": name, "target": "diy", "width": 200.0, "height": 200.0, "pages": 4}));
        p["id"].as_str().unwrap().to_string()
    };

    let first = create("Trip / 2026");
    assert_eq!(export(&first), "Trip _ 2026");
    assert_eq!(export(&first), "Trip _ 2026", "exporting again replaces the files");

    // A second book of the same name must not overwrite the first one's PDFs.
    let second = create("trip / 2026");
    let folder = export(&second);
    assert!(folder.starts_with("trip _ 2026 ("), "{folder}");
}
