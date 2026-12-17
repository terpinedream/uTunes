pub mod backup;
mod commands;
pub mod device;
pub mod error;
pub mod library;
pub mod platform;
pub mod playlist;
pub mod settings;
pub mod staging;
pub mod validate;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(commands::AppState::default())
        .invoke_handler(tauri::generate_handler![
            commands::list_candidate_mounts,
            commands::select_device,
            commands::get_device,
            commands::scan_library,
            commands::list_playlists,
            commands::read_playlist,
            commands::validate_library,
            commands::suggest_renames,
            commands::suggest_cover_renames,
            commands::get_album_art,
            commands::eject_device,
            commands::reveal_dir,
            commands::read_settings,
            commands::write_settings,
            commands::get_backup_prefs,
            commands::set_backup_prefs,
            commands::run_backup,
            commands::restore_backup,
            commands::commit_jobs,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
