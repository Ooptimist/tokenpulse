mod cache;
mod models;
mod parsers;
mod quotas;

use cache::FileCache;
use chrono::{Datelike, Duration, Local, NaiveDate};
use models::{
    AppConfig, DailyPlatformRow, DashboardPayload, FileAggregate, ModelUsageRow, PlatformSummary,
    QuotasPayload, TokenCounts,
};
use parsers::{
    antigravity::scan_antigravity, codex::scan_codex, deepseek_harness::scan_deepseek_harness,
    workbuddy::scan_workbuddy,
};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration as StdDuration, Instant};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    window::Color,
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Theme, WebviewWindow, WindowEvent,
};

static FLOATING_POSITIONED: AtomicBool = AtomicBool::new(false);
static FLOATING_WATCHER_STARTED: AtomicBool = AtomicBool::new(false);
static FLOATING_DRAGGING: AtomicBool = AtomicBool::new(false);
static FLOATING_CARD_RESIZING: AtomicBool = AtomicBool::new(false);
static FLOATING_CARD_PINNED: AtomicBool = AtomicBool::new(false);
static START_IN_FLOATING: AtomicBool = AtomicBool::new(false);
static MAIN_SHOWN_ONCE: AtomicBool = AtomicBool::new(false);
static FLOATING_DOCK: Mutex<Option<String>> = Mutex::new(None);
static FLOATING_REVEAL_UNTIL: Mutex<Option<Instant>> = Mutex::new(None);
static LAST_QUOTAS: Mutex<Option<QuotasPayload>> = Mutex::new(None);
static WINDOW_SIZE_STATE: Mutex<(Option<f64>, Option<f64>, bool)> = Mutex::new((None, None, false));
static WINDOW_SAVE_GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

const FLOATING_EXPANDED_W: f64 = 140.0;
const FLOATING_TUCKED_W: f64 = 46.0;
const FLOATING_H: f64 = 64.0;
const FLOATING_CARD_W: f64 = 348.0;

fn set_floating_reveal(duration_ms: u64) {
    if let Ok(mut guard) = FLOATING_REVEAL_UNTIL.lock() {
        *guard = Some(Instant::now() + StdDuration::from_millis(duration_ms));
    }
}

fn is_floating_in_reveal() -> bool {
    FLOATING_REVEAL_UNTIL
        .lock()
        .ok()
        .and_then(|g| *g)
        .map(|until| Instant::now() < until)
        .unwrap_or(false)
}

fn get_floating_dock() -> String {
    FLOATING_DOCK
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or_else(|| "none".to_string())
}

