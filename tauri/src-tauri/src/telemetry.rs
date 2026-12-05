// Sentry-rust scaffold for the shell layer. Web-side telemetry continues
// to flow through `@sentry/nextjs` unchanged. Wiring the actual SDK is
// gated behind a build-time DSN; for v1 this module is a no-op so cargo
// check stays green without a Sentry dependency.

use tauri::{App, Runtime};

pub fn install<R: Runtime>(_app: &mut App<R>) -> tauri::Result<()> {
    // Future: initialize sentry::init() with DSN read from build env, tag
    // events with `app=tauri-shell`, `platform=...`, `app_version=...`.
    Ok(())
}
