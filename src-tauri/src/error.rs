use serde::{Serialize, Serializer};

/// Application-level error, serialized to the frontend as a plain message string.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("no device selected")]
    NoDevice,

    #[error("not a Rockbox device (missing .rockbox directory): {0}")]
    NotRockbox(String),

    #[error("path escapes the device root: {0}")]
    PathOutsideDevice(String),

    #[error("refusing to modify the Rockbox firmware directory: {0}")]
    FirmwarePath(String),

    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("{0}")]
    Other(String),
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
