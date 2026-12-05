use crate::config::AppConfig;
use crate::mouse_hook::{self, HotkeyAction};
use crate::window_mgr::{self, AppState};
use serde::Serialize;
use std::collections::HashMap;
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyBindResult {
    pub action: String,
    pub binding: String,
    pub ok: bool,
    pub error: Option<String>,
}

/// Normalizes a shortcut string for internal duplicate detection (case-insensitive, unified modifiers).
pub fn normalize_shortcut_key(raw: &str) -> String {
    let mut mods: Vec<&'static str> = Vec::new();
    let mut main_key = String::new();

    for part in raw.split('+').map(|s| s.trim()).filter(|s| !s.is_empty()) {
        match part.to_ascii_lowercase().as_str() {
            "ctrl" | "control" | "commandorcontrol" => {
                if !mods.contains(&"ctrl") {
                    mods.push("ctrl");
                }
            }
            "alt" | "option" => {
                if !mods.contains(&"alt") {
                    mods.push("alt");
                }
            }
            "shift" => {
                if !mods.contains(&"shift") {
                    mods.push("shift");
                }
            }
            "super" | "meta" | "win" | "cmd" | "command" => {
                if !mods.contains(&"super") {
                    mods.push("super");
                }
            }
            other => {
                main_key = other.to_string();
            }
        }
    }

    mods.sort_unstable();
    if !main_key.is_empty() {
        mods.push("");
    }
    let mut out = mods
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("+");
    if !main_key.is_empty() {
        if !out.is_empty() {
            out.push('+');
        }
        out.push_str(&main_key);
    }
    out
}

fn action_display_name(action: &str) -> &'static str {
    match action {
        "togglePopup" => "打开 / 收起 AI 输入框",
        "mouseToggle" => "鼠标侧键",
        "captureRegion" => "区域截图 / 标注贴图",
        "captureWindow" => "截取当前窗口提问",
        "pinClipboard" => "贴剪贴板图片到桌面",
        _ => "其他功能",
    }
}

pub fn apply_all_hotkeys(app: &AppHandle, cfg: &AppConfig) -> Vec<HotkeyBindResult> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    let mut mouse_bindings = Vec::new();
    let mut results = Vec::new();
    let mut claimed_keys: HashMap<String, &'static str> = HashMap::new();

    let mut items: Vec<(&'static str, HotkeyAction, &str)> = Vec::new();
    if cfg.enable_ai {
        items.push((
            "togglePopup",
            HotkeyAction::TogglePopup,
            cfg.hotkeys.toggle_popup.as_str(),
        ));
        items.push((
            "mouseToggle",
            HotkeyAction::TogglePopup,
            cfg.hotkeys.mouse_toggle.as_str(),
        ));
    }
    items.push((
        "captureRegion",
        HotkeyAction::CaptureRegion,
        cfg.hotkeys.capture_region.as_str(),
    ));
    items.push((
        "pinClipboard",
        HotkeyAction::PinClipboard,
        cfg.hotkeys.pin_clipboard.as_str(),
    ));
    if cfg.enable_ai {
        items.push((
            "captureWindow",
            HotkeyAction::CaptureWindow,
            cfg.hotkeys.capture_window.as_str(),
        ));
    }

    for (name, action, raw) in items {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            results.push(HotkeyBindResult {
                action: name.to_string(),
                binding: String::new(),
                ok: true,
                error: None,
            });
            continue;
        }

        if let Some(mb) = mouse_hook::parse_mouse_binding(trimmed) {
            mouse_bindings.push((mb, action));
            results.push(HotkeyBindResult {
                action: name.to_string(),
                binding: trimmed.to_string(),
                ok: true,
                error: None,
            });
            continue;
        }

        let norm = normalize_shortcut_key(trimmed);
        if let Some(&existing_action) = claimed_keys.get(&norm) {
            results.push(HotkeyBindResult {
                action: name.to_string(),
                binding: trimmed.to_string(),
                ok: false,
                error: Some(format!(
                    "与「{}」快捷键重复，请修改其中一个",
                    action_display_name(existing_action)
                )),
            });
            continue;
        }

        let app_clone = app.clone();
        match gs.on_shortcut(trimmed, move |_app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                dispatch_action(&app_clone, action);
            }
        }) {
            Ok(_) => {
                claimed_keys.insert(norm, name);
                results.push(HotkeyBindResult {
                    action: name.to_string(),
                    binding: trimmed.to_string(),
                    ok: true,
                    error: None,
                });
            }
            Err(e) => {
                let hint = if norm.contains("super") {
                    format!(
                        "已被 Windows 系统（如自带截图工具）占用，可关闭系统占用或点击「自动换可用键」({e})"
                    )
                } else {
                    format!(
                        "已被其他软件（如 QQ / 微信 / 系统截图）占用或无效 ({e})"
                    )
                };
                results.push(HotkeyBindResult {
                    action: name.to_string(),
                    binding: trimmed.to_string(),
                    ok: false,
                    error: Some(hint),
                });
            }
        }
    }

    mouse_hook::update_hook_config(
        mouse_bindings,
        cfg.mouse_priority.passthrough_fullscreen,
        &cfg.mouse_priority.blacklist_processes,
        &cfg.mouse_priority.disabled_processes,
        cfg.ui.clipboard_image_freshness_secs,
    );

    *app.state::<AppState>().hotkey_status.lock() = results.clone();
    results
}

