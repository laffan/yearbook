use std::fmt;
use std::path::Path;

#[derive(Debug, Clone)]
pub struct Error {
    pub code: &'static str,
    pub message: String,
}

pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    pub fn msg(m: impl Into<String>) -> Self {
        Error { code: "error", message: m.into() }
    }

    pub fn not_found(what: &str, id: &str) -> Self {
        Error { code: "not_found", message: format!("{what} not found: {id}") }
    }

    pub fn invalid(m: impl Into<String>) -> Self {
        Error { code: "invalid", message: m.into() }
    }

    pub fn io(path: &Path, e: std::io::Error) -> Self {
        Error { code: "io", message: format!("{}: {e}", path.display()) }
    }

    pub fn image(path: &Path, e: image::ImageError) -> Self {
        Error { code: "image", message: format!("{}: {e}", path.display()) }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.message)
    }
}

impl std::error::Error for Error {}

impl From<serde_json::Error> for Error {
    fn from(e: serde_json::Error) -> Self {
        Error { code: "invalid", message: format!("invalid JSON: {e}") }
    }
}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        Error { code: "io", message: e.to_string() }
    }
}