fn set_floating_dock(dock: &str) {
    if let Ok(mut g) = FLOATING_DOCK.lock() {
        *g = Some(dock.to_string());
    }
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct WinPoint {
    x: i32,
    y: i32,
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct AccentPolicy {
    accent_state: u32,
    accent_flags: u32,
    gradient_color: u32,
    animation_id: u32,
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct WindowCompositionAttribData {
    attrib: u32,
    pv_data: *mut std::ffi::c_void,
    cb_data: usize,
}

#[cfg(target_os = "windows")]
#[link(name = "dwmapi")]
extern "system" {
    fn DwmSetWindowAttribute(
        hwnd: isize,
        dw_attribute: u32,
        pv_attribute: *const std::ffi::c_void,
        cb_attribute: u32,
    ) -> i32;
}

#[cfg(target_os = "windows")]
fn apply_win11_rounded_corners(window: &WebviewWindow) {
    if let Ok(hwnd) = window.hwnd() {
        // DWMWA_WINDOW_CORNER_PREFERENCE = 33, DWMWCP_ROUND = 2
        let pref: u32 = 2;
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd.0 as isize,
                33,
                &pref as *const u32 as *const std::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            );
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn apply_win11_rounded_corners(_window: &WebviewWindow) {}

#[cfg(target_os = "windows")]
#[link(name = "kernel32")]
extern "system" {
    fn LoadLibraryA(lp_lib_file_name: *const u8) -> isize;
    fn GetProcAddress(h_module: isize, lp_proc_name: *const u8) -> isize;
    fn CreateMutexW(
        lp_mutex_attributes: *mut std::ffi::c_void,
        b_initial_owner: i32,
        lp_name: *const u16,
    ) -> isize;
    fn GetLastError() -> u32;
    fn CreateEventW(
        lp_event_attributes: *mut std::ffi::c_void,
        b_manual_reset: i32,
        b_initial_state: i32,
        lp_name: *const u16,
    ) -> isize;
    fn OpenEventW(dw_desired_access: u32, b_inherit_handle: i32, lp_name: *const u16) -> isize;
    fn SetEvent(h_event: isize) -> i32;
    fn WaitForSingleObject(h_handle: isize, dw_milliseconds: u32) -> u32;
    fn CloseHandle(h_object: isize) -> i32;
}

#[cfg(target_os = "windows")]
#[link(name = "user32")]
extern "system" {
    fn GetAsyncKeyState(v_key: i32) -> i16;
    fn GetCursorPos(lp_point: *mut WinPoint) -> i32;
    fn AllowSetForegroundWindow(dw_process_id: u32) -> i32;
    fn SetForegroundWindow(hwnd: isize) -> i32;
}

#[cfg(target_os = "windows")]
struct SingleInstanceGuard {
    _mutex: isize,
    wakeup_event: isize,
}

#[cfg(target_os = "windows")]
fn acquire_single_instance_or_wakeup() -> Option<SingleInstanceGuard> {
    const ERROR_ALREADY_EXISTS: u32 = 183;
    const EVENT_MODIFY_STATE: u32 = 0x0002;
    const ASFW_ANY: u32 = 0xFFFF_FFFF;

    let mutex_name: Vec<u16> = "Local\\TokenPulse_SingleInstance_Mutex_v1\0"
        .encode_utf16()
        .collect();
    let event_name: Vec<u16> = "Local\\TokenPulse_Wakeup_Event_v1\0"
        .encode_utf16()
        .collect();

    unsafe {
        let h_mutex = CreateMutexW(std::ptr::null_mut(), 1, mutex_name.as_ptr());
        let last_err = GetLastError();
        if h_mutex != 0 && last_err == ERROR_ALREADY_EXISTS {
            let _ = CloseHandle(h_mutex);
            let _ = AllowSetForegroundWindow(ASFW_ANY);
            let h_ev = OpenEventW(EVENT_MODIFY_STATE, 0, event_name.as_ptr());
            if h_ev != 0 {
                let _ = SetEvent(h_ev);
                let _ = CloseHandle(h_ev);
            }
            return None;
        }
        let h_ev = CreateEventW(std::ptr::null_mut(), 0, 0, event_name.as_ptr());
        Some(SingleInstanceGuard {
            _mutex: h_mutex,
            wakeup_event: h_ev,
        })
    }
}

#[cfg(target_os = "windows")]
fn start_single_instance_wakeup_listener(app: &AppHandle, wakeup_event: isize) {
    if wakeup_event == 0 {
        return;
    }
    const INFINITE: u32 = 0xFFFF_FFFF;
    const WAIT_OBJECT_0: u32 = 0;

    let app_handle = app.clone();
    std::thread::spawn(move || loop {
        let res = unsafe { WaitForSingleObject(wakeup_event, INFINITE) };
        if res == WAIT_OBJECT_0 {
            let app_ui = app_handle.clone();
            let _ = app_handle.run_on_main_thread(move || {
                show_main_internal(&app_ui);
                if let Some(main) = app_ui.get_webview_window("main") {
                    if let Ok(hwnd) = main.hwnd() {
                        unsafe {
                            let _ = SetForegroundWindow(hwnd.0 as isize);
                        }
                    }
                }
            });
        } else {
            break;
        }
    });
}

#[cfg(not(target_os = "windows"))]
struct SingleInstanceGuard {
    wakeup_event: isize,
}

#[cfg(not(target_os = "windows"))]
fn acquire_single_instance_or_wakeup() -> Option<SingleInstanceGuard> {
    Some(SingleInstanceGuard { wakeup_event: 0 })
}

#[cfg(not(target_os = "windows"))]
fn start_single_instance_wakeup_listener(_app: &AppHandle, _wakeup_event: isize) {}

#[cfg(target_os = "windows")]
fn set_swca_acrylic(window: &WebviewWindow, enable: bool, color: (u8, u8, u8, u8)) {
    type SwcaFn = unsafe extern "system" fn(isize, *mut WindowCompositionAttribData) -> i32;

    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let proc_addr = unsafe {
        let user32 = LoadLibraryA(b"user32.dll\0".as_ptr());
        if user32 == 0 {
            return;
        }
        GetProcAddress(user32, b"SetWindowCompositionAttribute\0".as_ptr())
    };
    if proc_addr == 0 {
        return;
    }
    let swca: SwcaFn = unsafe { std::mem::transmute(proc_addr) };

    let (r, g, b, mut a) = color;
    if enable && a == 0 {
        a = 1;
    }
    let mut policy = AccentPolicy {
        accent_state: if enable { 4 } else { 0 }, // 4 = ACCENT_ENABLE_ACRYLICBLURBEHIND, 0 = ACCENT_DISABLED
        accent_flags: 0,
        gradient_color: (r as u32) | ((g as u32) << 8) | ((b as u32) << 16) | ((a as u32) << 24),
        animation_id: 0,
    };
    let mut data = WindowCompositionAttribData {
        attrib: 19, // WCA_ACCENT_POLICY
        pv_data: &mut policy as *mut AccentPolicy as *mut std::ffi::c_void,
        cb_data: std::mem::size_of::<AccentPolicy>(),
    };
    unsafe {
        swca(hwnd.0 as isize, &mut data as *mut _);
    }
}

#[cfg(target_os = "windows")]
fn is_left_mouse_down() -> bool {
    unsafe { (GetAsyncKeyState(0x01) as u16 & 0x8000) != 0 }
}

#[cfg(target_os = "windows")]
fn get_cursor_pos() -> Option<(i32, i32)> {
    let mut pt = WinPoint { x: 0, y: 0 };
    let ok = unsafe { GetCursorPos(&mut pt as *mut WinPoint) };
    if ok != 0 {
        Some((pt.x, pt.y))
    } else {
        None
    }
}

#[cfg(not(target_os = "windows"))]
fn is_left_mouse_down() -> bool {
    false
}

#[cfg(not(target_os = "windows"))]
fn get_cursor_pos() -> Option<(i32, i32)> {
    None
}

fn config_file_path(app: &AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("config.json")
}

fn cache_file_path(app: &AppHandle) -> PathBuf {
    app.path()
        .app_cache_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("file_cache_v1.json")
}

fn load_config_internal(app: &AppHandle) -> AppConfig {
    let path = config_file_path(app);
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(mut cfg) = serde_json::from_str::<AppConfig>(&raw) {
            // Ensure all built-in platforms exist in saved config
            let defaults = AppConfig::default_with_home();
            for def in defaults.platforms {
                if !cfg.platforms.iter().any(|p| p.id == def.id) {
                    cfg.platforms.push(def);
                }
            }
            return cfg;
        }
    }
    AppConfig::default_with_home()
}

fn save_config_internal(app: &AppHandle, config: &AppConfig) -> Result<(), String> {
    let path = config_file_path(app);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_config(app: AppHandle) -> AppConfig {
    load_config_internal(&app)
}

fn apply_window_appearance(
    window: &WebviewWindow,
    theme: &str,
    resolved: Option<&str>,
    appearance_style: &str,
    frost_intensity: u32,
) {
    let effective = match (theme, resolved) {
        ("dark", _) => Some(Theme::Dark),
        ("light", _) => Some(Theme::Light),
        ("system", Some("dark")) => Some(Theme::Dark),
        ("system", Some("light")) => Some(Theme::Light),
        _ => None,
    };

    let _ = window.set_theme(effective);

    let bg_theme = effective.or_else(|| window.theme().ok());
    let is_light = matches!(bg_theme, Some(Theme::Light));

    if appearance_style == "frosted" {
        let _ = window.set_background_color(Some(Color(0, 0, 0, 0)));
        #[cfg(target_os = "windows")]
        {
            // Clear Win11 DWMWA_SYSTEMBACKDROP_TYPE (which turns flat grey when unfocused)
            // and apply persistent SWCA Acrylic (ACCENT_ENABLE_ACRYLICBLURBEHIND) instead!
            let _ = window_vibrancy::clear_acrylic(window);
            let clamped = frost_intensity.clamp(10, 100) as f64;
            let t = (clamped - 10.0) / 90.0; // 0.0 (sheer) .. 1.0 (heavy milk frost)
            let color = if is_light {
                let a = (70.0 + t * 145.0).round() as u8; // 70..215
                (245u8, 248u8, 255u8, a)
            } else {
                let a = (75.0 + t * 145.0).round() as u8; // 75..220
                (14u8, 16u8, 24u8, a)
            };
            set_swca_acrylic(window, true, color);
        }
    } else {
        #[cfg(target_os = "windows")]
        {
            let _ = window_vibrancy::clear_acrylic(window);
            set_swca_acrylic(window, false, (0, 0, 0, 0));
        }
        let bg = if is_light {
            Color(244, 246, 249, 255)
        } else {
            Color(14, 14, 17, 255)
        };
        let _ = window.set_background_color(Some(bg));
    }
}

#[tauri::command]
fn set_window_theme(app: AppHandle, theme: String, resolved: String) {
    let cfg = load_config_internal(&app);
    if let Some(window) = app.get_webview_window("main") {
        apply_window_appearance(
            &window,
            &theme,
            Some(&resolved),
            &cfg.appearance_style,
            cfg.frost_intensity,
        );
    }
}

#[tauri::command]
fn set_window_appearance(
    app: AppHandle,
    theme: String,
    resolved: String,
    appearance_style: String,
    frost_intensity: u32,
) {
    if let Some(window) = app.get_webview_window("main") {
        apply_window_appearance(
            &window,
            &theme,
            Some(&resolved),
            &appearance_style,
            frost_intensity,
        );
        ensure_main_window_icon(&app, &window);
    }
}

fn persist_main_window_geometry_now(app: &AppHandle) {
    let snapshot = WINDOW_SIZE_STATE.lock().ok().map(|g| *g);
    let Some((w, h, maximized)) = snapshot else {
        return;
    };
    if w.is_none() && h.is_none() && !maximized {
        return;
    }
    let mut cfg = load_config_internal(app);
    let mut changed = false;
    if let (Some(ww), Some(hh)) = (w, h) {
        if cfg.window_width != Some(ww) || cfg.window_height != Some(hh) {
            cfg.window_width = Some(ww);
            cfg.window_height = Some(hh);
            changed = true;
        }
    }
    if cfg.window_maximized != maximized {
        cfg.window_maximized = maximized;
        changed = true;
    }
    if changed {
        let _ = save_config_internal(app, &cfg);
    }
}

fn schedule_main_window_geometry_save(app: &AppHandle, window: &WebviewWindow) {
    if !MAIN_SHOWN_ONCE.load(Ordering::SeqCst) {
        return;
    }
    if !window.is_visible().unwrap_or(false) || window.is_minimized().unwrap_or(false) {
        return;
    }
    let is_max = window.is_maximized().unwrap_or(false);
    if let Ok(mut guard) = WINDOW_SIZE_STATE.lock() {
        guard.2 = is_max;
        if !is_max {
            if let Ok(size) = window.inner_size() {
                let scale = window.scale_factor().unwrap_or(1.0);
                let lw = (size.width as f64 / scale).round();
                let lh = (size.height as f64 / scale).round();
                if lw >= 900.0 && lh >= 600.0 {
                    guard.0 = Some(lw);
                    guard.1 = Some(lh);
                }
            }
        }
    }

    let gen = WINDOW_SAVE_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let app_clone = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(StdDuration::from_millis(400));
        if WINDOW_SAVE_GEN.load(Ordering::SeqCst) == gen {
            persist_main_window_geometry_now(&app_clone);
        }
    });
}

#[tauri::command]
fn save_config(app: AppHandle, mut config: AppConfig) -> Result<AppConfig, String> {
    // Preserve latest live main-window size so settings edits never overwrite recent resizes
    if let Ok(guard) = WINDOW_SIZE_STATE.lock() {
        if let (Some(w), Some(h)) = (guard.0, guard.1) {
            config.window_width = Some(w);
            config.window_height = Some(h);
        }
        config.window_maximized = guard.2;
    } else {
        let existing = load_config_internal(&app);
        config.window_width = existing.window_width;
        config.window_height = existing.window_height;
        config.window_maximized = existing.window_maximized;
    }
    save_config_internal(&app, &config)?;
    if let Some(window) = app.get_webview_window("main") {
        let resolved = if config.theme == "dark" || config.theme == "light" {
            Some(config.theme.as_str())
        } else {
            None
        };
        apply_window_appearance(
            &window,
            &config.theme,
            resolved,
            &config.appearance_style,
            config.frost_intensity,
        );
    }
    let _ = app.emit("config-updated", &config);
    Ok(config)
}

fn ensure_main_window_icon(app: &AppHandle, window: &WebviewWindow) {
    if let Some(icon) = app.default_window_icon().cloned() {
        let _ = window.set_icon(icon);
    }
}

fn show_main_internal(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        ensure_main_window_icon(app, &main);
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
}

fn close_floating_internal(app: &AppHandle) {
    if let Some(card) = app.get_webview_window("floating-card") {
        let _ = card.hide();
    }
    if let Some(floating) = app.get_webview_window("floating") {
        let _ = floating.hide();
    }
    let _ = app.emit("floating-visibility-changed", false);
}

fn is_floating_visible_internal(app: &AppHandle) -> bool {
    app.get_webview_window("floating")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false)
}

fn toggle_floating_internal(app: &AppHandle) -> Result<bool, String> {
    if is_floating_visible_internal(app) {
        close_floating_internal(app);
        Ok(false)
    } else {
        open_floating_internal(app)?;
        Ok(true)
    }
}

fn position_floating_card(pill: &WebviewWindow, card: &WebviewWindow) {
    let (Ok(pill_pos), Ok(pill_size), Ok(card_size)) = (
        pill.outer_position(),
        pill.outer_size(),
        card.outer_size(),
    ) else {
        return;
    };
    let monitor = pill
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| pill.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        return;
    };

    let work = monitor.work_area();
    let scale = monitor.scale_factor();
    let mon_left = work.position.x;
    let mon_top = work.position.y;
    let mon_right = mon_left + work.size.width as i32;
    let mon_bottom = mon_top + work.size.height as i32;

    let card_w = card_size.width as i32;
    let card_h = card_size.height as i32;
    let overlap = (16.0 * scale).round() as i32;

    let dock = get_floating_dock();
    let raw_x = match dock.as_str() {
        "right" => mon_right - card_w,
        "left" => mon_left,
        _ => pill_pos.x + (pill_size.width as i32 / 2) - (card_w / 2),
    };
    let card_x = raw_x.clamp(mon_left, (mon_right - card_w).max(mon_left));

    let below_y = pill_pos.y + pill_size.height as i32 - overlap;
    let above_y = pill_pos.y + overlap - card_h;
    let raw_y = if below_y + card_h <= mon_bottom {
        below_y
    } else if above_y >= mon_top {
        above_y
    } else {
        below_y
    };
    let card_y = raw_y.clamp(mon_top, (mon_bottom - card_h).max(mon_top));

    let _ = card.set_position(PhysicalPosition::new(card_x, card_y));
}

