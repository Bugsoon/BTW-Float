mod capture;
mod clipboard_watch;
mod config;
mod hotkey;
mod llm;
mod mouse_hook;
mod pin_window;
mod search;
mod selection;
mod tray;
mod win_native;
mod window_mgr;

use config::{load_config, save_config, AppConfig};
use hotkey::HotkeyBindResult;
use llm::{ChatStreamRequest, FetchModelsResponse};
use mouse_hook::MouseHookEvent;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Manager, State};
use window_mgr::{AppState, PopupPrefillPayload};

#[tauri::command]
fn get_config(state: State<'_, AppState>) -> AppConfig {
    state.config.lock().clone()
}

#[tauri::command]
fn save_app_config(
    app: AppHandle,
    state: State<'_, AppState>,
    new_config: AppConfig,
) -> Result<Vec<HotkeyBindResult>, String> {
    save_config(&new_config)?;
    win_native::apply_autostart(new_config.ui.autostart);
    let show_ball = new_config.ui.show_ball;
    let enable_ai = new_config.enable_ai;
    {
        let mut guard = state.config.lock();
        *guard = new_config.clone();
    }

    if enable_ai {
        clipboard_watch::start_clipboard_watcher();
    } else if state.popup_open.load(Ordering::SeqCst) {
        window_mgr::hide_popup_and_clear(&app);
    }

    if let Some(ball) = app.get_webview_window("ball") {
        if show_ball && !window_mgr::is_suppressed_by_app(&app) {
            window_mgr::apply_ball_edge_setting(&app);
            let _ = ball.show();
        } else {
            let _ = ball.hide();
        }
    }
    window_mgr::refresh_app_suppression(&app);
    tray::rebuild_tray_menu(&app);

    let bind_results = hotkey::apply_all_hotkeys(&app, &new_config);
    let _ = app.emit("config:updated", &new_config);
    Ok(bind_results)
}

#[tauri::command]
fn set_active_model(
    app: AppHandle,
    state: State<'_, AppState>,
    provider_id: String,
    model_id: String,
) -> Result<(), String> {
    let updated = {
        let mut guard = state.config.lock();
        guard.active_provider_id = provider_id;
        guard.active_model_id = model_id;
        save_config(&guard)?;
        guard.clone()
    };
    let _ = app.emit("config:updated", &updated);
    Ok(())
}

