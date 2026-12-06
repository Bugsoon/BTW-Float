import { invoke } from "@tauri-apps/api/core";
import type {
  AppConfig,
  CaptureAction,
  ChatStreamRequest,
  FetchModelsResponse,
  FrozenCaptureMeta,
  HotkeyBindResult,
  PopupPrefillPayload,
} from "../types/app";

export const getConfig = () => invoke<AppConfig>("get_config");

export const saveAppConfig = (newConfig: AppConfig) =>
  invoke<HotkeyBindResult[]>("save_app_config", { newConfig });

export const setActiveModel = (providerId: string, modelId: string) =>
  invoke<void>("set_active_model", { providerId, modelId });

export const setDefaultWebSearch = (enabled: boolean) =>
  invoke<void>("set_default_web_search", { enabled });

export const togglePopupFromBall = () => invoke<void>("toggle_popup_from_ball");

export const hidePopup = () => invoke<void>("hide_popup");

export const resizePopup = (height: number) =>
  invoke<void>("resize_popup", { height });

export const setPopupPin = (pinned: boolean) =>
  invoke<void>("set_popup_pin", { pinned });

export const ballDragFinished = () => invoke<void>("ball_drag_finished");

export const getBallEdgeState = () =>
  invoke<{ edge: "none" | "left" | "right"; cssSlide: boolean }>(
    "get_ball_edge_state"
  );

export const showBallMenu = () => invoke<void>("show_ball_menu");

export const openSettings = () => invoke<void>("open_settings");

export const setMouseRecording = (recording: boolean) =>
  invoke<void>("set_mouse_recording", { recording });

export const setKeyboardRecording = (recording: boolean) =>
  invoke<void>("set_keyboard_recording", { recording });

export const getHotkeyStatus = () =>
  invoke<HotkeyBindResult[]>("get_hotkey_status");

export const suggestAvailableHotkey = (action: string) =>
  invoke<string | null>("suggest_available_hotkey", { action });

export const listRunningProcesses = () =>
  invoke<string[]>("list_running_processes");

export const takePendingPrefill = () =>
  invoke<PopupPrefillPayload | null>("take_pending_prefill");

export const startRegionCapture = () => invoke<void>("start_region_capture_cmd");

export const captureActiveWindow = () =>
  invoke<void>("capture_active_window_cmd");

export const getFrozenCaptureMeta = () =>
  invoke<FrozenCaptureMeta | null>("get_frozen_capture_meta");

export const getFrozenCaptureBmp = () =>
  invoke<ArrayBuffer>("get_frozen_capture_bmp");

export const revealCaptureWindow = (version: number) =>
  invoke<void>("reveal_capture_window", { version });

export const completeRegionCapture = (
  action: CaptureAction,
  xRatio: number,
  yRatio: number,
  wRatio: number,
  hRatio: number,
  annotatedPngBase64?: string | null
) =>
  invoke<void>("complete_region_capture", {
    action,
    xRatio,
    yRatio,
    wRatio,
    hRatio,
    annotatedPngBase64: annotatedPngBase64 ?? null,
  });

export const cancelRegionCapture = () => invoke<void>("cancel_region_capture");

export const fetchProviderModels = (baseUrl: string, apiKey: string) =>
  invoke<FetchModelsResponse>("fetch_provider_models", { baseUrl, apiKey });

export const startChatStream = (request: ChatStreamRequest) =>
  invoke<void>("start_chat_stream", { request });

export const abortChatStream = (requestId: string) =>
  invoke<void>("abort_chat_stream", { requestId });