fn ensure_floating_hover_watcher(app: &AppHandle) {
    if FLOATING_WATCHER_STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let app_handle = app.clone();
    std::thread::spawn(move || {
        let mut expanded = false;
        let mut card_visible = false;
        let mut ignore_cursor = false;
        let mut leave_since: Option<Instant> = None;

        loop {
            std::thread::sleep(StdDuration::from_millis(40));

            let Some(win) = app_handle.get_webview_window("floating") else {
                continue;
            };
            let card_opt = app_handle.get_webview_window("floating-card");
            let visible = win.is_visible().unwrap_or(false);
            if !visible {
                expanded = false;
                leave_since = None;
                if card_visible {
                    if let Some(c) = &card_opt {
                        let _ = c.hide();
                    }
                    card_visible = false;
                }
                if ignore_cursor {
                    let _ = win.set_ignore_cursor_events(false);
                    ignore_cursor = false;
                }
                continue;
            }

            if FLOATING_DRAGGING.load(Ordering::SeqCst) {
                leave_since = None;
                if card_visible {
                    if let Some(c) = &card_opt {
                        let _ = c.hide();
                    }
                    card_visible = false;
                }
                if !expanded {
                    expanded = true;
                    let _ = win.emit("floating-hover-changed", true);
                }
                if ignore_cursor {
                    let _ = win.set_ignore_cursor_events(false);
                    ignore_cursor = false;
                }
                continue;
            }

            if win.is_minimized().unwrap_or(false) {
                let _ = win.unminimize();
                let _ = win.set_always_on_top(true);
                continue;
            }

            if FLOATING_CARD_RESIZING.load(Ordering::SeqCst) {
                // Safety auto-release if mouse button was released outside webview
                if !is_left_mouse_down() {
                    FLOATING_CARD_RESIZING.store(false, Ordering::SeqCst);
                } else {
                    leave_since = None;
                    continue;
                }
            }

            let in_reveal = is_floating_in_reveal();
            let pinned = FLOATING_CARD_PINNED.load(Ordering::SeqCst);
            let dock = get_floating_dock();

            let (Some((cx, cy)), Ok(pos), Ok(size)) =
                (get_cursor_pos(), win.outer_position(), win.outer_size())
            else {
                continue;
            };

            let scale = win.scale_factor().unwrap_or(1.0);
            let left = pos.x;
            let top = pos.y;
            let right = pos.x + size.width as i32;
            let bottom = pos.y + size.height as i32;
            let v_pad = (8.0 * scale).round() as i32;
            let peek_w = ((FLOATING_TUCKED_W + 4.0) * scale).round() as i32;

            let in_full = cx >= left
                && cx <= right
                && cy >= (top + v_pad)
                && cy <= (bottom - v_pad);
            let in_peek = if dock == "right" {
                cx >= (right - peek_w)
                    && cx <= right
                    && cy >= (top + v_pad)
                    && cy <= (bottom - v_pad)
            } else if dock == "left" {
                cx >= left
                    && cx <= (left + peek_w)
                    && cy >= (top + v_pad)
                    && cy <= (bottom - v_pad)
            } else {
                in_full
            };

            let in_card = if card_visible {
                if let Some(c) = &card_opt {
                    match (c.outer_position(), c.outer_size()) {
                        (Ok(cp), Ok(cs)) => {
                            let pad = (4.0 * scale).round() as i32;
                            cx >= (cp.x + pad)
                                && cx <= (cp.x + cs.width as i32 - pad)
                                && cy >= (cp.y + pad)
                                && cy <= (cp.y + cs.height as i32 - pad)
                        }
                        _ => false,
                    }
                } else {
                    false
                }
            } else {
                false
            };

            // Determine whether cursor actively entered the pill (triggers hover quota card)
            let pill_trigger = if expanded || dock == "none" || in_reveal {
                in_full
            } else {
                in_peek
            };

            if pill_trigger || in_card || pinned {
                leave_since = None;
                let keep_pill_open = pill_trigger || in_card || dock == "none" || in_reveal;
                if keep_pill_open {
                    if !expanded {
                        expanded = true;
                        let _ = win.emit("floating-hover-changed", true);
                    }
                    if ignore_cursor {
                        let _ = win.set_ignore_cursor_events(false);
                        ignore_cursor = false;
                    }
                } else if expanded {
                    expanded = false;
                    let _ = win.emit("floating-hover-changed", false);
                    if !ignore_cursor {
                        let _ = win.set_ignore_cursor_events(true);
                        ignore_cursor = true;
                    }
                }
                if !card_visible {
                    if let Some(c) = &card_opt {
                        position_floating_card(&win, c);
                        let _ = c.unminimize();
                        let _ = c.show();
                        let _ = c.set_always_on_top(false);
                        let _ = c.set_always_on_top(true);
                        let _ = c.emit("floating-card-opened", ());
                        card_visible = true;
                    }
                }
            } else {
                // Cursor is outside both pill and card
                if card_visible || (expanded && dock != "none" && !in_reveal) {
                    let since = *leave_since.get_or_insert_with(Instant::now);
                    let delay_ms = if card_visible { 260 } else { 180 };
                    if since.elapsed() >= StdDuration::from_millis(delay_ms) {
                        leave_since = None;
                        if card_visible {
                            if let Some(c) = &card_opt {
                                let _ = c.hide();
                            }
                            card_visible = false;
                        }
                        if dock != "none" && !in_reveal && expanded {
                            expanded = false;
                            let _ = win.emit("floating-hover-changed", false);
                            if !ignore_cursor {
                                let _ = win.set_ignore_cursor_events(true);
                                ignore_cursor = true;
                            }
                        }
                    }
                } else if dock == "none" || in_reveal {
                    leave_since = None;
                    if !expanded {
                        expanded = true;
                        let _ = win.emit("floating-hover-changed", true);
                    }
                    if ignore_cursor {
                        let _ = win.set_ignore_cursor_events(false);
                        ignore_cursor = false;
                    }
                } else if !ignore_cursor {
                    let _ = win.set_ignore_cursor_events(true);
                    ignore_cursor = true;
                }
            }
        }
    });
}

