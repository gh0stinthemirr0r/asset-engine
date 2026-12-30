//! SQLite persistence for jobs, assets, prompt history and planner calibration.

use std::{path::Path, sync::Arc};

use chrono::{DateTime, Utc};
use parking_lot::Mutex;
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::{error::AppResult, jobs::NormalizedRequest, planner::MemoryPlan};

const SCHEMA_VERSION: i64 = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum JobStatus {
    Queued,
    Running,
    Completed,
    Failed,
    Cancelled,
}

impl JobStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            JobStatus::Queued => "queued",
            JobStatus::Running => "running",
            JobStatus::Completed => "completed",
            JobStatus::Failed => "failed",
            JobStatus::Cancelled => "cancelled",
        }
    }

    fn parse(s: &str) -> Self {
        match s {
            "queued" => JobStatus::Queued,
            "running" => JobStatus::Running,
            "completed" => JobStatus::Completed,
            "cancelled" => JobStatus::Cancelled,
            _ => JobStatus::Failed,
        }
    }

    pub fn is_terminal(self) -> bool {
        matches!(self, JobStatus::Completed | JobStatus::Failed | JobStatus::Cancelled)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobRecord {
    pub id: String,
    pub created_at: DateTime<Utc>,
    pub started_at: Option<DateTime<Utc>>,
    pub finished_at: Option<DateTime<Utc>>,
    pub status: JobStatus,
    pub model_id: String,
    pub kind: String,
    pub task: String,
    pub prompt: String,
    pub request: NormalizedRequest,
    pub plan: Option<MemoryPlan>,
    pub priority: i64,
    pub attempt: i64,
    pub min_level: Option<i64>,
    pub progress: f64,
    pub stage: Option<String>,
    pub message: Option<String>,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub error_detail: Option<String>,
    pub peak_vram_gb: Option<f64>,
    pub duration_s: Option<f64>,
    pub asset_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetRecord {
    pub id: String,
    pub job_id: Option<String>,
    pub created_at: DateTime<Utc>,
    pub kind: String,
    pub path: String,
    pub thumb_path: Option<String>,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub frames: Option<i64>,
    pub fps: Option<f64>,
    pub duration_s: Option<f64>,
    pub model_id: Option<String>,
    pub task: Option<String>,
    pub prompt: Option<String>,
    pub seed: Option<i64>,
    pub request: Option<serde_json::Value>,
    pub favorite: bool,
    pub file_size: Option<i64>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AssetQuery {
    pub kind: Option<String>,
    pub favorites_only: bool,
    pub search: Option<String>,
    pub model_id: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Calibration {
    pub vram_ratio: f64,
    pub sec_per_unit: f64,
    pub samples: i64,
}

#[derive(Clone)]
pub struct Db {
    conn: Arc<Mutex<Connection>>,
}

fn ts(v: Option<String>) -> Option<DateTime<Utc>> {
    v.and_then(|s| DateTime::parse_from_rfc3339(&s).ok()).map(|d| d.with_timezone(&Utc))
}

fn now() -> String {
    Utc::now().to_rfc3339()
}

impl Db {
    pub fn open(path: &Path) -> AppResult<Self> {
        let conn = Connection::open(path)?;
        Self::init(conn)
    }

    #[cfg(test)]
    pub fn in_memory() -> AppResult<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> AppResult<Self> {
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        let version: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if version < 1 {
            conn.execute_batch(
                r#"
                CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY,
                    created_at TEXT NOT NULL,
                    started_at TEXT,
                    finished_at TEXT,
                    status TEXT NOT NULL,
                    model_id TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    task TEXT NOT NULL,
                    prompt TEXT NOT NULL,
                    request_json TEXT NOT NULL,
                    plan_json TEXT,
                    priority INTEGER NOT NULL DEFAULT 0,
                    attempt INTEGER NOT NULL DEFAULT 0,
                    min_level INTEGER,
                    progress REAL NOT NULL DEFAULT 0,
                    stage TEXT,
                    message TEXT,
                    error_code TEXT,
                    error_message TEXT,
                    error_detail TEXT,
                    peak_vram_gb REAL,
                    duration_s REAL,
                    asset_ids_json TEXT NOT NULL DEFAULT '[]'
                );
                CREATE INDEX IF NOT EXISTS jobs_queue ON jobs(status, priority DESC, created_at);
                CREATE INDEX IF NOT EXISTS jobs_created ON jobs(created_at DESC);

                CREATE TABLE IF NOT EXISTS assets (
                    id TEXT PRIMARY KEY,
                    job_id TEXT,
                    created_at TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    path TEXT NOT NULL,
                    thumb_path TEXT,
                    width INTEGER,
                    height INTEGER,
                    frames INTEGER,
                    fps REAL,
                    duration_s REAL,
                    model_id TEXT,
                    task TEXT,
                    prompt TEXT,
                    seed INTEGER,
                    request_json TEXT,
                    favorite INTEGER NOT NULL DEFAULT 0,
                    file_size INTEGER
                );
                CREATE INDEX IF NOT EXISTS assets_created ON assets(created_at DESC);
                CREATE INDEX IF NOT EXISTS assets_kind ON assets(kind, created_at DESC);

                CREATE TABLE IF NOT EXISTS calibration (
                    model_id TEXT NOT NULL,
                    level INTEGER NOT NULL,
                    vram_ratio REAL NOT NULL,
                    sec_per_unit REAL NOT NULL,
                    samples INTEGER NOT NULL,
                    PRIMARY KEY (model_id, level)
                );

                CREATE TABLE IF NOT EXISTS prompt_history (
                    prompt TEXT PRIMARY KEY,
                    kind TEXT NOT NULL,
                    last_used TEXT NOT NULL,
                    uses INTEGER NOT NULL DEFAULT 1
                );
                "#,
            )?;
        }
        if version < 2 {
            // An identical prompt may be used for several media types. Keep
            // the existing global history, including use counts, intact.
            let tx = conn.unchecked_transaction()?;
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS prompt_channels (
                    prompt TEXT NOT NULL REFERENCES prompt_history(prompt) ON DELETE CASCADE,
                    channel TEXT NOT NULL,
                    last_used TEXT NOT NULL,
                    PRIMARY KEY (prompt, channel)
                 );
                 CREATE INDEX IF NOT EXISTS prompts_by_channel ON prompt_channels(channel, last_used DESC);
                 INSERT OR IGNORE INTO prompt_channels (prompt, channel, last_used)
                    SELECT prompt, CASE WHEN kind='audio' THEN 'music' ELSE kind END, last_used FROM prompt_history;",
            )?;
            tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
            tx.commit()?;
        }
        Ok(Self { conn: Arc::new(Mutex::new(conn)) })
    }

    // ── Jobs ────────────────────────────────────────────────────────────

    pub fn insert_job(&self, id: &str, req: &NormalizedRequest, plan: Option<&MemoryPlan>) -> AppResult<()> {
        let mut db = self.conn.lock();
        let conn = db.transaction()?;
        conn.execute(
            "INSERT INTO jobs (id, created_at, status, model_id, kind, task, prompt, request_json, plan_json, priority)
             VALUES (?1, ?2, 'queued', ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                id,
                now(),
                req.model_id,
                req.kind_str(),
                req.task.as_str(),
                req.title(),
                serde_json::to_string(req)?,
                plan.map(serde_json::to_string).transpose()?,
                req.priority,
            ],
        )?;
        if req.prompt.trim().is_empty() {
            conn.commit()?;
            return Ok(());
        }
        conn.execute(
            "INSERT INTO prompt_history (prompt, kind, last_used, uses) VALUES (?1, ?2, ?3, 1)
             ON CONFLICT(prompt) DO UPDATE SET last_used = excluded.last_used, uses = uses + 1",
            params![req.prompt.trim(), req.kind_str(), now()],
        )?;
        let channel = match req.task {
            crate::catalog::Task::Tts => "voice",
            crate::catalog::Task::Sfx => "sfx",
            _ if req.kind_str() == "audio" => "music",
            _ => req.kind_str(),
        };
        conn.execute(
            "INSERT INTO prompt_channels (prompt, channel, last_used) VALUES (?1, ?2, ?3)
             ON CONFLICT(prompt, channel) DO UPDATE SET last_used = excluded.last_used",
            params![req.prompt.trim(), channel, now()],
        )?;
        conn.commit()?;
        Ok(())
    }

    fn map_job(row: &Row) -> rusqlite::Result<JobRecord> {
        let request_json: String = row.get("request_json")?;
        let plan_json: Option<String> = row.get("plan_json")?;
        let asset_ids_json: String = row.get("asset_ids_json")?;
        let status: String = row.get("status")?;
        Ok(JobRecord {
            id: row.get("id")?,
            created_at: ts(row.get("created_at")?).unwrap_or_else(Utc::now),
            started_at: ts(row.get("started_at")?),
            finished_at: ts(row.get("finished_at")?),
            status: JobStatus::parse(&status),
            model_id: row.get("model_id")?,
            kind: row.get("kind")?,
            task: row.get("task")?,
            prompt: row.get("prompt")?,
            request: serde_json::from_str(&request_json).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
            })?,
            plan: plan_json.and_then(|p| serde_json::from_str(&p).ok()),
            priority: row.get("priority")?,
            attempt: row.get("attempt")?,
            min_level: row.get("min_level")?,
            progress: row.get("progress")?,
            stage: row.get("stage")?,
            message: row.get("message")?,
            error_code: row.get("error_code")?,
            error_message: row.get("error_message")?,
            error_detail: row.get("error_detail")?,
            peak_vram_gb: row.get("peak_vram_gb")?,
            duration_s: row.get("duration_s")?,
            asset_ids: serde_json::from_str(&asset_ids_json).unwrap_or_default(),
        })
    }

    pub fn get_job(&self, id: &str) -> AppResult<Option<JobRecord>> {
        let conn = self.conn.lock();
        Ok(conn
            .query_row("SELECT * FROM jobs WHERE id = ?1", [id], Self::map_job)
            .optional()?)
    }

    pub fn list_jobs(&self, limit: i64) -> AppResult<Vec<JobRecord>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT * FROM jobs ORDER BY
                CASE status WHEN 'running' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END,
                CASE WHEN status = 'queued' THEN -priority ELSE 0 END,
                CASE WHEN status = 'queued' THEN created_at END ASC,
                COALESCE(finished_at, created_at) DESC
             LIMIT ?1",
        )?;
        let rows = stmt.query_map([limit], Self::map_job)?;
        Ok(rows.filter_map(|r| r.map_err(|e| tracing::warn!("skipping corrupt job row: {e}")).ok()).collect())
    }

    /// Next queued job. With smart batching, jobs for the model that is already
    /// loaded win ties at the same priority, avoiding expensive model swaps.
    pub fn next_queued(&self, prefer_model: Option<&str>) -> AppResult<Option<JobRecord>> {
        let conn = self.conn.lock();
        let job = conn
            .query_row(
                "SELECT * FROM jobs WHERE status = 'queued'
                 ORDER BY priority DESC,
                          CASE WHEN model_id = ?1 THEN 0 ELSE 1 END,
                          created_at ASC
                 LIMIT 1",
                [prefer_model.unwrap_or("")],
                Self::map_job,
            )
            .optional()?;
        Ok(job)
    }

    pub fn queued_count(&self) -> AppResult<i64> {
        let conn = self.conn.lock();
        Ok(conn.query_row("SELECT COUNT(*) FROM jobs WHERE status = 'queued'", [], |r| r.get(0))?)
    }

    pub fn mark_running(&self, id: &str, plan: &MemoryPlan) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE jobs SET status = 'running', started_at = ?2, plan_json = ?3, progress = 0,
                    stage = 'preparing', message = NULL, error_code = NULL, error_message = NULL, error_detail = NULL
             WHERE id = ?1",
            params![id, now(), serde_json::to_string(plan)?],
        )?;
        Ok(())
    }

    pub fn update_progress(&self, id: &str, progress: f64, stage: &str, message: Option<&str>) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE jobs SET progress = ?2, stage = ?3, message = COALESCE(?4, message) WHERE id = ?1 AND status = 'running'",
            params![id, progress, stage, message],
        )?;
        Ok(())
    }

    pub fn complete_job(&self, id: &str, asset_ids: &[String], peak_vram: Option<f64>, duration: f64) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE jobs SET status = 'completed', finished_at = ?2, progress = 1, stage = 'done', message = NULL,
                    asset_ids_json = ?3, peak_vram_gb = ?4, duration_s = ?5
             WHERE id = ?1",
            params![id, now(), serde_json::to_string(asset_ids)?, peak_vram, duration],
        )?;
        Ok(())
    }

    pub fn fail_job(&self, id: &str, status: JobStatus, code: &str, message: &str, detail: Option<&str>) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE jobs SET status = ?2, finished_at = ?3, error_code = ?4, error_message = ?5, error_detail = ?6,
                    stage = ?2
             WHERE id = ?1",
            params![id, status.as_str(), now(), code, message, detail],
        )?;
        Ok(())
    }

    /// Put a job back in the queue (OOM recovery, crash retry, manual retry).
    pub fn requeue(&self, id: &str, min_level: Option<i64>, message: &str, bump_attempt: bool) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE jobs SET status = 'queued', started_at = NULL, finished_at = NULL, progress = 0, stage = 'queued',
                    message = ?3, min_level = COALESCE(?2, min_level),
                    attempt = attempt + ?4, error_code = NULL, error_message = NULL, error_detail = NULL
             WHERE id = ?1",
            params![id, min_level, message, if bump_attempt { 1 } else { 0 }],
        )?;
        Ok(())
    }

    pub fn reset_for_retry(&self, id: &str) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE jobs SET status = 'queued', started_at = NULL, finished_at = NULL, progress = 0, stage = 'queued',
                    message = 'Retry requested', attempt = 0, min_level = NULL,
                    error_code = NULL, error_message = NULL, error_detail = NULL
             WHERE id = ?1",
            [id],
        )?;
        Ok(())
    }

    pub fn set_priority(&self, id: &str, priority: i64) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute("UPDATE jobs SET priority = ?2 WHERE id = ?1", params![id, priority])?;
        Ok(())
    }

    pub fn cancel_queued(&self, id: &str) -> AppResult<bool> {
        let conn = self.conn.lock();
        let n = conn.execute(
            "UPDATE jobs SET status = 'cancelled', finished_at = ?2, stage = 'cancelled' WHERE id = ?1 AND status = 'queued'",
            params![id, now()],
        )?;
        Ok(n > 0)
    }

    pub fn delete_job(&self, id: &str) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute("DELETE FROM jobs WHERE id = ?1 AND status != 'running'", [id])?;
        Ok(())
    }

    pub fn clear_finished(&self) -> AppResult<usize> {
        let conn = self.conn.lock();
        Ok(conn.execute("DELETE FROM jobs WHERE status IN ('completed', 'failed', 'cancelled')", [])?)
    }

    /// Jobs that were running when the app last exited go back to the queue.
    pub fn recover_interrupted(&self) -> AppResult<usize> {
        let conn = self.conn.lock();
        Ok(conn.execute(
            "UPDATE jobs SET status = 'queued', started_at = NULL, progress = 0, stage = 'queued',
                    message = 'Recovered after an unexpected shutdown', attempt = attempt + 1
             WHERE status = 'running'",
            [],
        )?)
    }

    // ── Assets ──────────────────────────────────────────────────────────

    pub fn insert_asset(&self, a: &AssetRecord) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO assets (id, job_id, created_at, kind, path, thumb_path, width, height, frames, fps, duration_s,
                                 model_id, task, prompt, seed, request_json, favorite, file_size)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
            params![
                a.id,
                a.job_id,
                a.created_at.to_rfc3339(),
                a.kind,
                a.path,
                a.thumb_path,
                a.width,
                a.height,
                a.frames,
                a.fps,
                a.duration_s,
                a.model_id,
                a.task,
                a.prompt,
                a.seed,
                a.request.as_ref().map(|r| r.to_string()),
                a.favorite as i64,
                a.file_size,
            ],
        )?;
        Ok(())
    }

    fn map_asset(row: &Row) -> rusqlite::Result<AssetRecord> {
        let request_json: Option<String> = row.get("request_json")?;
        Ok(AssetRecord {
            id: row.get("id")?,
            job_id: row.get("job_id")?,
            created_at: ts(row.get("created_at")?).unwrap_or_else(Utc::now),
            kind: row.get("kind")?,
            path: row.get("path")?,
            thumb_path: row.get("thumb_path")?,
            width: row.get("width")?,
            height: row.get("height")?,
            frames: row.get("frames")?,
            fps: row.get("fps")?,
            duration_s: row.get("duration_s")?,
            model_id: row.get("model_id")?,
            task: row.get("task")?,
            prompt: row.get("prompt")?,
            seed: row.get("seed")?,
            request: request_json.and_then(|r| serde_json::from_str(&r).ok()),
            favorite: row.get::<_, i64>("favorite")? != 0,
            file_size: row.get("file_size")?,
        })
    }

    pub fn list_assets(&self, q: &AssetQuery) -> AppResult<Vec<AssetRecord>> {
        let conn = self.conn.lock();
        let search = q.search.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(|s| {
            let escaped = s.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
            format!("%{escaped}%")
        });
        let mut stmt = conn.prepare(
            "SELECT * FROM assets
             WHERE (?1 IS NULL OR kind = ?1)
               AND (?2 = 0 OR favorite = 1)
               AND (?3 IS NULL OR prompt LIKE ?3 ESCAPE '\\')
               AND (?4 IS NULL OR model_id = ?4)
             ORDER BY created_at DESC
             LIMIT ?5 OFFSET ?6",
        )?;
        let rows = stmt.query_map(
            params![
                q.kind,
                q.favorites_only as i64,
                search,
                q.model_id,
                q.limit.unwrap_or(200).clamp(1, 2000),
                q.offset.unwrap_or(0).max(0),
            ],
            Self::map_asset,
        )?;
        Ok(rows.filter_map(Result::ok).collect())
    }

    pub fn get_asset(&self, id: &str) -> AppResult<Option<AssetRecord>> {
        let conn = self.conn.lock();
        Ok(conn
            .query_row("SELECT * FROM assets WHERE id = ?1", [id], Self::map_asset)
            .optional()?)
    }

    pub fn set_favorite(&self, id: &str, favorite: bool) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute("UPDATE assets SET favorite = ?2 WHERE id = ?1", params![id, favorite as i64])?;
        Ok(())
    }

    /// Point an asset at its file's new location (rename / move).
    pub fn update_asset_file(&self, id: &str, path: &str, thumb_path: Option<&str>) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute("UPDATE assets SET path = ?2, thumb_path = ?3 WHERE id = ?1", params![id, path, thumb_path])?;
        Ok(())
    }

    /// Whether a queued or running job reads this file (a source track, a
    /// start frame, a clip being extended), so it must not move yet.
    pub fn file_in_use(&self, path: &str) -> AppResult<bool> {
        // request_json stores paths JSON-escaped (`C:\\Users…`), so match that
        // form, then escape it for LIKE.
        let quoted = serde_json::to_string(path)?;
        let needle = quoted.trim_matches('"').replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
        let conn = self.conn.lock();
        let n: i64 = conn.query_row(
            "SELECT COUNT(*) FROM jobs WHERE status IN ('queued', 'running') AND request_json LIKE ?1 ESCAPE '\\'",
            [format!("%{needle}%")],
            |r| r.get(0),
        )?;
        Ok(n > 0)
    }

    pub fn delete_asset(&self, id: &str) -> AppResult<Option<AssetRecord>> {
        let asset = self.get_asset(id)?;
        let conn = self.conn.lock();
        conn.execute("DELETE FROM assets WHERE id = ?1", [id])?;
        Ok(asset)
    }

    pub fn asset_stats(&self) -> AppResult<(i64, i64, i64)> {
        let conn = self.conn.lock();
        Ok(conn.query_row(
            "SELECT COUNT(*), COALESCE(SUM(kind = 'image'), 0), COALESCE(SUM(kind = 'video'), 0) FROM assets",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?)
    }

    // ── Prompt history ──────────────────────────────────────────────────

    pub fn prompt_history(&self, kind: Option<&str>, limit: i64) -> AppResult<Vec<String>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT prompt FROM prompt_channels
             WHERE ?1 IS NULL OR channel = ?1 OR (?1 = 'audio' AND channel IN ('voice', 'music', 'sfx'))
             GROUP BY prompt ORDER BY MAX(last_used) DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![kind, limit], |r| r.get::<_, String>(0))?;
        Ok(rows.filter_map(Result::ok).collect())
    }

    // ── Calibration ─────────────────────────────────────────────────────

    pub fn calibration(&self, model_id: &str, level: i64) -> AppResult<Option<Calibration>> {
        let conn = self.conn.lock();
        Ok(conn
            .query_row(
                "SELECT vram_ratio, sec_per_unit, samples FROM calibration WHERE model_id = ?1 AND level = ?2",
                params![model_id, level],
                |r| Ok(Calibration { vram_ratio: r.get(0)?, sec_per_unit: r.get(1)?, samples: r.get(2)? }),
            )
            .optional()?)
    }

    /// Exponential moving average so a single outlier can't skew the planner.
    pub fn record_calibration(&self, model_id: &str, level: i64, vram_ratio: Option<f64>, sec_per_unit: Option<f64>) -> AppResult<()> {
        let prev = self.calibration(model_id, level)?;
        let alpha = 0.35;
        let blend = |old: Option<f64>, new: Option<f64>| match (old, new) {
            (Some(o), Some(n)) if o > 0.0 => o * (1.0 - alpha) + n * alpha,
            (_, Some(n)) => n,
            (Some(o), None) => o,
            (None, None) => 0.0,
        };
        let vr = blend(prev.map(|p| p.vram_ratio).filter(|v| *v > 0.0), vram_ratio.filter(|v| v.is_finite() && *v > 0.0));
        let sp = blend(prev.map(|p| p.sec_per_unit).filter(|v| *v > 0.0), sec_per_unit.filter(|v| v.is_finite() && *v > 0.0));
        let samples = prev.map(|p| p.samples).unwrap_or(0) + 1;
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO calibration (model_id, level, vram_ratio, sec_per_unit, samples) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(model_id, level) DO UPDATE SET vram_ratio = ?3, sec_per_unit = ?4, samples = ?5",
            params![model_id, level, vr, sp, samples],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{catalog::Task, jobs::NormalizedRequest};

    fn req(model: &str, priority: i64) -> NormalizedRequest {
        NormalizedRequest {
            model_id: model.into(),
            task: Task::T2i,
            prompt: "a lighthouse at dusk".into(),
            priority,
            ..NormalizedRequest::test_default()
        }
    }

    #[test]
    fn channel_history_keeps_old_music_and_deduplicates_across_channels() {
        let con = Connection::open_in_memory().unwrap();
        con.execute_batch(
            "CREATE TABLE prompt_history (prompt TEXT PRIMARY KEY, kind TEXT, last_used TEXT, uses INTEGER);
             INSERT INTO prompt_history VALUES ('prior song','audio','2025-01-01',3);",
        ).unwrap();
        let db = Db::init(con).unwrap();
        for (id, task) in [("s", Task::Sfx), ("v", Task::Tts)] {
            let mut r = req("clip", 0);
            r.task = task;
            r.prompt = "a voice".into();
            db.insert_job(id, &r, None).unwrap();
        }
        assert_eq!(db.prompt_history(Some("music"), 5).unwrap(), vec!["prior song"]);
        assert_eq!(db.prompt_history(Some("sfx"), 5).unwrap(), vec!["a voice"]);
        assert_eq!(db.prompt_history(Some("voice"), 5).unwrap(), vec!["a voice"]);
        assert_eq!(db.prompt_history(Some("audio"), 5).unwrap(), vec!["a voice", "prior song"]);
    }

    #[test]
    fn queue_order_respects_priority_then_model_affinity() {
        let db = Db::in_memory().unwrap();
        db.insert_job("a", &req("flux2-klein-4b", 0), None).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        db.insert_job("b", &req("wan22-ti2v-5b", 0), None).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        db.insert_job("c", &req("flux2-klein-4b", 5), None).unwrap();

        assert_eq!(db.next_queued(None).unwrap().unwrap().id, "c");
        db.cancel_queued("c").unwrap();
        assert_eq!(db.next_queued(None).unwrap().unwrap().id, "a");
        assert_eq!(db.next_queued(Some("wan22-ti2v-5b")).unwrap().unwrap().id, "b");
    }

    #[test]
    fn files_used_by_pending_jobs_are_detected() {
        let db = Db::in_memory().unwrap();
        let src = r"C:\Users\me\Pictures\Asset Engine\2026-10-20\take_1.png";
        let mut r = req("wan22-ti2v-5b", 0);
        r.images = vec![src.into()];
        db.insert_job("a", &r, None).unwrap();
        assert!(db.file_in_use(src).unwrap());
        assert!(!db.file_in_use(r"C:\Users\me\Pictures\Asset Engine\2026-10-20\take_10.png").unwrap());
        assert!(!db.file_in_use(r"C:\Users\me\Pictures\Asset Engine\2026-10-20\take%1.png").unwrap(), "LIKE wildcards are escaped");
        db.conn.lock().execute("UPDATE jobs SET status='completed'", []).unwrap();
        assert!(!db.file_in_use(src).unwrap(), "finished jobs don't hold files");
    }

    #[test]
    fn requeue_and_recovery() {
        let db = Db::in_memory().unwrap();
        db.insert_job("a", &req("flux2-klein-4b", 0), None).unwrap();
        db.conn.lock().execute("UPDATE jobs SET status='running'", []).unwrap();
        assert_eq!(db.recover_interrupted().unwrap(), 1);
        let j = db.get_job("a").unwrap().unwrap();
        assert_eq!(j.status, JobStatus::Queued);
        assert_eq!(j.attempt, 1);
        db.requeue("a", Some(2), "oom", true).unwrap();
        let j = db.get_job("a").unwrap().unwrap();
        assert_eq!(j.min_level, Some(2));
        assert_eq!(j.attempt, 2);
    }

    #[test]
    fn calibration_is_smoothed() {
        let db = Db::in_memory().unwrap();
        db.record_calibration("m", 1, Some(1.0), Some(2.0)).unwrap();
        db.record_calibration("m", 1, Some(2.0), None).unwrap();
        let c = db.calibration("m", 1).unwrap().unwrap();
        assert!((c.vram_ratio - 1.35).abs() < 1e-6);
        assert!((c.sec_per_unit - 2.0).abs() < 1e-6);
        assert_eq!(c.samples, 2);
    }

    #[test]
    fn asset_search_escapes_wildcards() {
        let db = Db::in_memory().unwrap();
        let mk = |id: &str, prompt: &str| AssetRecord {
            id: id.into(),
            job_id: None,
            created_at: Utc::now(),
            kind: "image".into(),
            path: format!("{id}.png"),
            thumb_path: None,
            width: Some(1),
            height: Some(1),
            frames: None,
            fps: None,
            duration_s: None,
            model_id: None,
            task: None,
            prompt: Some(prompt.into()),
            seed: None,
            request: None,
            favorite: false,
            file_size: None,
        };
        db.insert_asset(&mk("1", "100% cotton")).unwrap();
        db.insert_asset(&mk("2", "100 cats")).unwrap();
        let q = AssetQuery { search: Some("100%".into()), ..Default::default() };
        let r = db.list_assets(&q).unwrap();
        assert_eq!(r.len(), 1);
        assert_eq!(r[0].id, "1");
    }
}
