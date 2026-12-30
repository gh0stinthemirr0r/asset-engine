//! Local studio for generating images, video, music, speech and sound effects.

mod catalog;
mod commands;
mod db;
mod engine;
mod error;
mod files;
mod gpu;
mod jobs;
mod logs;
mod models;
mod paths;
mod planner;
mod runtime;
mod secrets;
mod settings;
mod songplan;
mod style;
mod worker;

use std::{sync::Arc, time::Duration};

use tauri::{Manager, RunEvent};

use crate::{
    catalog::Catalog,
    db::Db,
    engine::Engine,
    gpu::GpuMonitor,
    logs::LogBuffer,
    models::ModelManager,
    paths::AppPaths,
    runtime::RuntimeManager,
    settings::SettingsStore,
    worker::{LaunchConfig, LaunchFn, WorkerManager},
};

struct LogGuard(#[allow(dead_code)] Option<tracing_appender::non_blocking::WorkerGuard>);

fn bootstrap(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let handle = app.handle().clone();
    let paths = AppPaths::resolve(&handle)?;
    app.manage(LogGuard(logs::init(&paths.logs_dir)));
    tracing::info!(version = env!("CARGO_PKG_VERSION"), data = %paths.data_dir.display(), "Asset Engine starting");

    let logs = LogBuffer::default();
    logs.push("info", "app", format!("Asset Engine {} starting", env!("CARGO_PKG_VERSION")));
    let settings = SettingsStore::load(&paths);
    let catalog = Catalog::load(&paths.catalog_override_file())?;
    let db = Db::open(&paths.db_path)?;

    let gpu = GpuMonitor::new();
    gpu.start(handle.clone(), settings.clone());

    let runtime = RuntimeManager::new(handle.clone(), paths.clone(), settings.clone(), logs.clone());

    let launch: LaunchFn = {
        let runtime = runtime.clone();
        let paths = paths.clone();
        let settings = settings.clone();
        Arc::new(move || {
            let program = runtime.python();
            if !program.is_file() {
                return Err(error::AppError::RuntimeNotReady(
                    "the Python runtime is not installed. Open Settings › Runtime to set it up".into(),
                ));
            }
            Ok(LaunchConfig {
                program,
                args: vec!["-u".into(), "-m".into(), "asset_worker".into(), "serve".into()],
                cwd: paths.worker_dir.clone(),
                env: runtime.python_env(true),
                simulation: settings.get().simulation_mode,
            })
        })
    };
    let worker = WorkerManager::new(handle.clone(), launch, logs.clone());
    let models = ModelManager::new(handle.clone(), paths.clone(), runtime.clone(), logs.clone());

    let engine = Engine::new(
        handle.clone(),
        db,
        catalog,
        settings.clone(),
        worker,
        runtime,
        models,
        gpu,
        paths.clone(),
        logs,
    );

    let outputs = settings.outputs_dir();
    std::fs::create_dir_all(&outputs)?;
    for dir in [&outputs, &paths.inputs_dir, &paths.data_dir] {
        engine.allow_asset_path(dir);
    }

    engine.start();
    app.manage(engine);

    // The frontend reveals the window once it has painted; this is a fallback
    // so the window can never stay hidden.
    let h = handle.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(4)).await;
        if let Some(w) = h.get_webview_window("main") {
            if !w.is_visible().unwrap_or(true) {
                let _ = w.show();
            }
        }
    });
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all() & !tauri_plugin_window_state::StateFlags::VISIBLE,
                )
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(bootstrap)
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::gpu_snapshot,
            commands::worker_status,
            commands::worker_restart,
            commands::worker_stop,
            commands::worker_unload,
            commands::runtime_status,
            commands::runtime_check,
            commands::runtime_setup,
            commands::runtime_cancel_setup,
            commands::list_models,
            commands::download_model,
            commands::cancel_download,
            commands::delete_model,
            commands::reload_catalog,
            commands::estimate_job,
            commands::submit_job,
            commands::cancel_job,
            commands::retry_job,
            commands::delete_job,
            commands::clear_finished_jobs,
            commands::set_job_priority,
            commands::list_jobs,
            commands::job_progress,
            commands::queue_state,
            commands::set_queue_paused,
            commands::list_assets,
            commands::set_favorite,
            commands::delete_asset,
            commands::library_stats,
            commands::rename_asset,
            commands::plan_song,
            commands::move_asset,
            commands::save_asset_as,
            commands::export_assets,
            commands::extract_frame,
            commands::import_image,
            commands::import_audio,
            commands::add_soundtrack,
            commands::prompt_history,
            commands::get_settings,
            commands::update_settings,
            commands::hf_token_status,
            commands::set_hf_token,
            commands::clear_hf_token,
            commands::verify_hf_token,
            commands::get_logs,
        ])
        .build(tauri::generate_context!())
        .expect("failed to build the Asset Engine application");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            if let Some(engine) = handle.try_state::<Arc<Engine>>() {
                let engine = engine.inner().clone();
                tauri::async_runtime::block_on(async move {
                    let _ = tokio::time::timeout(Duration::from_secs(8), engine.worker.stop()).await;
                });
            }
            tracing::info!("Asset Engine exited");
        }
    });
}
