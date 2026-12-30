use serde::{ser::SerializeStruct, Serialize, Serializer};

/// Application-wide error type. Every error crossing the IPC boundary is
/// serialized as `{ code, message }` so the UI can branch on `code`.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{0}")]
    Message(String),
    #[error("Not found: {0}")]
    NotFound(String),
    #[error("Invalid request: {0}")]
    Invalid(String),
    #[error("Python runtime is not ready: {0}")]
    RuntimeNotReady(String),
    #[error("Model is not installed: {0}")]
    ModelNotInstalled(String),
    #[error("{message}")]
    Worker {
        code: String,
        message: String,
        detail: Option<String>,
    },
    #[error("The inference worker stopped unexpectedly: {0}")]
    WorkerCrashed(String),
    #[error("Timed out: {0}")]
    Timeout(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error("Database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("Serialization error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("Credential store error: {0}")]
    Keyring(#[from] keyring::Error),
    #[error(transparent)]
    Tauri(#[from] tauri::Error),
}

impl AppError {
    pub fn msg(message: impl Into<String>) -> Self {
        AppError::Message(message.into())
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        AppError::Invalid(message.into())
    }

    pub fn code(&self) -> &str {
        match self {
            AppError::Message(_) => "ERROR",
            AppError::NotFound(_) => "NOT_FOUND",
            AppError::Invalid(_) => "INVALID",
            AppError::RuntimeNotReady(_) => "RUNTIME_NOT_READY",
            AppError::ModelNotInstalled(_) => "MODEL_NOT_INSTALLED",
            AppError::Worker { code, .. } => code.as_str(),
            AppError::WorkerCrashed(_) => "WORKER_CRASHED",
            AppError::Timeout(_) => "TIMEOUT",
            AppError::Io(_) => "IO",
            AppError::Db(_) => "DB",
            AppError::Json(_) => "JSON",
            AppError::Keyring(_) => "KEYRING",
            AppError::Tauri(_) => "TAURI",
        }
    }

    pub fn detail(&self) -> Option<&str> {
        match self {
            AppError::Worker { detail, .. } => detail.as_deref(),
            _ => None,
        }
    }
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut s = serializer.serialize_struct("AppError", 2)?;
        s.serialize_field("code", self.code())?;
        s.serialize_field("message", &self.to_string())?;
        s.end()
    }
}

pub type AppResult<T> = Result<T, AppError>;