fn is_rect_visible_on_any_monitor(
    window: &WebviewWindow,
    pos: PhysicalPosition<i32>,
    size: tauri::PhysicalSize<u32>,
) -> bool {
    if pos.x <= -16000 || pos.y <= -16000 {
        return false;
    }
    let Ok(monitors) = window.available_monitors() else {
        return false;
    };
    let cx = pos.x + (size.width as i32 / 2);
    let cy = pos.y + (size.height as i32 / 2);
    monitors.iter().any(|m| {
        let w = m.work_area();
        cx >= w.position.x
            && cx <= w.position.x + w.size.width as i32
            && cy >= w.position.y
            && cy <= w.position.y + w.size.height as i32
    })
}

fn snap_floating_window(window: &WebviewWindow, auto_dock: bool) -> String {
    let Ok(pos) = window.outer_position() else {
        set_floating_dock("none");
        return "none".to_string();
    };
    let Ok(size) = window.outer_size() else {
        set_floating_dock("none");
        return "none".to_string();
    };
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        set_floating_dock("none");
        return "none".to_string();
    };

    let work = monitor.work_area();
    let mon_left = work.position.x;
    let mon_top = work.position.y;
    let mon_right = mon_left + work.size.width as i32;
    let mon_bottom = mon_top + work.size.height as i32;
    let win_w = size.width as i32;
    let win_h = size.height as i32;

    let clamped_y = pos
        .y
        .clamp(mon_top + 8, (mon_bottom - win_h - 8).max(mon_top + 8));

    if !auto_dock {
        let clamped_x = pos.x.clamp(mon_left, (mon_right - win_w).max(mon_left));
        if clamped_x != pos.x || clamped_y != pos.y {
            let _ = window.set_position(PhysicalPosition::new(clamped_x, clamped_y));
        }
        set_floating_dock("none");
        return "none".to_string();
    }

    let snap_threshold = (72.0 * monitor.scale_factor()) as i32;
    let dist_left = (pos.x - mon_left).abs();
    let dist_right = (mon_right - (pos.x + win_w)).abs();

    if pos.x <= mon_left + snap_threshold && dist_left <= dist_right {
        let _ = window.set_position(PhysicalPosition::new(mon_left, clamped_y));
        set_floating_dock("left");
        "left".to_string()
    } else if pos.x + win_w >= mon_right - snap_threshold {
        let _ = window.set_position(PhysicalPosition::new(mon_right - win_w, clamped_y));
        set_floating_dock("right");
        "right".to_string()
    } else {
        let clamped_x = pos.x.clamp(mon_left, (mon_right - win_w).max(mon_left));
        if clamped_x != pos.x || clamped_y != pos.y {
            let _ = window.set_position(PhysicalPosition::new(clamped_x, clamped_y));
        }
        set_floating_dock("none");
        "none".to_string()
    }
}

fn open_floating_internal(app: &AppHandle) -> Result<(), String> {
    let cfg = load_config_internal(app);
    let win = app
        .get_webview_window("floating")
        .ok_or_else(|| "悬浮窗未初始化".to_string())?;

    // Capture main's monitor before hiding main so floating always appears on the same screen
    let main_monitor = app
        .get_webview_window("main")
        .and_then(|m| m.current_monitor().ok().flatten());
    let preferred_monitor = main_monitor
        .clone()
        .or_else(|| win.current_monitor().ok().flatten())
        .or_else(|| win.primary_monitor().ok().flatten());

    // Always restore from minimized state (e.g. after Win+D) and show BEFORE computing final bounds
    let _ = win.unminimize();
    let _ = win.set_size(LogicalSize::new(FLOATING_EXPANDED_W, FLOATING_H));
    win.show().map_err(|e| e.to_string())?;

    let on_different_monitor_from_main = match (
        main_monitor.as_ref(),
        win.current_monitor().ok().flatten().as_ref(),
    ) {
        (Some(mm), Some(fm)) => mm.position() != fm.position(),
        (Some(_), None) => true,
        _ => false,
    };

    let needs_default_placement = !FLOATING_POSITIONED.swap(true, Ordering::SeqCst)
        || on_different_monitor_from_main
        || match (win.outer_position(), win.outer_size()) {
            (Ok(pos), Ok(size)) => !is_rect_visible_on_any_monitor(&win, pos, size),
            _ => true,
        };

    if needs_default_placement {
        if let Some(monitor) = preferred_monitor {
            let work = monitor.work_area();
            let scale = monitor.scale_factor();
            let phys_w = (FLOATING_EXPANDED_W * scale).round() as i32;
            let x = work.position.x + work.size.width as i32 - phys_w;
            let y = work.position.y + (work.size.height as i32 / 3);
            let _ = win.set_position(PhysicalPosition::new(x, y));
            let _ = win.set_size(LogicalSize::new(FLOATING_EXPANDED_W, FLOATING_H));
        }
    }

    let dock = snap_floating_window(&win, cfg.floating_auto_dock);

    // Toggle topmost to force Windows DWM to re-promote floating window to the top of Z-order
    let _ = win.set_always_on_top(false);
    let _ = win.set_always_on_top(true);

    // Keep fully expanded & visible for 1.8s so the user immediately sees where the floating pill is
    set_floating_reveal(1800);
    let _ = win.set_ignore_cursor_events(false);
    let _ = win.emit("floating-dock-changed", dock);
    let _ = win.emit("floating-hover-changed", true);
    let _ = win.emit("floating-opened", ());
    let _ = app.emit("floating-visibility-changed", true);
    ensure_floating_hover_watcher(app);

    Ok(())
}

