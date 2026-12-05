// Universal entry point. Desktop bin (`main.rs`) and mobile entry stubs both
// call `run()`. Plugin registration, command handlers, and app-lifecycle
// hooks live here. Per Architecture §1, this is glue only — never business
// logic.

pub mod deep_link;
pub mod menu;
pub mod runtime_event;
pub mod splash;
pub mod store;
pub mod telemetry;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_deep_link::init());

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        builder = builder.plugin(tauri_plugin_shell::init());
    }

    #[cfg(all(
        feature = "autoupdate",
        not(any(target_os = "android", target_os = "ios"))
    ))]
    {
        builder = builder
            .plugin(tauri_plugin_updater::Builder::new().build())
            .plugin(tauri_plugin_process::init());
    }

    builder
        .setup(|app| {
            menu::install(app)?;
            deep_link::install(app)?;
            telemetry::install(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            store::store_get_mode_preference,
            store::store_set_mode_preference,
            runtime_event::runtime_event_from_web,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
