// Native menus. macOS gets a menubar; Windows/Linux get a (minimal) app menu;
// mobile gets nothing here — context menus live in the WebView.

use tauri::{App, Runtime};

pub fn install<R: Runtime>(_app: &mut App<R>) -> tauri::Result<()> {
    // Tauri 2 installs a sensible default menu on macOS; we let it stand for
    // v1 and override only when a future feature requires custom items.
    Ok(())
}
