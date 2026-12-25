#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Linux/Wayland: align the GTK program name (→ Wayland app_id,
    // which GTK derives from prgname) with the productName-derived
    // desktop file stem (NHReader.desktop). Tauri's bundler names
    // the desktop file after productName while GTK defaults app_id
    // to the binary name (nh-reader); without this, KWin decorations
    // fall back to the generic Wayland icon (tauri#16669). Must run
    // before app_lib::run() initializes GTK.
    #[cfg(target_os = "linux")]
    glib::set_prgname(Some("NHReader"));
    app_lib::run();
}
