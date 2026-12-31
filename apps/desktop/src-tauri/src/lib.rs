//! Native shell (ADR 0002). On desktop it answers the `Engine` interface with Rust commands (`commands.rs`, mirrored by
//! `packages/engine-client/src/tauri.ts`). On Android and iOS it adds no engine commands: the page runs the wasm engine in the system
//! webview, exactly as in the browser (ADR 0023). Every build tells the page which shell it is in (`shell_script`), so
//! `packages/engine-client/src/platform.ts` picks the backend by capability, not by "is this Tauri".

#[cfg(desktop)]
mod commands;
#[cfg(desktop)]
mod desktop;
#[cfg(desktop)]
mod model_store;
#[cfg(desktop)]
mod models;
#[cfg(all(desktop, feature = "native-media"))]
mod native;
/// Self-update of the screens in the Android app (docs/features/updates.md); pure logic everywhere, the `Assets` wrapper on Android only.
pub mod ota;
#[cfg(all(desktop, any(test, feature = "native-media")))]
mod proxy_store;
#[cfg(desktop)]
pub mod speech;

/// The shell kind this build runs as: `desktop` (Windows, macOS, Linux) or `mobile` (Android, iOS).
pub const SHELL_KIND: &str = if cfg!(mobile) { "mobile" } else { "desktop" };

/// The script the webview runs before the page: `window.__OVERCUT_SHELL__ = {"kind":..,"os":..}` (read by `engine-client/src/platform.ts`).
/// `os` is Rust's name for the target (`windows`, `macos`, `linux`, `android`, `ios`); both values are fixed identifiers, never user text.
pub fn shell_script(kind: &str, os: &str) -> String {
    format!(
        "Object.defineProperty(window,\"__OVERCUT_SHELL__\",{{value:Object.freeze({{kind:\"{kind}\",os:\"{os}\"}}),configurable:false}});"
    )
}

/// A plugin that only injects `shell_script`: no commands, no permissions.
fn shell_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("overcut-shell")
        .js_init_script(shell_script(SHELL_KIND, std::env::consts::OS))
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().plugin(shell_plugin());
    #[cfg(desktop)]
    let builder = commands::install(builder);
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    #[cfg(target_os = "android")]
    ota::serve::install(&mut context);
    builder
        .build(context)
        .expect("error while building the application")
        .run(|app, event| {
            // macOS delivers "Open with" as an event, not as arguments. (iOS open-with is an M5 OS door of its own, ADR 0023 point 2.)
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = event {
                desktop::queue_launch_files(app, urls.iter().filter_map(|u| u.to_file_path().ok()));
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shell_script_names_kind_and_os() {
        let s = shell_script("mobile", "android");
        assert!(s.contains("__OVERCUT_SHELL__"));
        assert!(s.contains("kind:\"mobile\""));
        assert!(s.contains("os:\"android\""));
    }

    #[test]
    fn this_build_is_a_desktop_shell() {
        // Unit tests run on the CI host (Linux, Windows or macOS), which is always a desktop target.
        assert_eq!(SHELL_KIND, "desktop");
    }
}
