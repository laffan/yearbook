// Importing with progress and one honest summary. Every import in the UI goes
// through here, so a failure is always shown, never reported as success.

import { useStore } from "../store";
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
    toast(`The photos could not be imported: ${errorMessage(e)}`, "error");
    return null;
  } finally {
    setBusy(null);
  }
  if (!report) return null;
  await refreshLibrary();
  const { imported, existing, errors } = report;
  if (errors.length) {
    toast(`${photoCount(errors.length)} could not be imported: ${errors[0].message}`, "error");
  }
  return { ids: [...new Set([...imported.map((p) => p.id), ...existing])], added: imported.length, existing: existing.length };
}

function errorMessage(e: unknown): string {
  if (typeof e === "string") return e;
  return (e as { message?: string })?.message ?? String(e);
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
