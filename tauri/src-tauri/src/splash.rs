// Splash / offline-fallback hook. The actual offline detection lives in
// `tauri/dist/index.html` — when the live origin can't load, the loader
// stays on the bundled fallback HTML. This module is a placeholder for
// future shell-side enhancements (e.g., cached navigation state).

use tauri::{App, Runtime};

#[allow(dead_code)]
pub fn install<R: Runtime>(_app: &mut App<R>) -> tauri::Result<()> {
    Ok(())
}
