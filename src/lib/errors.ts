// What went wrong, in words that help. The core's messages carry full paths
// and system error numbers: right for the CLI, meaningless on an iPad.

import type { ImportReport } from "./types";

const fileName = (path: string) => {
  const last = path.split(/[\\/]/).pop() || path;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
};

/** A message without paths or system error numbers. */
export function explain(e: unknown): string {
  const { code, message } = typeof e === "string" ? { code: "", message: e } : ((e ?? {}) as { code?: string; message?: string });
  const text = message ?? String(e);
  if (/os error 28\b|no space left/i.test(text)) return "There is no space left on this device.";
  if (/os error (1|13|30)\b|permission denied|read-only file/i.test(text)) return "Yearbook is not allowed to use that folder. Choose another one.";
  switch (code) {
    case "io":
      return "A file could not be read or saved. Check that there is free space, then try again.";
    case "image":
      return "One of the photos could not be opened. It may be damaged.";
    case "not_found":
      return "That is no longer there. It may have been changed or deleted in another app.";
  }
  const plain = text
    .replace(/(?:[A-Za-z]:)?(?:[\\/][^\\/:"“”]+)+[\\/]([^\\/:"“”]+)/g, "$1")
    .replace(/\s*\(os error \d+\)/g, "")
    .trim();
  return /[.!?]$/.test(plain) ? plain : `${plain}.`;
}

/** One sentence about the photos an import could not add. */
export function explainImport(errors: ImportReport["errors"]): string {
  const [first] = errors;
  const name = `“${fileName(first.path)}”`;
  const why =
    first.code === "duplicateName"
      ? `More than one is named ${name}: import those one at a time.`
      : first.code === "io"
        ? `${name} could not be read. If it is stored in iCloud, download it first.`
        : `${name} is damaged or not a kind of picture Yearbook can read. JPEG, PNG, HEIC, TIFF and WebP work.`;
  return errors.length === 1 ? `1 photo was not imported. ${why}` : `${errors.length} photos were not imported. ${why}`;
}
