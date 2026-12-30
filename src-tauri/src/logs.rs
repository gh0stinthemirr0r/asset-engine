//! Structured logging: rolling daily log files plus an in-memory ring buffer
//! the diagnostics panel reads from.

use std::{collections::VecDeque, path::Path, sync::Arc};

use chrono::{DateTime, Utc};
use parking_lot::Mutex;
use serde::Serialize;
use tracing_appender::non_blocking::WorkerGuard;
use tracing_subscriber::{fmt, layer::SubscriberExt, util::SubscriberInitExt, EnvFilter};

const CAPACITY: usize = 4000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogLine {
    pub seq: u64,
    pub ts: DateTime<Utc>,
    pub level: String,
    pub source: String,
    pub message: String,
}

#[derive(Clone, Default)]
pub struct LogBuffer {
    inner: Arc<Mutex<(u64, VecDeque<LogLine>)>>,
}

impl LogBuffer {
    pub fn push(&self, level: &str, source: &str, message: impl Into<String>) -> LogLine {
        let mut g = self.inner.lock();
        g.0 += 1;
        let line = LogLine {
            seq: g.0,
            ts: Utc::now(),
            level: level.to_string(),
            source: source.to_string(),
            message: message.into(),
        };
        if g.1.len() >= CAPACITY {
            g.1.pop_front();
        }
        g.1.push_back(line.clone());
        line
    }

    pub fn tail(&self, limit: usize, source: Option<&str>) -> Vec<LogLine> {
        let g = self.inner.lock();
        let mut out: Vec<LogLine> = g
            .1
            .iter()
            .rev()
            .filter(|l| source.is_none_or(|s| l.source == s))
            .take(limit)
            .cloned()
            .collect();
        out.reverse();
        out
    }
}

/// Initialise tracing. The returned guard must live for the whole process so
/// buffered log lines are flushed on exit.
pub fn init(logs_dir: &Path) -> Option<WorkerGuard> {
    let appender = tracing_appender::rolling::Builder::new()
        .rotation(tracing_appender::rolling::Rotation::DAILY)
        .filename_prefix("asset-engine")
        .filename_suffix("log")
        .max_log_files(14)
        .build(logs_dir)
        .ok()?;
    let (writer, guard) = tracing_appender::non_blocking(appender);
    let filter = EnvFilter::try_from_env("ASSET_ENGINE_LOG")
        .unwrap_or_else(|_| EnvFilter::new("info,asset_engine_lib=debug,tao=warn,wry=warn"));
    let result = tracing_subscriber::registry()
        .with(filter)
        .with(fmt::layer().with_writer(writer).with_ansi(false).with_target(true))
        .with(fmt::layer().with_writer(std::io::stderr).with_target(false))
        .try_init();
    result.ok().map(|_| guard)
}

/// Redact anything that looks like a Hugging Face token before it is logged.
pub fn redact(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut rest = line;
    while let Some(i) = rest.find("hf_") {
        out.push_str(&rest[..i]);
        let tail = &rest[i + 3..];
        let len = tail.chars().take_while(|c| c.is_ascii_alphanumeric()).count();
        if len >= 20 {
            out.push_str("hf_[REDACTED]");
            rest = &tail[len..];
        } else {
            out.push_str("hf_");
            rest = tail;
        }
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ring_buffer_caps_and_filters() {
        let b = LogBuffer::default();
        for i in 0..(CAPACITY + 10) {
            b.push("info", if i % 2 == 0 { "worker" } else { "app" }, format!("{i}"));
        }
        assert_eq!(b.tail(usize::MAX, None).len(), CAPACITY);
        assert!(b.tail(5, Some("worker")).iter().all(|l| l.source == "worker"));
        assert_eq!(b.tail(3, None).last().unwrap().message, format!("{}", CAPACITY + 9));
    }

    #[test]
    fn redacts_tokens() {
        let s = redact("token=hf_abcdefghijklmnopqrstuvwxyz123 ok hf_short");
        assert_eq!(s, "token=hf_[REDACTED] ok hf_short");
    }
}