#[tauri::command]
fn get_floating_visible(app: AppHandle) -> bool {
    is_floating_visible_internal(&app)
}

#[tauri::command]
async fn toggle_floating_mode(app: AppHandle) -> Result<bool, String> {
    toggle_floating_internal(&app)
}

#[tauri::command]
fn get_floating_state() -> (String, bool) {
    let dock = get_floating_dock();
    let expanded = dock == "none" || is_floating_in_reveal();
    (dock, expanded)
}

#[tauri::command]
fn set_floating_card_resizing(resizing: bool) {
    FLOATING_CARD_RESIZING.store(resizing, Ordering::SeqCst);
}

#[tauri::command]
fn get_floating_card_pinned() -> bool {
    FLOATING_CARD_PINNED.load(Ordering::SeqCst)
}

#[tauri::command]
fn set_floating_card_pinned(app: AppHandle, pinned: bool) -> bool {
    FLOATING_CARD_PINNED.store(pinned, Ordering::SeqCst);
    let _ = app.emit("floating-card-pinned-changed", pinned);
    if pinned {
        if let Some(card) = app.get_webview_window("floating-card") {
            if let Some(pill) = app.get_webview_window("floating") {
                position_floating_card(&pill, &card);
            }
            let _ = card.unminimize();
            let _ = card.show();
            let _ = card.set_always_on_top(true);
        }
    }
    pinned
}

#[tauri::command]
async fn resize_floating_card(app: AppHandle, height: f64) -> f64 {
    let Some(card) = app.get_webview_window("floating-card") else {
        return height.clamp(140.0, 900.0);
    };
    let pill = app.get_webview_window("floating");
    let monitor = pill
        .as_ref()
        .and_then(|p| p.current_monitor().ok().flatten())
        .or_else(|| card.current_monitor().ok().flatten())
        .or_else(|| card.primary_monitor().ok().flatten());
    let max_logical_h = monitor
        .map(|m| {
            let work_h = m.work_area().size.height as f64 / m.scale_factor();
            (work_h - 16.0).max(320.0)
        })
        .unwrap_or(900.0);

    let clamped = height.clamp(140.0, max_logical_h);
    let _ = card.set_size(LogicalSize::new(FLOATING_CARD_W, clamped));
    if card.is_visible().unwrap_or(false) {
        if let Some(ref p) = pill {
            position_floating_card(p, &card);
        }
    }
    max_logical_h
}

#[tauri::command]
fn get_cached_quotas() -> Option<QuotasPayload> {
    LAST_QUOTAS.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
async fn set_floating_expanded(app: AppHandle, expanded: bool) {
    if let Some(win) = app.get_webview_window("floating") {
        let dock = get_floating_dock();
        let _ = win.set_ignore_cursor_events(!expanded && dock != "none");
    }
}

#[tauri::command]
async fn enter_floating_mode(app: AppHandle) -> Result<(), String> {
    open_floating_internal(&app)
}

#[tauri::command]
async fn restore_main_window(app: AppHandle) {
    show_main_internal(&app);
}

#[tauri::command]
fn show_main_ready(app: AppHandle) {
    if START_IN_FLOATING.load(Ordering::SeqCst) {
        return;
    }
    if !MAIN_SHOWN_ONCE.swap(true, Ordering::SeqCst) {
        if let Some(main) = app.get_webview_window("main") {
            let cfg = load_config_internal(&app);
            ensure_main_window_icon(&app, &main);
            let _ = main.show();
            if cfg.window_maximized {
                let _ = main.maximize();
            }
            let _ = main.set_focus();
        }
    }
}

#[tauri::command]
async fn start_floating_drag(app: AppHandle) -> Result<(), String> {
    let Some(win) = app.get_webview_window("floating") else {
        return Ok(());
    };
    if let Some(card) = app.get_webview_window("floating-card") {
        let _ = card.hide();
    }
    FLOATING_DRAGGING.store(true, Ordering::SeqCst);
    set_floating_dock("none");
    let _ = win.set_ignore_cursor_events(false);
    let _ = win.emit("floating-dock-changed", "none");
    let _ = win.emit("floating-hover-changed", true);
    let _ = win.start_dragging();

    let app_clone = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(StdDuration::from_millis(60));
        let deadline = Instant::now() + StdDuration::from_secs(30);
        while is_left_mouse_down() && Instant::now() < deadline {
            std::thread::sleep(StdDuration::from_millis(25));
        }
        std::thread::sleep(StdDuration::from_millis(30));
        if let Some(w) = app_clone.get_webview_window("floating") {
            let cfg = load_config_internal(&app_clone);
            let dock = snap_floating_window(&w, cfg.floating_auto_dock);
            let _ = w.emit("floating-dock-changed", dock);
            if FLOATING_CARD_PINNED.load(Ordering::SeqCst) {
                if let Some(card) = app_clone.get_webview_window("floating-card") {
                    position_floating_card(&w, &card);
                    let _ = card.show();
                    let _ = card.set_always_on_top(true);
                }
            }
        }
        FLOATING_DRAGGING.store(false, Ordering::SeqCst);
    });

    Ok(())
}

#[tauri::command]
async fn window_start_drag(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.start_dragging();
    }
}

#[tauri::command]
async fn window_minimize(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.minimize();
    }
}

#[tauri::command]
async fn window_toggle_maximize(app: AppHandle) -> bool {
    if let Some(win) = app.get_webview_window("main") {
        let is_max = win.is_maximized().unwrap_or(false);
        if is_max {
            let _ = win.unmaximize();
            return false;
        } else {
            let _ = win.maximize();
            return true;
        }
    }
    false
}

#[tauri::command]
fn window_is_maximized(app: AppHandle) -> bool {
    app.get_webview_window("main")
        .and_then(|w| w.is_maximized().ok())
        .unwrap_or(false)
}

#[tauri::command]
fn request_close_main(app: AppHandle) {
    persist_main_window_geometry_now(&app);
    let cfg = load_config_internal(&app);
    match cfg.close_behavior.as_str() {
        "exit" => {
            app.exit(0);
        }
        "minimize" => {
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.hide();
            }
        }
        _ => {
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.emit("close-requested", ());
            }
        }
    }
}

#[tauri::command]
fn handle_close_action(app: AppHandle, action: String, remember: bool) -> Result<(), String> {
    persist_main_window_geometry_now(&app);
    if remember {
        let mut cfg = load_config_internal(&app);
        cfg.close_behavior = if action == "exit" {
            "exit".to_string()
        } else {
            "minimize".to_string()
        };
        save_config_internal(&app, &cfg)?;
        let _ = app.emit("config-updated", &cfg);
    }

    if action == "exit" {
        app.exit(0);
    } else if let Some(main) = app.get_webview_window("main") {
        let _ = main.hide();
    }
    Ok(())
}

#[tauri::command]
fn reset_platform_path(app: AppHandle, platform_id: String) -> Result<AppConfig, String> {
    let mut cfg = load_config_internal(&app);
    if let Some(p) = cfg.platforms.iter_mut().find(|p| p.id == platform_id) {
        p.path = p.default_path.clone();
    }
    save_config_internal(&app, &cfg)?;
    Ok(cfg)
}

#[tauri::command]
fn probe_path(path: String) -> bool {
    Path::new(&path).exists()
}

#[tauri::command]
async fn fetch_quotas(app: AppHandle) -> Result<QuotasPayload, String> {
    let app_clone = app.clone();
    let payload = tauri::async_runtime::spawn_blocking(move || {
        let cfg = load_config_internal(&app_clone);
        quotas::fetch_all_quotas(&cfg)
    })
    .await
    .map_err(|e| e.to_string())?;

    if let Ok(mut guard) = LAST_QUOTAS.lock() {
        *guard = Some(payload.clone());
    }
    let _ = app.emit("quotas-updated", &payload);
    Ok(payload)
}

