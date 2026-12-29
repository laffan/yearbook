// Importing with progress and one honest summary. Every import in the UI goes
// through here, so a failure is always shown, never reported as success.

import { useStore } from "../store";
import { explain, explainImport } from "./errors";
import type { ImportProgress } from "./api";
import type { ImportReport } from "./types";

export const photoCount = (n: number) => `${n} photo${n === 1 ? "" : "s"}`;

/**
 * Run an import, refresh the library and show what failed. Returns the ids
 * of all photos that are now in the library (new or already there), or null
 * when the user cancelled or the import could not run.
 */
export async function runImport(
  job: (onProgress: ImportProgress) => Promise<ImportReport | null>,
): Promise<{ ids: string[]; added: number; existing: number } | null> {
  const { setBusy, toast, refreshLibrary } = useStore.getState();
  let report: ImportReport | null;
  try {
    report = await job((done, total) =>
      setBusy({ message: `Importing photos (${done}/${total})`, progress: total ? done / total : 0 }),
    );
  } catch (e) {
    toast(`The photos were not imported. ${explain(e)}`, "error");
    return null;
  } finally {
    setBusy(null);
  }
  if (!report) return null;
  await refreshLibrary();
  const { imported, existing, errors } = report;
  if (errors.length) toast(explainImport(errors), "error");
  return { ids: [...new Set([...imported.map((p) => p.id), ...existing])], added: imported.length, existing: existing.length };
}

/** Add photos to the open book. Returns whether it now has them. */
export async function addToProject(ids: string[]): Promise<boolean> {
  const { project, apply, toast } = useStore.getState();
  if (!project || ids.length === 0) return false;
  const have = new Set(project.photoIds);
  const fresh = ids.filter((id) => !have.has(id));
  if (fresh.length === 0) {
    toast(ids.length === 1 ? "That photo is already in this book" : "Those photos are already in this book");
    return true;
  }
  if (!(await apply([{ op: "addPhotos", photoIds: fresh }]))) return false; // apply() shows the error
  toast(`Added ${photoCount(fresh.length)}`, "success");
  return true;
}
