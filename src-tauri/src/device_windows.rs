//! Device windows: a native window showing a Tapflow device (iOS Simulator / Android emulator), live and
//! interactive. Its content is Tapflow's own device view, an EXTERNAL page on loopback, so the window
//! gets no capability and no host command (the invoke guard admits only the main and mission
//! interfaces), may only navigate within `http://127.0.0.1`, and never opens another window.
//!
//! It opens at the server's single-use `/tapflow-window/<ticket>` link (signs in to Tapflow, then
//! redirects to the device). One window per device: opening it again focuses it with a fresh link.
//! Closing it emits `device-window-closed` (the device key) to the main interface, which asks the server
//! to release the device (shut down after a grace period, server/modules/tapflow).

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use tauri::{Emitter, Manager, Webview, WebviewUrl, WebviewWindowBuilder, WindowEvent};

// Tapflow's device view carries its own sidebar and toolbar beside the device.
const SIZE: (f64, f64) = (1180.0, 900.0);
const MIN: (f64, f64) = (720.0, 600.0);
pub const CLOSED_EVENT: &str = "device-window-closed";
/// Local adjustments to Tapflow's viewer (confirm "Start again" and launch the app, collapsible side panel,
/// device fitted to the window). Runs at document start on every page of a device window; it acts only on
/// `127.0.0.1` pages and needs no host access.
pub const VIEWER_ADJUSTMENTS: &str = include_str!("device_window_inject.js");

fn registry() -> &'static Mutex<HashMap<String, String>> {
    static REGISTRY: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Only Specrails' own single-use link on loopback opens a device window.
pub fn is_device_window_link(url: &tauri::Url) -> bool {
    url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port().is_some()
        && url.path().starts_with("/tapflow-window/") && url.query().is_none() && url.fragment().is_none()
}

/// Navigation inside a device window: loopback HTTP only (Specrails' link, then Tapflow's dashboard).
pub fn allowed_navigation(url: &tauri::Url) -> bool {
    url.scheme() == "http" && url.host_str() == Some("127.0.0.1")
}

/// A device key: the Tapflow device id (a simulator UDID, or `avd:<name>` for an Android emulator).
pub fn valid_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 128 && !key.contains("..")
        && key.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | ':' | '_' | '.'))
}

#[tauri::command]
pub async fn device_window_open(app: tauri::AppHandle, webview: Webview, url: String, title: String, key: String) -> Result<(), String> {
    if webview.label() != webview.window().label() || !crate::mission_windows::is_trusted_interface(webview.label()) {
        return Err("This action belongs to a registered Specrails interface.".into());
    }
    let link = tauri::Url::parse(&url).map_err(|_| "Invalid device link.".to_string())?;
    if !is_device_window_link(&link) { return Err("Invalid device link.".into()); }
    if !valid_key(&key) { return Err("Invalid device.".into()); }
    let title: String = title.chars().filter(|c| !c.is_control()).take(120).collect();

    let mut entries = registry().lock().map_err(|_| "Device window state is unavailable.")?;
    if let Some(window) = entries.get(&key).and_then(|label| app.get_webview_window(label)) {
        window.navigate(link).map_err(|err| err.to_string())?;
        return window.show().and_then(|_| window.unminimize()).and_then(|_| window.set_focus()).map_err(|err| err.to_string());
    }
    entries.retain(|_, label| app.get_webview_window(label).is_some());
    // Device windows the registry lost track of (one per device is the rule): closed below, after the lock is
    // released (closing runs their `Destroyed` handler, which takes the lock).
    let all: Vec<String> = app.webview_windows().keys().cloned().collect();
    let registered: Vec<String> = entries.values().cloned().collect();
    let orphans = orphan_device_windows(&all, &registered);
    if entries.len() >= 8 { return Err("Close a device window before opening another.".into()); }
    let label = format!("device-{:032x}", rand::random::<u128>());
    let native_title = if title.is_empty() { "Device".to_string() } else { title };
    let window = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(link))
        .title(native_title.clone())
        .inner_size(SIZE.0, SIZE.1).min_inner_size(MIN.0, MIN.1).center()
        .on_navigation(allowed_navigation)
        .initialization_script(VIEWER_ADJUSTMENTS)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        // The viewer asks for page zoom through its title (it has no host bridge); only a zoom in range is
        // applied, and the window keeps its own title.
        .on_document_title_changed(move |window, document_title| {
            if let Some(zoom) = fit_zoom(&document_title) {
                let _ = window.set_zoom(zoom);
                let _ = window.set_title(&native_title);
            }
        })
        .build().map_err(|err| err.to_string())?;
    let closed_app = app.clone();
    let closed_key = key.clone();
    let own_label = label.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::Destroyed = event {
            // A window destroyed late (after another one for the same device was opened) must not unregister
            // that newer window, nor release the device it shows.
            let mine = registry().lock().map(|mut entries| {
                let current = owns_entry(entries.get(&closed_key), &own_label);
                if current { entries.remove(&closed_key); }
                current
            }).unwrap_or(false);
            if mine { let _ = closed_app.emit_to("main", CLOSED_EVENT, closed_key.clone()); }
        }
    });
    entries.insert(key, label);
    drop(entries);
    for orphan in orphans {
        if let Some(window) = app.get_webview_window(&orphan) { let _ = window.close(); }
    }
    Ok(())
}

