// TypeScript mirror of the Rust document model (crates/yearbook-core/src/model.rs).
// All geometry is in points (1/72 in); origin top-left, y down.

export type Timestamp = number;

export interface Photo {
  id: string;
  filename: string;
  ext: string;
  width: number;
  height: number;
  bytes: number;
  hash: string;
  fileCreated?: Timestamp | null;
  fileModified?: Timestamp | null;
  takenAt?: Timestamp | null;
  importedAt: Timestamp;
  sourcePath?: string | null;
}

export interface Album {
  id: string;
  name: string;
  photoIds: string[];
  createdAt: Timestamp;
}

export interface Library {
  version: number;
  photos: Photo[];
  albums: Album[];
}

export type Target = "blurb" | "diy";
export type CoverKind = "softcover" | "dustJacket" | "imageWrap" | "wrap";

export interface Format {
  target: Target;
  width: number;
  height: number;
  bleed: number;
  blurb?: { product: string; cover: CoverKind; paper: string } | null;
}

export interface Crop {
  zoom: number;
  x: number;
  y: number;
  rotation: number;
}

export type TextAlign = "left" | "center" | "right";

export interface TextContent {
  text: string;
  font: string;
  bold: boolean;
  italic: boolean;
  size: number;
  color: string;
  align: TextAlign;
  lineHeight: number;
}

export interface Frame {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  photoId?: string | null;
  crop: Crop;
  /** Present for text boxes. */
  text?: TextContent | null;
}

export interface Spread {
  id: string;
  frames: Frame[];
  background?: string | null;
  backgroundLeft?: string | null;
  backgroundRight?: string | null;
}

export interface Settings {
  layout: { margin: number; gap: number };
}

export interface DiySettings {
  imposition: "signatures" | "single";
  sheetsPerSignature: number;
  paper: string;
  paperWidth: number;
  paperHeight: number;
  cropMarks: boolean;
  bleedMarks: boolean;
  foldMarks: boolean;
  labels: boolean;
  dpi: number;
  duplex: "shortEdge" | "longEdge";
  jpegQuality: number;
  spineWidth: number;
}

export interface BlurbSettings {
  dpi: number;
  jpegQuality: number;
}

export interface Project {
  id: string;
  name: string;
  version: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  revision: number;
  format: Format;
  photoIds: string[];
  spreads: Spread[];
  cover?: Spread | null;
  layout: { margin: number; gap: number };
  export: { diy: DiySettings; blurb: BlurbSettings };
}

export interface ProjectSummary {
  id: string;
  name: string;
  target: Target;
  width: number;
  height: number;
  pageCount: number;
  photoCount: number;
  updatedAt: Timestamp;
  createdAt: Timestamp;
  previewPhotoId?: string | null;
  product?: string | null;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TemplateInfo {
  id: string;
  name: string;
  scope: "page" | "spread";
  photoCount: number;
  bleed: boolean;
  slots: Rect[];
  aspects: number[];
}

export interface CoverGeom {
  kind: CoverKind;
  width: number;
  height: number;
  bleed: number;
  flap: number;
  back: Rect;
  spine: Rect;
  front: Rect;
  safe: number;
}

export interface BlurbProduct {
  id: string;
  name: string;
  category: string;
  trimW: number;
  trimH: number;
  covers: CoverKind[];
  papers: string[];
  minPages: number;
  maxPages: number;
}

export interface BlurbPaper {
  id: string;
  name: string;
  maxPages: number;
}

export interface DiyPlan {
  pages: number;
  paddedPages: number;
  signatures: number;
  sheets: number;
  sheetWidth: number;
  sheetHeight: number;
  fits: boolean;
  pagesPerSignature: number;
}

export interface ProjectInfo {
  pageCount: number;
  spreadCount: number;
  cover: CoverGeom | null;
  blurb: {
    product: BlurbProduct;
    pagePdfIn: [number, number];
    minPages: number;
    maxPages: number;
    cover: { spineIn: number; pdfWIn: number; pdfHIn: number; flapIn: number; bleedIn: number } | null;
    spineApproximate: boolean;
  } | null;
  diy: DiyPlan;
  issues: string[];
  usedPhotoIds: string[];
}

export interface ExportReport {
  files: string[];
  warnings: string[];
  pages: number;
  sheets: number;
  signatures: number;
  blankPagesAdded: number;
}

export interface ImportReport {
  imported: Photo[];
  existing: string[];
  errors: { path: string; code: string; message: string }[];
}

// Editing operations (crates/yearbook-core/src/ops.rs)
export type Op =
  | {
      op: "addSpread";
      index?: number;
      after?: string;
      spreadTemplate?: string;
      leftTemplate?: string;
      rightTemplate?: string;
      photoIds?: string[];
    }
  | { op: "duplicateSpread"; spreadId: string }
  | { op: "deleteSpread"; spreadId: string }
  | { op: "moveSpread"; spreadId: string; index: number }
  | {
      op: "applyTemplate";
      spreadId: string;
      side: "left" | "right" | "spread" | "back" | "front";
      templateId: string;
      photoIds?: string[];
    }
  | {
      op: "addFrame";
      spreadId: string;
      x: number;
      y: number;
      w: number;
      h: number;
      rotation?: number;
      photoId?: string;
    }
  | {
      op: "updateFrame";
      frameId: string;
      x?: number;
      y?: number;
      w?: number;
      h?: number;
      rotation?: number;
      crop?: Crop;
    }
  | { op: "placePhoto"; frameId: string; photoId: string }
  | ({
      op: "addText";
      spreadId: string;
      x: number;
      y: number;
      w: number;
      h: number;
      text: string;
      rotation?: number;
    } & Partial<Omit<TextContent, "text">>)
  | ({ op: "updateText"; frameId: string } & Partial<TextContent>)
  | { op: "movePage"; from: number; to: number }
  | { op: "swapPhotos"; a: string; b: string }
  | { op: "clearFrame"; frameId: string }
  | { op: "deleteFrame"; frameId: string }
  | { op: "duplicateFrame"; frameId: string }
  | { op: "arrangeFrame"; frameId: string; to: "front" | "back" | "forward" | "backward" }
  | { op: "setBackground"; spreadId: string; color?: string | null; side?: "left" | "right" }
  | { op: "addPhotos"; photoIds: string[] }
  | { op: "removePhotos"; photoIds: string[] }
  | { op: "rename"; name: string }
  | { op: "setExport"; diy?: DiySettings; blurb?: BlurbSettings }
  | { op: "setBlurbOptions"; cover?: CoverKind; paper?: string }
  | { op: "setBleed"; bleed: number }
  | { op: "setLayoutPrefs"; margin: number; gap: number }
  | { op: "setCover"; enabled: boolean }
  | { op: "autoFill"; spreadIds?: string[]; photoIds?: string[] };
