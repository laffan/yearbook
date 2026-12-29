// Transport to the Rust core. Inside Tauri we use IPC (`invoke("api")`);
// in a plain browser we talk to `yearbook serve` over HTTP (see vite.config.ts).

import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { isIPad, isTauri } from "./runtime";
import type { ExportReport, ImportReport } from "./types";

export { isTauri };

export class ApiError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export async function call<T = unknown>(method: string, params: object = {}): Promise<T> {
  if (isTauri) {
    try {
      return await invoke<T>("api", { method, params });
    } catch (e) {
      const err = e as { code?: string; message?: string } | string;
      if (typeof err === "string") throw new ApiError("error", err);
      throw new ApiError(err.code ?? "error", err.message ?? String(e));
    }
  }
  const res = await fetch("/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ method, params }),
  });
  const body = await res.json();
  if (!body.ok) throw new ApiError(body.error?.code ?? "error", body.error?.message ?? "Request failed");
  return body.result as T;
}

let dataDir = "";

export async function initApi(): Promise<void> {
  const info = await call<{ dataDir: string }>("app.info");
  dataDir = info.dataDir.replace(/\/$/, "");
}

function fileUrl(kind: "thumbs" | "previews" | "photos", file: string): string {
  if (isTauri) return convertFileSrc(`${dataDir}/${kind}/${file}`);
  return `/files/${kind}/${file}`;
}

export const thumbUrl = (photoId: string) => fileUrl("thumbs", `${photoId}.jpg`);
export const previewUrl = (photoId: string) => fileUrl("previews", `${photoId}.jpg`);

export type ImportProgress = (done: number, total: number) => void;

const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "tif", "tiff", "gif", "bmp", "heic", "heif"];

function mergeReports(reports: ImportReport[]): ImportReport {
  return {
    imported: reports.flatMap((r) => r.imported),
    existing: reports.flatMap((r) => r.existing),
    errors: reports.flatMap((r) => r.errors),
  };
}

/** Import absolute file paths (Tauri) in small batches so we can show progress. */
export async function importPaths(
  paths: string[],
  albumId: string | null,
  onProgress?: ImportProgress,
): Promise<ImportReport> {
  const reports: ImportReport[] = [];
  const batch = 6;
  for (let i = 0; i < paths.length; i += batch) {
    onProgress?.(i, paths.length);
    reports.push(
      await call<ImportReport>("library.import", { paths: paths.slice(i, i + batch), albumId }),
    );
  }
  onProgress?.(paths.length, paths.length);
  return mergeReports(reports);
}

/** Upload browser File objects to the dev server. */
export async function importFiles(
  files: File[],
  albumId: string | null,
  onProgress?: ImportProgress,
): Promise<ImportReport> {
  const reports: ImportReport[] = [];
  let done = 0;
  for (const f of files) {
    onProgress?.(done, files.length);
    const q = new URLSearchParams({ name: f.name, modified: String(f.lastModified) });
    if (albumId) q.set("albumId", albumId);
    const res = await fetch(`/upload?${q}`, { method: "POST", body: f });
    const body = await res.json();
    if (body.ok) reports.push(body.result);
    else reports.push({ imported: [], existing: [], errors: [{ path: f.name, message: body.error?.message }] });
    done++;
  }
  onProgress?.(files.length, files.length);
  return mergeReports(reports);
}