/// The page zoom a device window's viewer asks for (`specrails-fit:<zoom>` as its title), within 0.4–1.
fn fit_zoom(title: &str) -> Option<f64> {
    let zoom: f64 = title.strip_prefix("specrails-fit:")?.trim().parse().ok()?;
    (zoom.is_finite() && (0.4..=1.0).contains(&zoom)).then_some(zoom)
}

/// Whether the registry's entry for a device is this window (a late `Destroyed` of a replaced one is not).
fn owns_entry(entry: Option<&String>, label: &str) -> bool {
    entry.map(|current| current == label).unwrap_or(false)
}

/// Device windows open but not registered for any device: duplicates to close.
fn orphan_device_windows(all: &[String], registered: &[String]) -> Vec<String> {
    all.iter().filter(|label| label.starts_with("device-") && !registered.contains(label)).cloned().collect()
}

/// Closes a device's window, if open: a run takes the device (app flows), and Tapflow allows one session per
/// device. Its `Destroyed` handler releases it as usual (the server keeps a device a run holds booted).
/// True when a window was open. The lock is not held while closing (the handler takes it).
#[tauri::command]
pub async fn device_window_close(app: tauri::AppHandle, webview: Webview, key: String) -> Result<bool, String> {
    if webview.label() != webview.window().label() || !crate::mission_windows::is_trusted_interface(webview.label()) {
        return Err("This action belongs to a registered Specrails interface.".into());
    }
    if !valid_key(&key) { return Err("Invalid device.".into()); }
    // Unregistered first: a reopen that arrives before this window is gone opens a new one instead of
    // reusing the closing one (and its late `Destroyed` then releases nothing).
    let label = registry().lock().map_err(|_| "Device window state is unavailable.")?.remove(&key);
    match label.and_then(|label| app.get_webview_window(&label)) {
        Some(window) => { window.close().map_err(|err| err.to_string())?; Ok(true) }
        None => Ok(false),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(value: &str) -> tauri::Url { tauri::Url::parse(value).unwrap() }

    #[test]
    fn opens_only_specrails_single_use_link_on_loopback() {
        assert!(is_device_window_link(&url("http://127.0.0.1:4300/tapflow-window/abc_DEF-123")));
        for bad in ["https://127.0.0.1:4300/tapflow-window/x", "http://localhost:4300/tapflow-window/x", "http://127.0.0.1/tapflow-window/x",
            "http://127.0.0.1:4300/app-center/build?id=1", "http://127.0.0.1:4300/tapflow-window/x?next=evil", "http://evil.example/tapflow-window/x",
            "file:///tapflow-window/x"] {
            assert!(!is_device_window_link(&url(bad)), "{bad}");
        }
    }

    #[test]
    fn navigates_only_within_loopback_http() {
        assert!(allowed_navigation(&url("http://127.0.0.1:4310/app-center/build?id=2&session=s&device=d")));
        for bad in ["https://example.com", "http://192.168.1.10:4310/", "javascript:alert(1)", "tauri://localhost/index.html"] {
            assert!(!allowed_navigation(&url(bad)), "{bad}");
        }
    }

    #[test]
    fn viewer_adjustments_stay_on_loopback_and_touch_only_the_viewer() {
        assert!(VIEWER_ADJUSTMENTS.contains("location.hostname !== '127.0.0.1'"));
        assert!(VIEWER_ADJUSTMENTS.contains("Start again") && VIEWER_ADJUSTMENTS.contains("Launch app"));
        // Page zoom only: CSS zoom or transforms shift Tapflow's pointer marker off the pointer.
        assert!(VIEWER_ADJUSTMENTS.contains("specrails-fit:") && !VIEWER_ADJUSTMENTS.contains("style.zoom = String"));
        // No host bridge: the window has no capability, and the script never asks for one.
        assert!(!VIEWER_ADJUSTMENTS.contains("__TAURI") && !VIEWER_ADJUSTMENTS.contains("invoke("));
    }

    #[test]
    fn applies_only_a_fit_zoom_in_range() {
        assert_eq!(fit_zoom("specrails-fit:0.83"), Some(0.83));
        assert_eq!(fit_zoom("specrails-fit:1"), Some(1.0));
        for bad in ["specrails-fit:0.1", "specrails-fit:3", "specrails-fit:NaN", "specrails-fit:", "Tapflow", "iPhone 17 Pro"] {
            assert_eq!(fit_zoom(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_late_destroyed_window_never_unregisters_its_replacement() {
        let current = "device-b".to_string();
        assert!(owns_entry(Some(&current), "device-b"));
        assert!(!owns_entry(Some(&current), "device-a"));
        assert!(!owns_entry(None, "device-a"));
    }

    #[test]
    fn finds_device_windows_nobody_tracks() {
        let all = ["main".to_string(), "device-a".to_string(), "device-b".to_string(), "mission-x".to_string()];
        assert_eq!(orphan_device_windows(&all, &["device-b".to_string()]), vec!["device-a".to_string()]);
        assert!(orphan_device_windows(&all, &["device-a".to_string(), "device-b".to_string()]).is_empty());
    }

    #[test]
    fn accepts_device_ids_only() {
        assert!(valid_key("A1B1366D-EDEF-4CB9-9355-9D2CDBB942F4"));
        assert!(valid_key("emulator-5554"));
        assert!(valid_key("avd:tapflow-phone") && valid_key("avd:Pixel_8_API_35"));
        assert!(!valid_key("") && !valid_key("../x") && !valid_key("a b") && !valid_key(&"a".repeat(129)));
    }
}
