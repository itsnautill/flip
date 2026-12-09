//! The floating clock overlay: a small always-on-top window that shows the
//! time (and the running countdown) above everything else, so the clock stays
//! visible while the user is working in another app. Desktop only; a phone
//! has no windows to float.

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "overlay";
/// Logical size the overlay opens at, and the smallest it can be squeezed to.
const DEFAULT_W: f64 = 260.0;
const DEFAULT_H: f64 = 96.0;
const MIN_W: f64 = 150.0;
const MIN_H: f64 = 56.0;
/// Gap from the screen corner when the overlay first appears.
const MARGIN: f64 = 24.0;

/// Opens the overlay, or does nothing when it is already open.
#[cfg(desktop)]
pub fn open(app: &AppHandle) {
    if app.get_webview_window(LABEL).is_some() {
        return;
    }
    let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("overlay.html".into()))
        .title("Flip overlay")
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(false)
        .resizable(true)
        .maximizable(false)
        .minimizable(false)
        .focused(false)
        .inner_size(DEFAULT_W, DEFAULT_H)
        .min_inner_size(MIN_W, MIN_H);

    /* First appearance: the bottom-right corner of the main screen, where a
       clock is out of the way. The user can drag it anywhere afterwards. */
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let scale = monitor.scale_factor();
        let size = monitor.size();
        let x = size.width as f64 - DEFAULT_W * scale - MARGIN * scale;
        let y = size.height as f64 - DEFAULT_H * scale - MARGIN * scale;
        builder = builder.position(x.max(0.0), y.max(0.0));
    }

    if let Err(e) = builder.build() {
        eprintln!("flip: could not open the overlay: {e}");
    }
}

/// Closes the overlay if it is open; closing twice is fine.
#[cfg(desktop)]
pub fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        if let Err(e) = window.close() {
            eprintln!("flip: could not close the overlay: {e}");
        }
    }
}

#[cfg(not(desktop))]
pub fn open(_app: &AppHandle) {}

#[cfg(not(desktop))]
pub fn close(_app: &AppHandle) {}
