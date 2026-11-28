//! Yearbook core: the photo-book document model, storage, layout
//! operations, PDF export (Blurb and DIY signatures) and the JSON API shared
//! by the desktop app, the CLI and the MCP server for AI agents.

pub mod api;
pub mod blurb;
pub mod error;
pub mod geom;
pub mod ids;
pub mod imaging;
pub mod layout;
pub mod model;
pub mod ops;
pub mod pdf;
pub mod placement;
pub mod preview;
pub mod store;
pub mod templates;
pub mod text;

pub use error::{Error, Result};

/// Bundle identifier; also names the data directory.
pub const APP_IDENTIFIER: &str = "com.laffan.yearbook";