#[tauri::command]
fn set_default_web_search(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<(), String> {
    let updated = {
        let mut guard = state.config.lock();
        guard.ui.default_web_search = enabled;
        save_config(&guard)?;
        guard.clone()
    };
    let _ = app.emit("config:updated", &updated);
    Ok(())
}

#[tauri::command]
fn toggle_popup_from_ball(app: AppHandle) {
    window_mgr::toggle_popup(&app, true);
}

#[tauri::command]
fn hide_popup(app: AppHandle) {
    window_mgr::hide_popup_and_clear(&app);
}

#[tauri::command]
fn resize_popup(app: AppHandle, height: f64) {
    window_mgr::resize_popup(&app, height);
}

#[tauri::command]
fn set_popup_pin(app: AppHandle, pinned: bool) {
    window_mgr::set_popup_pin(&app, pinned);
}

#[tauri::command]
fn ball_drag_finished(app: AppHandle) {
    window_mgr::sync_ball_after_drag(&app);
}

#[tauri::command]
fn get_ball_edge_state(app: AppHandle) -> window_mgr::BallEdgePayload {
    window_mgr::get_ball_edge_state(&app)
}

#[tauri::command]
fn show_ball_menu(app: AppHandle) -> Result<(), String> {
    tray::show_ball_context_menu(&app)
}

#[tauri::command]
async fn open_settings(app: AppHandle) -> Result<(), String> {
    window_mgr::open_settings_window_async(&app);
    Ok(())
}

#[tauri::command]
fn set_mouse_recording(recording: bool) {
    mouse_hook::set_recording_mode(recording);
}

#[tauri::command]
fn set_keyboard_recording(app: AppHandle, recording: bool) {
    hotkey::set_keyboard_shortcuts_enabled(&app, !recording);
}

#[tauri::command]
fn get_hotkey_status(app: AppHandle) -> Vec<HotkeyBindResult> {
    hotkey::get_hotkey_status(&app)
}

#[tauri::command]
fn suggest_available_hotkey(app: AppHandle, action: String) -> Option<String> {
    hotkey::suggest_available_hotkey(&app, &action)
}

#[tauri::command]
fn list_running_processes() -> Vec<String> {
    win_native::list_running_process_names()
}

#[tauri::command]
fn take_pending_prefill(state: State<'_, AppState>) -> Option<PopupPrefillPayload> {
    state.pending_prefill.lock().take()
}

#[tauri::command]
fn start_region_capture_cmd(app: AppHandle) {
    window_mgr::start_region_capture(&app);
}

#[tauri::command]
fn capture_active_window_cmd(app: AppHandle) {
    window_mgr::capture_active_window_and_ask(&app);
}

#[tauri::command]
fn get_frozen_capture_meta(state: State<'_, AppState>) -> Option<capture::FrozenCaptureMeta> {
    let enable_ai = state.config.lock().enable_ai;
    capture::get_frozen_meta(enable_ai)
}

#[tauri::command]
fn get_frozen_capture_bmp() -> tauri::ipc::Response {
    let bytes = capture::get_frozen_bmp_bytes().unwrap_or_default();
    tauri::ipc::Response::new(bytes)
}

#[tauri::command]
fn reveal_capture_window(app: AppHandle, version: u64) {
    window_mgr::reveal_capture_window(&app, version);
}

#[tauri::command]
fn complete_region_capture(
    app: AppHandle,
    action: String,
    x_ratio: f64,
    y_ratio: f64,
    w_ratio: f64,
    h_ratio: f64,
    annotated_png_base64: Option<String>,
) {
    window_mgr::complete_region_capture(
        &app,
        action,
        x_ratio,
        y_ratio,
        w_ratio,
        h_ratio,
        annotated_png_base64,
    );
}

#[tauri::command]
fn cancel_region_capture(app: AppHandle) {
    window_mgr::cancel_region_capture(&app);
}

#[tauri::command]
fn pin_clipboard_image_cmd(app: AppHandle) -> bool {
    window_mgr::pin_clipboard_image(&app)
}

#[tauri::command]
fn toggle_all_pins_cmd() {
    window_mgr::toggle_all_pins_visibility();
}

#[tauri::command]
async fn fetch_provider_models(
    base_url: String,
    api_key: String,
) -> Result<FetchModelsResponse, String> {
    llm::fetch_provider_models(&base_url, &api_key).await
}

#[tauri::command]
async fn start_chat_stream(
    app: AppHandle,
    state: State<'_, AppState>,
    request: ChatStreamRequest,
) -> Result<(), String> {
    let cfg = state.config.lock().clone();
    llm::spawn_chat_stream(app, cfg, request, state.streams.clone())
}

#[tauri::command]
fn abort_chat_stream(state: State<'_, AppState>, request_id: String) {
    state.streams.abort(&request_id);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let Some(_single_instance_guard) = win_native::acquire_single_instance_or_wake() else {
        return;
    };

    let initial_cfg = load_config();
    let app_state = AppState::new(initial_cfg.clone());

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(app_state)
        .on_menu_event(|app, event| {
            tray::handle_menu_event(app, event.id().as_ref());
        })
        .setup(move |app| {
            let handle = app.handle().clone();

            if initial_cfg.ui.autostart {
                win_native::apply_autostart(true);
            }

            let (wake_tx, mut wake_rx) = tokio::sync::mpsc::unbounded_channel::<()>();
            win_native::start_single_instance_listener(wake_tx);
            let wake_app = handle.clone();
            tauri::async_runtime::spawn(async move {
                while wake_rx.recv().await.is_some() {
                    window_mgr::wake_from_second_instance(&wake_app);
                }
            });

            tray::init_tray(&handle)?;
            window_mgr::init_windows(&handle);
            window_mgr::start_foreground_watcher(&handle);

            // Start 90s fresh clipboard image watcher only when AI mode is enabled
            if initial_cfg.enable_ai {
                clipboard_watch::start_clipboard_watcher();
            }

            // Start Win32 low-level mouse side button hook
            let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<MouseHookEvent>();
            mouse_hook::start_mouse_hook(tx);

            let hook_app = handle.clone();
            tauri::async_runtime::spawn(async move {
                while let Some(ev) = rx.recv().await {
                    match ev {
                        MouseHookEvent::Action(action) => {
                            hotkey::dispatch_action(&hook_app, action);
                        }
                        MouseHookEvent::Captured(binding) => {
                            mouse_hook::set_recording_mode(false);
                            let _ = hook_app.emit("hotkey:mouse-captured", binding);
                        }
                    }
                }
            });

            // Apply initial keyboard + mouse hotkeys
            let _ = hotkey::apply_all_hotkeys(&handle, &initial_cfg);
            window_mgr::refresh_app_suppression(&handle);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_app_config,
            set_active_model,
            set_default_web_search,
            toggle_popup_from_ball,
            hide_popup,
            resize_popup,
            set_popup_pin,
            ball_drag_finished,
            get_ball_edge_state,
            show_ball_menu,
            open_settings,
            set_mouse_recording,
            set_keyboard_recording,
            get_hotkey_status,
            suggest_available_hotkey,
            list_running_processes,
            take_pending_prefill,
            start_region_capture_cmd,
            capture_active_window_cmd,
            get_frozen_capture_meta,
            get_frozen_capture_bmp,
            reveal_capture_window,
            complete_region_capture,
            cancel_region_capture,
            pin_clipboard_image_cmd,
            toggle_all_pins_cmd,
            fetch_provider_models,
            start_chat_stream,
            abort_chat_stream,
        ])
        .build(tauri::generate_context!())
        .expect("error while building BTW-Float");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::ExitRequested { code, api, .. } = event {
            let explicit = app_handle
                .state::<AppState>()
                .explicit_exit
                .load(Ordering::SeqCst);
            if code.is_none() && !explicit {
                api.prevent_exit();
            }
        }
    });
}
