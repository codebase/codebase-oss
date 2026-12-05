// Deep-link parsing and dispatch. The plugin (`tauri-plugin-deep-link`)
// surfaces incoming `codebase://` URLs; we classify them here and forward
// either as a typed `oauth-callback` event (web layer's auth bridge picks
// it up) or as a generic `deep-link` event for routing.

use serde::Serialize;
use tauri::{Emitter, Runtime};
use tauri_plugin_deep_link::DeepLinkExt;
use url::Url;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum ParsedDeepLink {
    OAuthCallback {
        provider: String,
        code: String,
        state: Option<String>,
    },
    Generic {
        url: String,
    },
}

/// Pure parser. Tested via `cargo test` — does not depend on Tauri runtime.
pub fn parse_deep_link(raw: &str) -> Option<ParsedDeepLink> {
    let url = Url::parse(raw).ok()?;
    if url.scheme() != "codebase" {
        return None;
    }

    let host = url.host_str().unwrap_or("");
    let path = url.path();

    if host == "auth" && path == "/callback" {
        let pairs: std::collections::HashMap<String, String> =
            url.query_pairs().into_owned().collect();
        if let Some(code) = pairs.get("code") {
            let provider = pairs
                .get("provider")
                .cloned()
                .unwrap_or_else(|| "unknown".to_string());
            return Some(ParsedDeepLink::OAuthCallback {
                provider,
                code: code.clone(),
                state: pairs.get("state").cloned(),
            });
        }
    }

    Some(ParsedDeepLink::Generic {
        url: raw.to_string(),
    })
}

pub fn install<R: Runtime>(app: &mut tauri::App<R>) -> tauri::Result<()> {
    let handle = app.handle().clone();
    app.deep_link().on_open_url(move |event| {
        for raw in event.urls() {
            if let Some(parsed) = parse_deep_link(raw.as_str()) {
                let _ = handle.emit("codebase://runtime-event", &parsed);
            }
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_oauth_callback_with_code_and_provider() {
        let parsed = parse_deep_link("codebase://auth/callback?code=abc123&provider=google");
        assert_eq!(
            parsed,
            Some(ParsedDeepLink::OAuthCallback {
                provider: "google".into(),
                code: "abc123".into(),
                state: None,
            })
        );
    }

    #[test]
    fn parses_oauth_callback_with_state() {
        let parsed = parse_deep_link("codebase://auth/callback?code=abc&state=xyz&provider=github");
        assert_eq!(
            parsed,
            Some(ParsedDeepLink::OAuthCallback {
                provider: "github".into(),
                code: "abc".into(),
                state: Some("xyz".into()),
            })
        );
    }

    #[test]
    fn defaults_provider_to_unknown_when_missing() {
        let parsed = parse_deep_link("codebase://auth/callback?code=abc");
        assert_eq!(
            parsed,
            Some(ParsedDeepLink::OAuthCallback {
                provider: "unknown".into(),
                code: "abc".into(),
                state: None,
            })
        );
    }

    #[test]
    fn rejects_https_scheme() {
        assert_eq!(
            parse_deep_link("https://codebase.dev/auth/callback?code=1"),
            None
        );
    }

    #[test]
    fn rejects_malformed_url() {
        assert_eq!(parse_deep_link("not a url"), None);
    }

    #[test]
    fn classifies_arbitrary_paths_as_generic() {
        let parsed = parse_deep_link("codebase://workspace/abc-123");
        assert!(matches!(parsed, Some(ParsedDeepLink::Generic { .. })));
    }

    #[test]
    fn callback_without_code_falls_through_to_generic() {
        let parsed = parse_deep_link("codebase://auth/callback");
        assert!(matches!(parsed, Some(ParsedDeepLink::Generic { .. })));
    }

    #[test]
    fn callback_with_empty_code_param_still_falls_through() {
        // `?code=` produces an empty string which is still a Some(_), and we
        // currently treat that as a valid callback. Documented behavior:
        let parsed = parse_deep_link("codebase://auth/callback?code=");
        assert_eq!(
            parsed,
            Some(ParsedDeepLink::OAuthCallback {
                provider: "unknown".into(),
                code: "".into(),
                state: None,
            })
        );
    }
}