#[tauri::command]
async fn scan_dashboard(app: AppHandle, force_rebuild: bool) -> Result<DashboardPayload, String> {
    tauri::async_runtime::spawn_blocking(move || scan_dashboard_blocking(&app, force_rebuild))
        .await
        .map_err(|e| e.to_string())?
}

fn scan_dashboard_blocking(app: &AppHandle, force_rebuild: bool) -> Result<DashboardPayload, String> {
    let started = Instant::now();
    let cfg = load_config_internal(app);
    let cache_path = cache_file_path(app);
    let mut cache = if force_rebuild {
        FileCache::default()
    } else {
        FileCache::load(&cache_path)
    };

    let today = Local::now().date_naive();
    let today_str = today.format("%Y-%m-%d").to_string();
    let seven_days_ago = today - Duration::days(6);
    let month_prefix = today.format("%Y-%m-").to_string();

    let mut platforms_out: Vec<PlatformSummary> = Vec::new();
    let mut daily_out: Vec<DailyPlatformRow> = Vec::new();
    let mut models_out: Vec<ModelUsageRow> = Vec::new();
    let mut years_set: BTreeSet<i32> = BTreeSet::new();
    years_set.insert(today.year());

    for pcfg in &cfg.platforms {
        let path_exists = Path::new(&pcfg.path).exists();
        if !pcfg.enabled {
            platforms_out.push(PlatformSummary {
                id: pcfg.id.clone(),
                name: pcfg.name.clone(),
                enabled: false,
                path: pcfg.path.clone(),
                path_exists,
                accent_color: pcfg.accent_color.clone(),
                files_scanned: 0,
                total: TokenCounts::default(),
                today_tokens: 0,
                last_7d_tokens: 0,
                this_month_tokens: 0,
                last_active_date: None,
                error: None,
            });
            continue;
        }

        let (files_scanned, agg, error): (usize, FileAggregate, Option<String>) =
            match pcfg.id.as_str() {
                "codex" => {
                    let r = scan_codex(pcfg, &mut cache, force_rebuild);
                    (r.files_scanned, r.aggregate, r.error)
                }
                "antigravity" => {
                    let r = scan_antigravity(pcfg, &mut cache, force_rebuild);
                    (r.files_scanned, r.aggregate, r.error)
                }
                "workbuddy" => {
                    let r = scan_workbuddy(pcfg, &mut cache, force_rebuild);
                    (r.files_scanned, r.aggregate, r.error)
                }
                "deepseek_harness" => {
                    let r = scan_deepseek_harness(pcfg);
                    (r.files_scanned, r.aggregate, r.error)
                }
                _ => (0, FileAggregate::default(), Some("暂不支持该平台".to_string())),
            };

        let mut total = TokenCounts::default();
        let mut today_tokens = 0u64;
        let mut last_7d_tokens = 0u64;
        let mut this_month_tokens = 0u64;
        let mut last_active_date: Option<String> = None;

        for (date, counts) in agg.by_date {
            total.merge(&counts);
            if date == today_str {
                today_tokens = today_tokens.saturating_add(counts.total_tokens);
            }
            if date.starts_with(&month_prefix) {
                this_month_tokens = this_month_tokens.saturating_add(counts.total_tokens);
            }
            if let Ok(nd) = NaiveDate::parse_from_str(&date, "%Y-%m-%d") {
                years_set.insert(nd.year());
                if nd >= seven_days_ago && nd <= today {
                    last_7d_tokens = last_7d_tokens.saturating_add(counts.total_tokens);
                }
            }
            if last_active_date
                .as_ref()
                .map(|cur| date > *cur)
                .unwrap_or(true)
            {
                last_active_date = Some(date.clone());
            }

            daily_out.push(DailyPlatformRow {
                date,
                platform: pcfg.id.clone(),
                input_tokens: counts.input_tokens,
                cache_read_tokens: counts.cache_read_tokens,
                output_tokens: counts.output_tokens,
                total_tokens: counts.total_tokens,
                turns: counts.turns,
            });
        }

        for (model, counts) in agg.by_model {
            models_out.push(ModelUsageRow {
                platform: pcfg.id.clone(),
                model,
                input_tokens: counts.input_tokens,
                cache_read_tokens: counts.cache_read_tokens,
                output_tokens: counts.output_tokens,
                total_tokens: counts.total_tokens,
                turns: counts.turns,
            });
        }

        platforms_out.push(PlatformSummary {
            id: pcfg.id.clone(),
            name: pcfg.name.clone(),
            enabled: true,
            path: pcfg.path.clone(),
            path_exists,
            accent_color: pcfg.accent_color.clone(),
            files_scanned,
            total,
            today_tokens,
            last_7d_tokens,
            this_month_tokens,
            last_active_date,
            error,
        });
    }

    cache.save(&cache_path);

    daily_out.sort_by(|a, b| a.date.cmp(&b.date).then_with(|| a.platform.cmp(&b.platform)));
    models_out.sort_by(|a, b| b.total_tokens.cmp(&a.total_tokens));

    let mut available_years: Vec<i32> = years_set.into_iter().collect();
    available_years.sort_by(|a, b| b.cmp(a));

    Ok(DashboardPayload {
        generated_at: Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
        scan_duration_ms: started.elapsed().as_millis() as u64,
        available_years,
        platforms: platforms_out,
        daily: daily_out,
        models: models_out,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Enforce single instance: if another instance is already running, wake it up and exit immediately.
    let Some(_single_instance_guard) = acquire_single_instance_or_wakeup() else {
        return;
    };
    let wakeup_event = _single_instance_guard.wakeup_event;

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            start_single_instance_wakeup_listener(app.handle(), wakeup_event);

            let cfg = load_config_internal(app.handle());
            if let Ok(mut guard) = WINDOW_SIZE_STATE.lock() {
                *guard = (cfg.window_width, cfg.window_height, cfg.window_maximized);
            }
            if let Some(window) = app.get_webview_window("main") {
                if let (Some(w), Some(h)) = (cfg.window_width, cfg.window_height) {
                    let (max_w, max_h) = window
                        .current_monitor()
                        .ok()
                        .flatten()
                        .or_else(|| window.primary_monitor().ok().flatten())
                        .map(|m| {
                            let scale = m.scale_factor();
                            let wa = m.work_area();
                            (
                                (wa.size.width as f64 / scale).max(920.0),
                                (wa.size.height as f64 / scale).max(640.0),
                            )
                        })
                        .unwrap_or((1920.0, 1080.0));
                    let rw = w.clamp(920.0, max_w);
                    let rh = h.clamp(640.0, max_h);
                    let _ = window.set_size(LogicalSize::new(rw, rh));
                    let _ = window.center();
                }
                ensure_main_window_icon(app.handle(), &window);
                apply_win11_rounded_corners(&window);
                apply_window_appearance(
                    &window,
                    &cfg.theme,
                    None,
                    &cfg.appearance_style,
                    cfg.frost_intensity,
                );
            }

            // Build Windows system tray so "minimize" & floating mode are always reachable
            let show_item = MenuItem::with_id(app, "show_main", "打开主看板", true, None::<&str>)?;
            let float_item =
                MenuItem::with_id(app, "toggle_floating", "切换悬浮球", true, None::<&str>)?;
            let quit_item =
                MenuItem::with_id(app, "quit_app", "退出 TokenPulse", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &float_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .menu(&menu)
                .tooltip("TokenPulse — AI Token 消耗看板")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show_main" => show_main_internal(app),
                    "toggle_floating" => {
                        let _ = toggle_floating_internal(app);
                    }
                    "quit_app" => {
                        persist_main_window_geometry_now(app);
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_internal(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _ = tray_builder.build(app);

            if std::env::args().any(|a| a == "--floating") {
                START_IN_FLOATING.store(true, Ordering::SeqCst);
                let _ = open_floating_internal(app.handle());
            } else {
                // Fallback reveal after 900ms in case frontend ready signal is delayed
                let app_fallback = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(StdDuration::from_millis(900));
                    if !START_IN_FLOATING.load(Ordering::SeqCst)
                        && !MAIN_SHOWN_ONCE.swap(true, Ordering::SeqCst)
                    {
                        let app_ui = app_fallback.clone();
                        let _ = app_fallback.run_on_main_thread(move || {
                            if let Some(main) = app_ui.get_webview_window("main") {
                                let cfg_fb = load_config_internal(&app_ui);
                                ensure_main_window_icon(&app_ui, &main);
                                let _ = main.show();
                                if cfg_fb.window_maximized {
                                    let _ = main.maximize();
                                }
                                let _ = main.set_focus();
                            }
                        });
                    }
                });
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            match event {
                WindowEvent::Resized(_) if window.label() == "main" => {
                    if let Some(main) = window.app_handle().get_webview_window("main") {
                        schedule_main_window_geometry_save(window.app_handle(), &main);
                    }
                }
                WindowEvent::CloseRequested { api, .. } => {
                    if window.label() == "floating" {
                        api.prevent_close();
                        close_floating_internal(window.app_handle());
                    } else if window.label() == "floating-card" {
                        api.prevent_close();
                        let _ = window.hide();
                    } else if window.label() == "main" {
                        persist_main_window_geometry_now(window.app_handle());
                        let cfg = load_config_internal(window.app_handle());
                        match cfg.close_behavior.as_str() {
                            "exit" => {
                                window.app_handle().exit(0);
                            }
                            "minimize" => {
                                api.prevent_close();
                                let _ = window.hide();
                            }
                            _ => {
                                api.prevent_close();
                                let _ = window.emit("close-requested", ());
                            }
                        }
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_config,
            set_window_theme,
            set_window_appearance,
            enter_floating_mode,
            toggle_floating_mode,
            get_floating_visible,
            restore_main_window,
            show_main_ready,
            get_floating_state,
            set_floating_card_resizing,
            get_floating_card_pinned,
            set_floating_card_pinned,
            resize_floating_card,
            get_cached_quotas,
            set_floating_expanded,
            start_floating_drag,
            window_start_drag,
            window_minimize,
            window_toggle_maximize,
            window_is_maximized,
            request_close_main,
            handle_close_action,
            reset_platform_path,
            probe_path,
            scan_dashboard,
            fetch_quotas
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::PlatformConfig;

    fn make_cfg(id: &str, path: &Path) -> PlatformConfig {
        PlatformConfig {
            id: id.to_string(),
            name: id.to_string(),
            enabled: true,
            path: path.to_string_lossy().to_string(),
            default_path: path.to_string_lossy().to_string(),
            include_sqlite_history: false,
            accent_color: "#3b82f6".to_string(),
            description: String::new(),
        }
    }

    #[test]
    fn test_codex_parser_delta_and_dedup() {
        let dir = std::env::temp_dir().join("tokenpulse_test_codex");
        let _ = fs::remove_dir_all(&dir);
        let sess = dir.join("sessions").join("2026").join("12").join("16");
        fs::create_dir_all(&sess).unwrap();
        let file = sess.join("rollout-test.jsonl");
        let content = concat!(
            "{\"timestamp\":\"2026-12-16T03:43:20.000Z\",\"type\":\"event_msg\",\"payload\":{\"type\":\"thread_settings_applied\",\"thread_settings\":{\"model\":\"gpt-6.3-astra\"}}}\n",
            "{\"timestamp\":\"2026-12-16T03:43:34.891Z\",\"type\":\"event_msg\",\"payload\":{\"type\":\"token_count\",\"info\":{\"total_token_usage\":{\"input_tokens\":19776,\"cached_input_tokens\":11264,\"output_tokens\":162,\"total_tokens\":19938},\"last_token_usage\":{\"input_tokens\":19776,\"cached_input_tokens\":11264,\"output_tokens\":162,\"total_tokens\":19938}}}}\n",
            "{\"timestamp\":\"2026-12-16T03:43:35.000Z\",\"type\":\"event_msg\",\"payload\":{\"type\":\"token_count\",\"info\":{\"total_token_usage\":{\"input_tokens\":19776,\"cached_input_tokens\":11264,\"output_tokens\":162,\"total_tokens\":19938},\"last_token_usage\":{\"input_tokens\":19776,\"cached_input_tokens\":11264,\"output_tokens\":162,\"total_tokens\":19938}}}}\n",
            "{\"timestamp\":\"2026-12-16T03:43:50.446Z\",\"type\":\"event_msg\",\"payload\":{\"type\":\"token_count\",\"info\":{\"total_token_usage\":{\"input_tokens\":40564,\"cached_input_tokens\":31037,\"output_tokens\":363,\"total_tokens\":40927},\"last_token_usage\":{\"input_tokens\":20788,\"cached_input_tokens\":19773,\"output_tokens\":201,\"total_tokens\":20989}}}}\n"
        );
        fs::write(&file, content).unwrap();

        let mut cache = FileCache::default();
        let res = scan_codex(&make_cfg("codex", &dir), &mut cache, true);
        let day = res.aggregate.by_date.get("2026-12-16").unwrap();
        assert_eq!(day.turns, 2);
        assert_eq!(day.cache_read_tokens, 31037);
        assert_eq!(day.input_tokens, 40564 - 31037);
        assert_eq!(day.output_tokens, 363);
        assert_eq!(day.total_tokens, 40927);
        assert!(res.aggregate.by_model.contains_key("gpt-6.3-astra"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_antigravity_parser() {
        let dir = std::env::temp_dir().join("tokenpulse_test_ag");
        let _ = fs::remove_dir_all(&dir);
        let logs = dir.join("conv1").join(".system_generated").join("logs");
        fs::create_dir_all(&logs).unwrap();
        let file = logs.join("transcript.jsonl");
        let content = concat!(
            "{\"step_index\":1,\"source\":\"MODEL\",\"type\":\"PLANNER_RESPONSE\",\"created_at\":\"2026-12-05T11:20:11Z\",\"model\":\"gemini-4-neon-high\",\"input_tokens\":15165,\"cache_read_tokens\":0,\"output_tokens\":237}\n",
            "{\"step_index\":3,\"source\":\"MODEL\",\"type\":\"PLANNER_RESPONSE\",\"created_at\":\"2026-12-05T11:20:26Z\",\"model\":\"gemini-4-neon-high\",\"input_tokens\":2863,\"cache_read_tokens\":13108,\"output_tokens\":184}\n"
        );
        fs::write(&file, content).unwrap();

        let mut cache = FileCache::default();
        let res = scan_antigravity(&make_cfg("antigravity", &dir), &mut cache, true);
        let day = res.aggregate.by_date.get("2026-12-05").unwrap();
        assert_eq!(day.turns, 2);
        assert_eq!(day.input_tokens, 15165 + 2863);
        assert_eq!(day.cache_read_tokens, 13108);
        assert_eq!(day.output_tokens, 237 + 184);
        assert_eq!(day.total_tokens, 15165 + 2863 + 13108 + 237 + 184);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_workbuddy_parser_dedup() {
        let dir = std::env::temp_dir().join("tokenpulse_test_wb");
        let _ = fs::remove_dir_all(&dir);
        let proj = dir.join("projects").join("demo");
        fs::create_dir_all(&proj).unwrap();
        let file = proj.join("session.jsonl");
        // Duplicate messageId should be counted only once
        let content = concat!(
            "{\"id\":\"1\",\"timestamp\":1777869231324,\"type\":\"function_call\",\"providerData\":{\"messageId\":\"m1\",\"model\":\"hy3-preview\",\"rawUsage\":{\"prompt_tokens\":18021,\"completion_tokens\":25,\"total_tokens\":18046,\"prompt_tokens_details\":{\"cached_tokens\":15552}}}}\n",
            "{\"id\":\"2\",\"timestamp\":1777869231325,\"type\":\"function_call\",\"providerData\":{\"messageId\":\"m1\",\"model\":\"hy3-preview\",\"rawUsage\":{\"prompt_tokens\":18021,\"completion_tokens\":25,\"total_tokens\":18046,\"prompt_tokens_details\":{\"cached_tokens\":15552}}}}\n"
        );
        fs::write(&file, content).unwrap();

        let mut cache = FileCache::default();
        let res = scan_workbuddy(&make_cfg("workbuddy", &dir), &mut cache, true);
        let total: u64 = res.aggregate.by_date.values().map(|v| v.total_tokens).sum();
        let turns: u64 = res.aggregate.by_date.values().map(|v| v.turns).sum();
        assert_eq!(turns, 1);
        assert_eq!(total, 18046);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_deepseek_harness_parser() {
        let dir = std::env::temp_dir().join("tokenpulse_test_dsh");
        let _ = fs::remove_dir_all(&dir);
        let cm = dir.join("storages").join("cost-meter");
        fs::create_dir_all(&cm).unwrap();
        let ledger = cm.join("ledger.json");
        let content = r#"{
            "version": 1,
            "days": {
                "2026-08-15": {
                    "date": "2026-08-15",
                    "input": 563933,
                    "output": 216459,
                    "cacheRead": 44256768,
                    "cacheWrite": 0,
                    "calls": 215,
                    "byProviderModel": {
                        "deepseek-official:deepseek-v4-pro": {
                            "input": 563933,
                            "output": 216459,
                            "cacheRead": 44256768,
                            "cacheWrite": 0,
                            "calls": 215
                        }
                    }
                }
            },
            "usageCursors": {}
        }"#;
        fs::write(&ledger, content).unwrap();

        let res = scan_deepseek_harness(&make_cfg("deepseek_harness", &dir));
        let day = res.aggregate.by_date.get("2026-08-15").unwrap();
        assert_eq!(day.input_tokens, 563933);
        assert_eq!(day.cache_read_tokens, 44256768);
        assert_eq!(day.output_tokens, 216459);
        assert_eq!(day.turns, 215);
        assert!(res.aggregate.by_model.contains_key("deepseek-v4-pro"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_codex_quota_parser() {
        let dir = std::env::temp_dir().join("tokenpulse_test_codex_quota");
        let _ = fs::remove_dir_all(&dir);
        let sess = dir.join("sessions").join("2026").join("12").join("22");
        fs::create_dir_all(&sess).unwrap();
        let file = sess.join("rollout-quota.jsonl");
        let future_ts = chrono::Utc::now().timestamp() + 4 * 86_400 + 3_600;
        let past_ts = chrono::Utc::now().timestamp() - 3_600;
        let content = format!(
            "{{\"timestamp\":\"2026-12-22T02:00:00Z\",\"type\":\"event_msg\",\"payload\":{{\"type\":\"token_count\",\"rate_limits\":{{\"primary\":{{\"used_percent\":85.0,\"window_minutes\":300,\"resets_at\":{past_ts}}},\"secondary\":{{\"used_percent\":42.0,\"window_minutes\":10080,\"resets_at\":{future_ts}}},\"credits\":{{\"has_credits\":false,\"unlimited\":false,\"balance\":\"0\"}},\"plan_type\":\"plus\"}}}}}}\n"
        );
        fs::write(&file, content).unwrap();

        let mut app_cfg = AppConfig::default_with_home();
        app_cfg.platforms = vec![make_cfg("codex", &dir)];
        let payload = quotas::fetch_all_quotas(&app_cfg);
        assert_eq!(payload.platforms.len(), 1);
        let card = &payload.platforms[0];
        assert_eq!(card.plan_badge, "Plus 套餐");
        assert_eq!(card.windows.len(), 2);
        // Primary expired -> auto-reset to 100%
        assert_eq!(card.windows[0].remaining_percent, Some(100.0));
        assert_eq!(card.windows[0].display_value, "剩余 100%");
        // Secondary active -> 100 - 42 = 58%
        assert_eq!(card.windows[1].remaining_percent, Some(58.0));
        assert_eq!(card.windows[1].display_value, "剩余 58%");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    #[ignore]
    fn test_scan_local_machine_smoke() {
        let cfg = AppConfig::default_with_home();
        let mut cache = FileCache::default();
        let started = Instant::now();
        for p in &cfg.platforms {
            let t0 = Instant::now();
            match p.id.as_str() {
                "codex" => {
                    let r = scan_codex(p, &mut cache, true);
                    let total: u64 = r.aggregate.by_date.values().map(|v| v.total_tokens).sum();
                    let mut months: std::collections::BTreeMap<String, (usize, u64)> =
                        std::collections::BTreeMap::new();
                    for (d, c) in &r.aggregate.by_date {
                        let ym = d.chars().take(7).collect::<String>();
                        let e = months.entry(ym).or_default();
                        e.0 += 1;
                        e.1 += c.total_tokens;
                    }
                    println!(
                        "[Codex] files={} days={} models={} total={} elapsed={}ms err={:?}",
                        r.files_scanned,
                        r.aggregate.by_date.len(),
                        r.aggregate.by_model.len(),
                        total,
                        t0.elapsed().as_millis(),
                        r.error
                    );
                    for (ym, (dc, tok)) in months {
                        println!("  Codex {ym}: {dc} active days, {tok} tokens");
                    }
                }
                "antigravity" => {
                    let r = scan_antigravity(p, &mut cache, true);
                    let total: u64 = r.aggregate.by_date.values().map(|v| v.total_tokens).sum();
                    println!(
                        "[Antigravity] files={} days={} models={} total={} elapsed={}ms err={:?}",
                        r.files_scanned,
                        r.aggregate.by_date.len(),
                        r.aggregate.by_model.len(),
                        total,
                        t0.elapsed().as_millis(),
                        r.error
                    );
                }
                "workbuddy" => {
                    let r = scan_workbuddy(p, &mut cache, true);
                    let total: u64 = r.aggregate.by_date.values().map(|v| v.total_tokens).sum();
                    println!(
                        "[WorkBuddy] files={} days={} models={} total={} elapsed={}ms err={:?}",
                        r.files_scanned,
                        r.aggregate.by_date.len(),
                        r.aggregate.by_model.len(),
                        total,
                        t0.elapsed().as_millis(),
                        r.error
                    );
                }
                "deepseek_harness" => {
                    let r = scan_deepseek_harness(p);
                    let total: u64 = r.aggregate.by_date.values().map(|v| v.total_tokens).sum();
                    println!(
                        "[DeepSeek Harness] files={} days={} models={} total={} elapsed={}ms err={:?}",
                        r.files_scanned,
                        r.aggregate.by_date.len(),
                        r.aggregate.by_model.len(),
                        total,
                        t0.elapsed().as_millis(),
                        r.error
                    );
                }
                _ => {}
            }
        }
        println!("Total cold scan: {}ms", started.elapsed().as_millis());

        let q = quotas::fetch_all_quotas(&cfg);
        println!("--- Quotas ({}ms) ---", q.fetch_duration_ms);
        for card in &q.platforms {
            println!(
                "[Quota: {}] plan={} source={} updated={:?}",
                card.name, card.plan_badge, card.source_label, card.updated_at
            );
            for w in &card.windows {
                println!(
                    "  - [{:?}] {} => {} ({}) pct={:?} status={}",
                    w.group, w.label, w.display_value, w.sub_label, w.remaining_percent, w.status
                );
            }
            for e in &card.extras {
                println!("  * {}: {}", e.label, e.value);
            }
            if let Some(n) = &card.note {
                println!("  ! note: {}", n);
            }
        }
    }
}