/** Ask the user for images (or a folder) and import them. Returns null if cancelled. */
export async function pickAndImport(
  albumId: string | null,
  opts: { folder?: boolean; onProgress?: ImportProgress } = {},
): Promise<ImportReport | null> {
  if (isTauri) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({
      multiple: !opts.folder,
      directory: !!opts.folder,
      filters: opts.folder ? undefined : [{ name: "Images", extensions: IMAGE_EXTENSIONS }],
    });
    if (!picked) return null;
    const list = Array.isArray(picked) ? picked : [picked];
    // The iOS picker copies photos out by file name, so of two selected
    // photos with the same name only the last arrives, listed twice.
    const unique = [...new Set(list)];
    const report = await importPaths(unique, albumId, opts.onProgress);
    for (const path of new Set(list.filter((p, i) => list.indexOf(p) !== i))) {
      const name = decodeURIComponent(path.split("/").pop() ?? path);
      report.errors.push({ path, message: `more than one selected photo is named ${name}; import them one at a time` });
    }
    return report;
  }
  const files = await new Promise<File[] | null>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = "image/*";
    if (opts.folder) input.setAttribute("webkitdirectory", "");
    input.onchange = () => resolve(input.files ? Array.from(input.files) : null);
    input.oncancel = () => resolve(null);
    input.click();
  });
  if (!files || files.length === 0) return null;
  return importFiles(
    files.filter((f) => IMAGE_EXTENSIONS.includes(f.name.split(".").pop()?.toLowerCase() ?? "")),
    albumId,
    opts.onProgress,
  );
}

/**
 * Ask before something destructive; `verb` names the button that does it.
 * Don't call `window.confirm`: Tauri's dialog plugin replaces it with an
 * async function, so its result is always truthy unless awaited.
 */
export async function confirmAction(message: string, verb: string): Promise<boolean> {
  if (!isTauri) return window.confirm(message);
  const { confirm } = await import("@tauri-apps/plugin-dialog");
  return confirm(message, { title: "Yearbook", kind: "warning", okLabel: verb, cancelLabel: "Cancel" });
}

/**
 * Folder for the PDFs, or null if cancelled. Undefined where there is none to
 * choose: the dev server has its own, and on iPad they go to Yearbook's folder
 * in the Files app.
 */
export async function chooseExportFolder(): Promise<string | null | undefined> {
  if (!isTauri || isIPad) return undefined;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const dir = await open({ directory: true, title: "Choose where to save the PDFs" });
  return typeof dir === "string" ? dir : null;
}

export async function exportPdf(
  projectId: string,
  target: "blurb" | "diy",
  outDir: string | undefined,
  onProgress?: (fraction: number, message: string) => void,
): Promise<ExportReport> {
  if (isTauri) {
    const { listen } = await import("@tauri-apps/api/event");
    const unlisten = await listen<{ fraction: number; message: string }>("export-progress", (e) =>
      onProgress?.(e.payload.fraction, e.payload.message),
    );
    try {
      return await invoke<ExportReport>("export_pdf", { projectId, target, outDir: outDir ?? null }).catch(
        (e: { code?: string; message?: string }) => {
          throw new ApiError(e.code ?? "error", e.message ?? String(e));
        },
      );
    } finally {
      unlisten();
    }
  }
  onProgress?.(0.1, "Rendering…");
  return call<ExportReport>("export.pdf", { projectId, target });
}

export async function revealFile(path: string): Promise<void> {
  if (isTauri) {
    const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
    await revealItemInDir(path);
  }
}

/** iPad only: open the share sheet, pointing at `from`. */
export async function shareFiles(paths: string[], from: Element): Promise<void> {
  const { x, y, width, height } = from.getBoundingClientRect();
  try {
    await invoke("share_files", { paths, anchor: { x, y, width, height } });
  } catch (e) {
    throw new ApiError("share", (e as { message?: string }).message ?? String(e));
  }
}

/** URL to open an exported file in browser mode. */
export function exportedFileUrl(path: string): string | null {
  if (isTauri) return null;
  const i = path.indexOf("/exports/");
  return i >= 0 ? `/files${path.slice(i)}` : null;
}

/** Subscribe to files dropped onto the window (Tauri only). */
export async function onFileDrop(handler: (paths: string[]) => void): Promise<() => void> {
  if (!isTauri) return () => {};
  const { getCurrentWebview } = await import("@tauri-apps/api/webview");
  return getCurrentWebview().onDragDropEvent((event) => {
    if (event.payload.type === "drop") {
      const paths = event.payload.paths.filter((p) =>
        IMAGE_EXTENSIONS.includes(p.split(".").pop()?.toLowerCase() ?? "") || !p.includes("."),
      );
      if (paths.length) handler(paths);
    }
  });
}