pub fn get_hotkey_status(app: &AppHandle) -> Vec<HotkeyBindResult> {
    app.state::<AppState>().hotkey_status.lock().clone()
}

/// Probes a curated fallback list for `action` against live OS shortcut registration and returns
/// the first available conflict-free shortcut without disturbing existing bindings.
pub fn suggest_available_hotkey(app: &AppHandle, action: &str) -> Option<String> {
    let cfg = app.state::<AppState>().config.lock().clone();
    let other_claimed: Vec<String> = [
        ("togglePopup", cfg.hotkeys.toggle_popup.as_str()),
        ("captureRegion", cfg.hotkeys.capture_region.as_str()),
        ("captureWindow", cfg.hotkeys.capture_window.as_str()),
        ("pinClipboard", cfg.hotkeys.pin_clipboard.as_str()),
    ]
    .into_iter()
    .filter(|(k, v)| *k != action && !v.trim().is_empty())
    .map(|(_, v)| normalize_shortcut_key(v))
    .collect();

    let candidates: &[&str] = match action {
        "captureRegion" => &[
            "Alt+A",
            "Ctrl+Alt+A",
            "Ctrl+Shift+S",
            "PrintScreen",
            "F1",
            "Alt+Q",
            "Ctrl+Shift+A",
            "Alt+Shift+A",
            "F2",
        ],
        "pinClipboard" => &[
            "Alt+T",
            "Ctrl+Alt+T",
            "Ctrl+Shift+T",
            "F3",
            "Alt+P",
            "Alt+Shift+T",
            "F4",
        ],
        "captureWindow" => &["Alt+S", "Ctrl+Alt+S", "Alt+W", "Ctrl+Shift+S", "Alt+Shift+S"],
        "togglePopup" => &[
            "Alt+Space",
            "Ctrl+Alt+Space",
            "Alt+Z",
            "Ctrl+Shift+Space",
            "Alt+X",
        ],
        _ => return None,
    };

    let gs = app.global_shortcut();
    for &cand in candidates {
        let norm = normalize_shortcut_key(cand);
        if other_claimed.contains(&norm) {
            continue;
        }
        // If already registered by ourselves for this action, it is available
        if gs.is_registered(cand) {
            let cur_val = match action {
                "togglePopup" => cfg.hotkeys.toggle_popup.as_str(),
                "captureRegion" => cfg.hotkeys.capture_region.as_str(),
                "captureWindow" => cfg.hotkeys.capture_window.as_str(),
                "pinClipboard" => cfg.hotkeys.pin_clipboard.as_str(),
                _ => "",
            };
            if normalize_shortcut_key(cur_val) == norm {
                return Some(cand.to_string());
            }
            continue;
        }
        if gs.register(cand).is_ok() {
            let _ = gs.unregister(cand);
            return Some(cand.to_string());
        }
    }
    None
}

/// Temporarily unregisters or re-registers OS-level keyboard shortcuts (used for game suppression
/// and while recording a new keyboard shortcut in Settings so existing shortcuts don't misfire).
pub fn set_keyboard_shortcuts_enabled(app: &AppHandle, enabled: bool) {
    if !enabled {
        let _ = app.global_shortcut().unregister_all();
    } else if !window_mgr::is_suppressed_by_app(app) {
        let cfg = app.state::<AppState>().config.lock().clone();
        let _ = apply_all_hotkeys(app, &cfg);
    }
}

pub fn dispatch_action(app: &AppHandle, action: HotkeyAction) {
    if window_mgr::is_suppressed_by_app(app) {
        return;
    }
    let enable_ai = app.state::<AppState>().config.lock().enable_ai;
    match action {
        HotkeyAction::TogglePopup => {
            if enable_ai {
                window_mgr::toggle_popup(app, false);
            }
        }
        HotkeyAction::CaptureRegion => {
            window_mgr::start_region_capture(app);
        }
        HotkeyAction::CaptureWindow => {
            if enable_ai {
                window_mgr::capture_active_window_and_ask(app);
            }
        }
        HotkeyAction::PinClipboard => {
            let _ = window_mgr::pin_clipboard_image(app);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::normalize_shortcut_key;

    #[test]
    fn normalizes_modifier_order_and_aliases() {
        assert_eq!(normalize_shortcut_key("Ctrl+Alt+A"), "alt+ctrl+a");
        assert_eq!(normalize_shortcut_key("Alt + Control + a"), "alt+ctrl+a");
        assert_eq!(normalize_shortcut_key("F1"), "f1");
        assert_eq!(normalize_shortcut_key("PrintScreen"), "printscreen");
    }
}
