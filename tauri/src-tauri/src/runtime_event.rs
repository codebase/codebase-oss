// IPC surface for events originating in the web layer. The web side calls
// `invoke('runtime_event_from_web', { event })` via @tauri-apps/api;
// the shell forwards the payload back out as a Tauri event so other
// shell-side listeners (or the WebView itself) can react.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Runtime};

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct WebOriginatedEvent {
    #[serde(rename = "type")]
    pub event_type: String,
    pub payload: Option<serde_json::Value>,
}

#[tauri::command]
pub fn runtime_event_from_web<R: Runtime>(
    app: AppHandle<R>,
    event: WebOriginatedEvent,
) -> Result<(), String> {
    // We deliberately do not validate `event_type` against a closed enum —
    // the channel is an open extension point. Untrusted-content rules apply:
    // payload is `serde_json::Value`, not a typed structure, so anything
    // dangerous would have to be acted on by a downstream listener.
    let _ = app.emit("codebase://web-event", &event);
    Ok(())
}
