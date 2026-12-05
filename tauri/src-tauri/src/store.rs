// Mode-preference persistence via `tauri-plugin-store`. The web layer's
// `web/lib/runtime/preferences.ts` invokes these two commands.

use tauri::{AppHandle, Runtime};
use tauri_plugin_store::StoreExt;

const STORE_FILE: &str = "preferences.json";
const KEY_MODE: &str = "mode_preference";

fn validate_mode(mode: &str) -> Result<(), String> {
    match mode {
        "easy" | "advanced" | "system" => Ok(()),
        _ => Err(format!("invalid mode '{}'", mode)),
    }
}

#[tauri::command]
pub fn store_get_mode_preference<R: Runtime>(app: AppHandle<R>) -> Result<Option<String>, String> {
    let store = app.store(STORE_FILE).map_err(|e| e.to_string())?;
    let value = store.get(KEY_MODE);
    Ok(value.and_then(|v| v.as_str().map(|s| s.to_string())))
}

#[tauri::command]
pub fn store_set_mode_preference<R: Runtime>(
    app: AppHandle<R>,
    mode: String,
) -> Result<(), String> {
    validate_mode(&mode)?;
    let store = app.store(STORE_FILE).map_err(|e| e.to_string())?;
    store.set(KEY_MODE, serde_json::Value::String(mode));
    store.save().map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::validate_mode;

    #[test]
    fn accepts_known_modes() {
        for m in ["easy", "advanced", "system"] {
            assert!(validate_mode(m).is_ok(), "{} should be accepted", m);
        }
    }

    #[test]
    fn rejects_unknown_modes() {
        assert!(validate_mode("").is_err());
        assert!(validate_mode("EASY").is_err()); // case-sensitive
        assert!(validate_mode("expert").is_err());
    }
}
