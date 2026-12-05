// Desktop binary entry. The mobile targets call `codebase_shell_lib::run`
// directly via the iOS/Android entry stubs that Tauri generates.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    codebase_shell_lib::run();
}
