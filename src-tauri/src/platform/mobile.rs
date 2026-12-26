//! Mobile platform hooks (Android + iOS).
//!
//! Android and iOS share the exact same hook surface here: the
//! mobile webviews expose no browser-process argument surface and
//! no title-bar styling, so both hooks are no-ops by design
//! (documented limitation).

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
