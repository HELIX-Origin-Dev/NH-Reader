//! Mobile platform hooks (Android + iOS).
//!
//! Android and iOS share the exact same hook surface here: the
//! mobile webviews expose no browser-process argument surface and
//! no title-bar styling, so both hooks are no-ops by design
//! (documented limitation). One module serves both targets; split
//! it into per-OS modules only when Android and iOS behavior here
//! actually diverges. App-specific mobile operations (intents on
//! Android, permissions on iOS) belong in the consuming app's own
//! additions, not the shared template core.

use tauri::{webview::WebviewWindowBuilder, Manager};

#[allow(dead_code)]
pub fn apply_browser_args<'a, R: tauri::Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    _args: &str,
) -> WebviewWindowBuilder<'a, R, M> {
    builder
}

#[allow(dead_code)]
pub fn apply_title_bar_style<'a, R: tauri::Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    _style: Option<&str>,
) -> WebviewWindowBuilder<'a, R, M> {
    builder
}

/// No holiday-variant runtime icon surface on mobile (launcher
/// icons are static); the dispatcher never reaches this in
/// practice because the holiday hook is desktop-only.
#[allow(dead_code)]
pub fn load_holiday_icon(
    _variant: crate::holiday::Variant,
) -> Option<tauri::image::Image<'static>> {
    None
}
