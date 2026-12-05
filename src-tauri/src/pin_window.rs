use crate::capture::PhysicalRect;
use image::RgbImage;
use std::sync::atomic::{AtomicBool, AtomicUsize};
use tauri::AppHandle;

static PIN_COUNT: AtomicUsize = AtomicUsize::new(0);
static PINS_HIDDEN: AtomicBool = AtomicBool::new(false);

/// Pure geometry helper: enforces aspect-ratio locking during Win32 `WM_SIZING` border/corner drag.
pub fn constrain_aspect_rect(
    edge: u32,
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
    orig_w: i32,
    orig_h: i32,
    min_dim: i32,
    max_w: i32,
    max_h: i32,
) -> (i32, i32, i32, i32) {
    const EDGE_LEFT: u32 = 1;
    const EDGE_RIGHT: u32 = 2;
    const EDGE_TOP: u32 = 3;
    const EDGE_TOPLEFT: u32 = 4;
    const EDGE_TOPRIGHT: u32 = 5;
    const EDGE_BOTTOM: u32 = 6;
    const EDGE_BOTTOMLEFT: u32 = 7;
    const EDGE_BOTTOMRIGHT: u32 = 8;

    let ow = orig_w.max(1) as f64;
    let oh = orig_h.max(1) as f64;
    let aspect = ow / oh;

    let min_w = (min_dim as f64).max((min_dim as f64) * aspect).min(max_w as f64);
    let min_h = (min_w / aspect).max(min_dim as f64);
    let max_scale = (max_w as f64 / ow).min(max_h as f64 / oh).max(0.2);
    let eff_max_w = (ow * max_scale).max(min_w);
    let eff_max_h = (oh * max_scale).max(min_h);

    let raw_w = (right - left).max(1) as f64;
    let raw_h = (bottom - top).max(1) as f64;

    let (target_w, target_h) = match edge {
        EDGE_LEFT | EDGE_RIGHT => {
            let w = raw_w.clamp(min_w, eff_max_w);
            (w, (w / aspect).clamp(min_h, eff_max_h))
        }
        EDGE_TOP | EDGE_BOTTOM => {
            let h = raw_h.clamp(min_h, eff_max_h);
            ((h * aspect).clamp(min_w, eff_max_w), h)
        }
        _ => {
            // Corner drag: follow whichever axis has the larger relative stretch from current box
            let scale_from_w = raw_w / ow;
            let scale_from_h = raw_h / oh;
            let chosen_scale = if (raw_w - raw_h * aspect).abs() > 1.0 {
                scale_from_w.max(scale_from_h)
            } else {
                scale_from_w
            };
            let w = (ow * chosen_scale).clamp(min_w, eff_max_w);
            let h = (w / aspect).clamp(min_h, eff_max_h);
            (h * aspect, h)
        }
    };

    let tw = target_w.round().max(1.0) as i32;
    let th = target_h.round().max(1.0) as i32;

    match edge {
        EDGE_LEFT => (right - tw, top, right, top + th),
        EDGE_RIGHT => (left, top, left + tw, top + th),
        EDGE_TOP => (left, bottom - th, left + tw, bottom),
        EDGE_BOTTOM => (left, top, left + tw, top + th),
        EDGE_TOPLEFT => (right - tw, bottom - th, right, bottom),
        EDGE_TOPRIGHT => (left, bottom - th, left + tw, bottom),
        EDGE_BOTTOMLEFT => (right - tw, top, right, top + th),
        EDGE_BOTTOMRIGHT => (left, top, left + tw, top + th),
        _ => (left, top, left + tw, top + th),
    }
}

/// Computes the next stepped zoom scale for the hover mini-bar (`-` / `+`).
pub fn next_stepped_scale(current_scale: f64, zoom_in: bool) -> f64 {
    const STEPS: &[f64] = &[
        0.25, 0.33, 0.5, 0.67, 0.75, 0.85, 1.0, 1.15, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0, 4.0,
    ];
    const EPS: f64 = 0.025;
    if zoom_in {
        for &s in STEPS {
            if s > current_scale + EPS {
                return s;
            }
        }
        *STEPS.last().unwrap()
    } else {
        for &s in STEPS.iter().rev() {
            if s < current_scale - EPS {
                return s;
            }
        }
        STEPS[0]
    }
}

pub fn create_pin_window(app: &AppHandle, rgb: RgbImage, rect: PhysicalRect) {
    #[cfg(windows)]
    {
        imp::spawn_pin_window(app.clone(), rgb, rect);
    }
    #[cfg(not(windows))]
    {
        let _ = (app, rgb, rect);
    }
}

/// Reads the current system clipboard image and pins it near the mouse cursor without touching the AI tracker.
pub fn pin_clipboard_image(app: &AppHandle) -> bool {
    let Some(rgb) = crate::clipboard_watch::read_clipboard_image_rgb() else {
        return false;
    };
    let (img_w, img_h) = rgb.dimensions();
    if img_w == 0 || img_h == 0 {
        return false;
    }

    let (cx, cy) = crate::win_native::get_cursor_pos();
    let area = crate::win_native::get_monitor_work_area_for_point(cx, cy);
    let area_w = (area.right - area.left).max(200);
    let area_h = (area.bottom - area.top).max(200);

    // Fit within 80% of monitor work area if oversized while preserving aspect ratio
    let max_w = (area_w as f64 * 0.80) as i32;
    let max_h = (area_h as f64 * 0.80) as i32;
    let scale = (max_w as f64 / img_w as f64)
        .min(max_h as f64 / img_h as f64)
        .min(1.0);
    let w = ((img_w as f64 * scale).round() as i32).max(32);
    let h = ((img_h as f64 * scale).round() as i32).max(32);

    let x = (cx - w / 2).clamp(area.left + 8, (area.right - w - 8).max(area.left + 8));
    let y = (cy - h / 2).clamp(area.top + 8, (area.bottom - h - 8).max(area.top + 8));

    create_pin_window(app, rgb, PhysicalRect { x, y, w, h });
    true
}

pub fn toggle_all_pins_visibility() {
    #[cfg(windows)]
    {
        imp::toggle_all_pins_visibility();
    }
}

pub fn close_all_pins() {
    #[cfg(windows)]
    {
        imp::close_all_pins();
    }
}

#[cfg(test)]
mod tests {
    use super::{constrain_aspect_rect, next_stepped_scale};

    #[test]
    fn locks_aspect_ratio_for_corner_and_edge_drag() {
        // 2:1 image dragged on bottom-right corner
        let (l, t, r, b) = constrain_aspect_rect(8, 100, 100, 500, 220, 200, 100, 40, 2000, 1000);
        assert_eq!(l, 100);
        assert_eq!(t, 100);
        let w = r - l;
        let h = b - t;
        assert!((w as f64 / h as f64 - 2.0).abs() < 0.05);

        // Top-left drag preserves bottom-right anchor
        let (l2, t2, r2, b2) =
            constrain_aspect_rect(4, 150, 160, 500, 300, 200, 100, 40, 2000, 1000);
        assert_eq!(r2, 500);
        assert_eq!(b2, 300);
        assert!(((r2 - l2) as f64 / (b2 - t2) as f64 - 2.0).abs() < 0.05);
    }

    #[test]
    fn steps_zoom_cleanly() {
        assert!((next_stepped_scale(1.0, true) - 1.15).abs() < 0.001);
        assert!((next_stepped_scale(1.0, false) - 0.85).abs() < 0.001);
        assert!((next_stepped_scale(4.0, true) - 4.0).abs() < 0.001);
        assert!((next_stepped_scale(0.25, false) - 0.25).abs() < 0.001);
    }
}

#[cfg(windows)]
mod imp {
    use super::{constrain_aspect_rect, next_stepped_scale, PINS_HIDDEN, PIN_COUNT};
    use crate::capture::PhysicalRect;
    use crate::window_mgr::{self, AppState, PopupPrefillPayload};
    use image::{imageops::FilterType, RgbImage};
    use parking_lot::Mutex;
    use std::cell::RefCell;
    use std::collections::{HashMap, VecDeque};
    use std::mem::size_of;
    use std::sync::atomic::{AtomicIsize, Ordering};
    use std::sync::{Arc, Condvar, OnceLock};
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Manager};
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        BeginPaint, BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, CreateFontW, DeleteDC,
        DeleteObject, DrawTextW, EndPaint, InvalidateRect, ScreenToClient, SelectObject, SetBkMode,
        SetDIBitsToDevice, SetTextColor, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CLIP_DEFAULT_PRECIS,
        DEFAULT_CHARSET, DEFAULT_PITCH, DIB_RGB_COLORS, DT_CENTER, DT_SINGLELINE, DT_VCENTER,
        FF_SWISS, FW_SEMIBOLD, HFONT, OUT_DEFAULT_PRECIS, PAINTSTRUCT, PROOF_QUALITY, SRCCOPY,
        TRANSPARENT,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetKeyState, ReleaseCapture, SetCapture, TrackMouseEvent, TME_LEAVE, TME_NONCLIENT,
        TRACKMOUSEEVENT, VK_CONTROL, VK_ESCAPE, VK_MENU,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        AppendMenuW, CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyMenu, DestroyWindow,
        DispatchMessageW, GetClientRect, GetCursorPos, GetMessageW, GetWindowRect, KillTimer,
        LoadCursorW, PostMessageW, RegisterClassW, SetForegroundWindow,
        SetLayeredWindowAttributes, SetTimer, SetWindowPos, ShowWindow, TrackPopupMenu,
        TranslateMessage, CS_DBLCLKS, HTBOTTOM, HTBOTTOMLEFT, HTBOTTOMRIGHT, HTCLIENT, HTLEFT,
        HTRIGHT, HTTOP, HTTOPLEFT, HTTOPRIGHT, HWND_MESSAGE, HWND_TOPMOST, IDC_ARROW, LWA_ALPHA,
        MF_CHECKED, MF_SEPARATOR, MF_STRING, MSG, SWP_NOACTIVATE, SWP_NOSIZE,
        SWP_NOZORDER, SW_HIDE, SW_SHOWNOACTIVATE, TPM_LEFTALIGN, TPM_RETURNCMD, TPM_RIGHTBUTTON,
        WINDOW_EX_STYLE, WINDOW_STYLE, WM_APP, WM_ERASEBKGND, WM_KEYDOWN, WM_LBUTTONDBLCLK,
        WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_NCHITTEST, WM_NCDESTROY,
        WM_PAINT, WM_RBUTTONUP, WM_SIZE, WM_SIZING, WM_TIMER, WNDCLASSW, WS_EX_LAYERED,
        WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP, WS_VISIBLE,
    };

    const WM_NCMOUSEMOVE_MSG: u32 = 0x00A0;
    const WM_NCMOUSELEAVE_MSG: u32 = 0x02A2;
    const WM_MOUSELEAVE_MSG: u32 = 0x02A3;
    const WM_APP_DRAIN_CMD: u32 = WM_APP + 61;
    const TIMER_HUD_HIDE: usize = 1;

    const MENU_COPY: u32 = 101;
    const MENU_SAVE: u32 = 102;
    const MENU_RESET_100: u32 = 103;
    const MENU_OPACITY_100: u32 = 110;
    const MENU_OPACITY_80: u32 = 111;
    const MENU_OPACITY_60: u32 = 112;
    const MENU_OPACITY_40: u32 = 113;
    const MENU_ASK_AI: u32 = 120;
    const MENU_HIDE_ALL: u32 = 121;
    const MENU_CLOSE: u32 = 122;

    const MIN_PIN_EDGE: i32 = 44;
    const BORDER_GRAB_PX: i32 = 9;

    enum PinCommand {
        Create {
            app: AppHandle,
            rgb: RgbImage,
            rect: PhysicalRect,
        },
        ToggleAllVisibility,
        CloseAll,
    }

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    enum MiniBtn {
        ZoomOut,
        Reset100,
        ZoomIn,
        Close,
    }

    #[derive(Debug, Clone, Copy)]
    struct MiniBarLayout {
        x: i32,
        y: i32,
        w: i32,
        h: i32,
        btn_minus: (i32, i32, i32, i32),
        btn_reset: (i32, i32, i32, i32),
        btn_plus: (i32, i32, i32, i32),
        btn_close: (i32, i32, i32, i32),
    }

    impl MiniBarLayout {
        fn hit_test(&self, px: i32, py: i32) -> Option<MiniBtn> {
            if point_in(px, py, self.btn_minus) {
                Some(MiniBtn::ZoomOut)
            } else if point_in(px, py, self.btn_reset) {
                Some(MiniBtn::Reset100)
            } else if point_in(px, py, self.btn_plus) {
                Some(MiniBtn::ZoomIn)
            } else if point_in(px, py, self.btn_close) {
                Some(MiniBtn::Close)
            } else {
                None
            }
        }

        fn contains(&self, px: i32, py: i32) -> bool {
            px >= self.x && px < self.x + self.w && py >= self.y && py < self.y + self.h
        }
    }

    fn point_in(px: i32, py: i32, r: (i32, i32, i32, i32)) -> bool {
        px >= r.0 && px < r.2 && py >= r.1 && py < r.3
    }

    struct PinState {
        app: AppHandle,
        orig_rgb: RgbImage,
        orig_w: i32,
        orig_h: i32,
        cached_w: i32,
        cached_h: i32,
        cached_bgra: Vec<u8>,
        opacity: u8,
        hovered: bool,
        tracking_leave: bool,
        tracking_nc_leave: bool,
        hover_hit: u32,
        hover_btn: Option<MiniBtn>,
        dragging: bool,
        drag_start_cursor: POINT,
        drag_start_win: POINT,
        hud_text: Option<String>,
        hud_until: Option<Instant>,
    }

    impl PinState {
        fn new(app: AppHandle, orig_rgb: RgbImage) -> Self {
            let (w, h) = orig_rgb.dimensions();
            Self {
                app,
                orig_rgb,
                orig_w: w as i32,
                orig_h: h as i32,
                cached_w: 0,
                cached_h: 0,
                cached_bgra: Vec::new(),
                opacity: 255,
                hovered: false,
                tracking_leave: false,
                tracking_nc_leave: false,
                hover_hit: 0,
                hover_btn: None,
                dragging: false,
                drag_start_cursor: POINT::default(),
                drag_start_win: POINT::default(),
                hud_text: None,
                hud_until: None,
            }
        }

        fn ensure_scaled_bgra(&mut self, w: i32, h: i32) {
            if w <= 0 || h <= 0 {
                return;
            }
            if self.cached_w == w && self.cached_h == h && !self.cached_bgra.is_empty() {
                return;
            }
            let src_rgb = if w == self.orig_w && h == self.orig_h {
                None
            } else {
                Some(image::imageops::resize(
                    &self.orig_rgb,
                    w as u32,
                    h as u32,
                    FilterType::Triangle,
                ))
            };
            let img = src_rgb.as_ref().unwrap_or(&self.orig_rgb);
            let raw = img.as_raw();
            let mut bgra = Vec::with_capacity((w as usize) * (h as usize) * 4);
            for px in raw.chunks_exact(3) {
                bgra.push(px[2]);
                bgra.push(px[1]);
                bgra.push(px[0]);
                bgra.push(255);
            }
            self.cached_w = w;
            self.cached_h = h;
            self.cached_bgra = bgra;
        }

        fn mini_bar_layout(&self, w: i32, h: i32) -> Option<MiniBarLayout> {
            if !self.hovered || w < 104 || h < 48 {
                return None;
            }
            let compact = w < 156;
            let bar_w = if compact { 104 } else { 142 };
            let bar_h = if compact { 24 } else { 28 };
            let margin_b = if h < 70 { 4 } else { 8 };
            let x = (w - bar_w) / 2;
            let y = (h - bar_h - margin_b).max(4);

            let pad = 3;
            let inner_h = bar_h - pad * 2;
            let btn_sq = inner_h;
            let reset_w = bar_w - pad * 2 - btn_sq * 3 - 6;

            let x0 = x + pad;
            let x1 = x0 + btn_sq + 2;
            let x2 = x1 + reset_w + 2;
            let x3 = x2 + btn_sq + 2;
            let y0 = y + pad;
            let y1 = y0 + inner_h;

            Some(MiniBarLayout {
                x,
                y,
                w: bar_w,
                h: bar_h,
                btn_minus: (x0, y0, x0 + btn_sq, y1),
                btn_reset: (x1, y0, x1 + reset_w, y1),
                btn_plus: (x2, y0, x2 + btn_sq, y1),
                btn_close: (x3, y0, x3 + btn_sq, y1),
            })
        }
    }

    static DISPATCHER_HWND: AtomicIsize = AtomicIsize::new(0);
    static CMD_QUEUE: OnceLock<Mutex<VecDeque<PinCommand>>> = OnceLock::new();
    static INIT_ONCE: OnceLock<()> = OnceLock::new();

    thread_local! {
        static PIN_MAP: RefCell<HashMap<isize, PinState>> = RefCell::new(HashMap::new());
    }

    fn cmd_queue() -> &'static Mutex<VecDeque<PinCommand>> {
        CMD_QUEUE.get_or_init(|| Mutex::new(VecDeque::new()))
    }

    fn ensure_pin_thread_started() {
        INIT_ONCE.get_or_init(|| {
            let ready = Arc::new((std::sync::Mutex::new(false), Condvar::new()));
            let ready_clone = ready.clone();
            std::thread::Builder::new()
                .name("btw-pin-ui".into())
                .spawn(move || unsafe {
                    run_pin_ui_loop(ready_clone);
                })
                .ok();

            let (lock, cvar) = &*ready;
            let started = lock.lock().unwrap();
            let _ = cvar.wait_timeout_while(started, Duration::from_secs(2), |s| !*s);
        });
    }

    fn post_cmd(cmd: PinCommand) {
        ensure_pin_thread_started();
        cmd_queue().lock().push_back(cmd);
        let hwnd_raw = DISPATCHER_HWND.load(Ordering::SeqCst);
        if hwnd_raw != 0 {
            unsafe {
                let _ = PostMessageW(HWND(hwnd_raw as _), WM_APP_DRAIN_CMD, WPARAM(0), LPARAM(0));
            }
        }
    }

    pub fn spawn_pin_window(app: AppHandle, rgb: RgbImage, rect: PhysicalRect) {
        post_cmd(PinCommand::Create { app, rgb, rect });
    }

    pub fn toggle_all_pins_visibility() {
        if PIN_COUNT.load(Ordering::SeqCst) == 0 {
            return;
        }
        post_cmd(PinCommand::ToggleAllVisibility);
    }

    pub fn close_all_pins() {
        if DISPATCHER_HWND.load(Ordering::SeqCst) == 0 {
            return;
        }
        post_cmd(PinCommand::CloseAll);
    }

    unsafe fn run_pin_ui_loop(ready: Arc<(std::sync::Mutex<bool>, Condvar)>) {
        let disp_class: Vec<u16> = "BTWFloatPinDispatcher\0".encode_utf16().collect();
        let wc_disp = WNDCLASSW {
            lpfnWndProc: Some(dispatcher_wnd_proc),
            hInstance: HINSTANCE::default(),
            lpszClassName: PCWSTR(disp_class.as_ptr()),
            ..Default::default()
        };
        let _ = RegisterClassW(&wc_disp);

        let pin_class: Vec<u16> = "BTWFloatPinWindow\0".encode_utf16().collect();
        let wc_pin = WNDCLASSW {
            style: CS_DBLCLKS,
            lpfnWndProc: Some(pin_wnd_proc),
            hInstance: HINSTANCE::default(),
            hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
            lpszClassName: PCWSTR(pin_class.as_ptr()),
            ..Default::default()
        };
        let _ = RegisterClassW(&wc_pin);

        if let Ok(hwnd) = CreateWindowExW(
            WINDOW_EX_STYLE::default(),
            PCWSTR(disp_class.as_ptr()),
            PCWSTR::null(),
            WINDOW_STYLE::default(),
            0,
            0,
            0,
            0,
            HWND_MESSAGE,
            None,
            HINSTANCE::default(),
            None,
        ) {
            DISPATCHER_HWND.store(hwnd.0 as isize, Ordering::SeqCst);
        }

        {
            let (lock, cvar) = &*ready;
            let mut s = lock.lock().unwrap();
            *s = true;
            cvar.notify_all();
        }

        let mut msg = MSG::default();
        while GetMessageW(&mut msg, HWND::default(), 0, 0).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }

    unsafe extern "system" fn dispatcher_wnd_proc(
        hwnd: HWND,
        msg: u32,
        w_param: WPARAM,
        l_param: LPARAM,
    ) -> LRESULT {
        if msg == WM_APP_DRAIN_CMD {
            loop {
                let next = cmd_queue().lock().pop_front();
                let Some(cmd) = next else { break };
                match cmd {
                    PinCommand::Create { app, rgb, rect } => {
                        create_native_pin_hwnd(app, rgb, rect);
                    }
                    PinCommand::ToggleAllVisibility => {
                        let hide = !PINS_HIDDEN.load(Ordering::SeqCst);
                        PINS_HIDDEN.store(hide, Ordering::SeqCst);
                        let hwnds: Vec<isize> =
                            PIN_MAP.with(|m| m.borrow().keys().copied().collect());
                        for h in hwnds {
                            let _ = ShowWindow(
                                HWND(h as _),
                                if hide { SW_HIDE } else { SW_SHOWNOACTIVATE },
                            );
                        }
                    }
                    PinCommand::CloseAll => {
                        let hwnds: Vec<isize> =
                            PIN_MAP.with(|m| m.borrow().keys().copied().collect());
                        for h in hwnds {
                            let _ = DestroyWindow(HWND(h as _));
                        }
                        PINS_HIDDEN.store(false, Ordering::SeqCst);
                    }
                }
            }
            return LRESULT(0);
        }
        DefWindowProcW(hwnd, msg, w_param, l_param)
    }

    unsafe fn create_native_pin_hwnd(app: AppHandle, rgb: RgbImage, rect: PhysicalRect) {
        let pin_class: Vec<u16> = "BTWFloatPinWindow\0".encode_utf16().collect();
        let w = rect.w.max(MIN_PIN_EDGE);
        let h = rect.h.max(MIN_PIN_EDGE);

        let Ok(hwnd) = CreateWindowExW(
            WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_LAYERED,
            PCWSTR(pin_class.as_ptr()),
            PCWSTR::null(),
            WS_POPUP | WS_VISIBLE,
            rect.x,
            rect.y,
            w,
            h,
            HWND::default(),
            None,
            HINSTANCE::default(),
            None,
        ) else {
            return;
        };

        let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), 255, LWA_ALPHA);
        let mut st = PinState::new(app, rgb);
        st.ensure_scaled_bgra(w, h);

        PIN_MAP.with(|m| {
            m.borrow_mut().insert(hwnd.0 as isize, st);
        });
        PIN_COUNT.fetch_add(1, Ordering::SeqCst);
        PINS_HIDDEN.store(false, Ordering::SeqCst);

        let _ = SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            rect.x,
            rect.y,
            w,
            h,
            SWP_NOACTIVATE,
        );
        let _ = InvalidateRect(hwnd, None, false);
    }

    unsafe fn apply_scale_around_point(
        hwnd: HWND,
        st: &mut PinState,
        new_scale: f64,
        anchor_screen_x: i32,
        anchor_screen_y: i32,
    ) {
        let mut wr = RECT::default();
        if GetWindowRect(hwnd, &mut wr).is_err() {
            return;
        }
        let cur_w = (wr.right - wr.left).max(1) as f64;
        let cur_h = (wr.bottom - wr.top).max(1) as f64;

        let min_scale = (MIN_PIN_EDGE as f64 / st.orig_w.max(1) as f64)
            .max(MIN_PIN_EDGE as f64 / st.orig_h.max(1) as f64)
            .min(0.2);
        let clamped_scale = new_scale.clamp(min_scale.max(0.2), 4.0);

        let new_w = ((st.orig_w as f64 * clamped_scale).round() as i32).max(MIN_PIN_EDGE);
        let new_h = ((st.orig_h as f64 * clamped_scale).round() as i32).max(MIN_PIN_EDGE);

        let rx = (anchor_screen_x - wr.left) as f64 / cur_w;
        let ry = (anchor_screen_y - wr.top) as f64 / cur_h;
        let new_x = (anchor_screen_x as f64 - rx * new_w as f64).round() as i32;
        let new_y = (anchor_screen_y as f64 - ry * new_h as f64).round() as i32;

        let pct = (new_w as f64 / st.orig_w.max(1) as f64 * 100.0).round() as i32;
        show_hud(hwnd, st, format!("{pct}%"));

        let _ = SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            new_x,
            new_y,
            new_w,
            new_h,
            SWP_NOACTIVATE,
        );
        let _ = InvalidateRect(hwnd, None, false);
    }

    unsafe fn apply_scale_centered(hwnd: HWND, st: &mut PinState, new_scale: f64) {
        let mut wr = RECT::default();
        if GetWindowRect(hwnd, &mut wr).is_err() {
            return;
        }
        let cx = (wr.left + wr.right) / 2;
        let cy = (wr.top + wr.bottom) / 2;
        apply_scale_around_point(hwnd, st, new_scale, cx, cy);
    }

    unsafe fn show_hud(hwnd: HWND, st: &mut PinState, text: String) {
        st.hud_text = Some(text);
        st.hud_until = Some(Instant::now() + Duration::from_millis(650));
        let _ = SetTimer(hwnd, TIMER_HUD_HIDE, 680, None);
    }

    unsafe fn copy_pin_image(st: &PinState) {
        let rgb = st.orig_rgb.clone();
        std::thread::spawn(move || {
            let _ = crate::clipboard_watch::write_image_to_clipboard(&rgb, None);
        });
    }

    unsafe fn save_pin_image(st: &PinState) {
        let rgb = st.orig_rgb.clone();
        std::thread::spawn(move || {
            if let Some(png) = crate::capture::encode_rgb_to_png_bytes(&rgb) {
                let _ = crate::capture::save_png_with_dialog(&png);
            }
        });
    }

    unsafe fn ask_ai_with_pin(st: &PinState) {
        let app = st.app.clone();
        if !app.state::<AppState>().config.lock().enable_ai {
            return;
        }
        let rgb = st.orig_rgb.clone();
        std::thread::spawn(move || {
            crate::clipboard_watch::mark_current_clipboard_consumed();
            if let Some(data_url) = crate::clipboard_watch::encode_rgb_to_jpeg_data_url(rgb, 1920, 88)
            {
                window_mgr::open_popup_with_prefill(
                    &app,
                    false,
                    Some(PopupPrefillPayload {
                        text: None,
                        image: Some(data_url),
                        source: Some("pin_window".to_string()),
                        auto_submit: false,
                    }),
                );
            }
        });
    }

    unsafe fn show_pin_context_menu(hwnd: HWND) {
        let (enable_ai, cur_opacity) = PIN_MAP.with(|m| {
            let map = m.borrow();
            let Some(st) = map.get(&(hwnd.0 as isize)) else {
                return (false, 255u8);
            };
            let ai = st.app.state::<AppState>().config.lock().enable_ai;
            (ai, st.opacity)
        });

        let Ok(menu) = CreatePopupMenu() else {
            return;
        };

        let append = |id: u32, label: &str, checked: bool| {
            let w: Vec<u16> = label.encode_utf16().chain(std::iter::once(0)).collect();
            let flags = if checked {
                MF_STRING | MF_CHECKED
            } else {
                MF_STRING
            };
            let _ = AppendMenuW(menu, flags, id as usize, PCWSTR(w.as_ptr()));
        };

        append(MENU_COPY, "复制图片\tCtrl+C", false);
        append(MENU_SAVE, "另存为...\tCtrl+S", false);
        append(MENU_RESET_100, "重置为 100% 尺寸\t1", false);
        let _ = AppendMenuW(menu, MF_SEPARATOR, 0, PCWSTR::null());
        append(MENU_OPACITY_100, "透明度 100%", cur_opacity >= 240);
        append(
            MENU_OPACITY_80,
            "透明度 80%",
            (180..240).contains(&cur_opacity),
        );
        append(
            MENU_OPACITY_60,
            "透明度 60%",
            (130..180).contains(&cur_opacity),
        );
        append(MENU_OPACITY_40, "透明度 40%", cur_opacity < 130);
        let _ = AppendMenuW(menu, MF_SEPARATOR, 0, PCWSTR::null());
        if enable_ai {
            append(MENU_ASK_AI, "发送给 AI 提问", false);
        }
        append(MENU_HIDE_ALL, "暂隐所有贴图", false);
        append(MENU_CLOSE, "关闭贴图\tEsc", false);

        let mut pt = POINT::default();
        let _ = GetCursorPos(&mut pt);
        let _ = SetForegroundWindow(hwnd);
        let cmd = TrackPopupMenu(
            menu,
            TPM_LEFTALIGN | TPM_RIGHTBUTTON | TPM_RETURNCMD,
            pt.x,
            pt.y,
            0,
            hwnd,
            None,
        )
        .0 as u32;
        let _ = DestroyMenu(menu);

        if cmd == 0 {
            return;
        }
        if cmd == MENU_CLOSE {
            let _ = DestroyWindow(hwnd);
            return;
        }
        if cmd == MENU_HIDE_ALL {
            toggle_all_pins_visibility();
            return;
        }

        PIN_MAP.with(|m| {
            let mut map = m.borrow_mut();
            let Some(st) = map.get_mut(&(hwnd.0 as isize)) else {
                return;
            };
            match cmd {
                MENU_COPY => {
                    copy_pin_image(st);
                    show_hud(hwnd, st, "已复制".to_string());
                    let _ = InvalidateRect(hwnd, None, false);
                }
                MENU_SAVE => save_pin_image(st),
                MENU_RESET_100 => apply_scale_centered(hwnd, st, 1.0),
                MENU_OPACITY_100 => set_pin_opacity(hwnd, st, 255),
                MENU_OPACITY_80 => set_pin_opacity(hwnd, st, 204),
                MENU_OPACITY_60 => set_pin_opacity(hwnd, st, 153),
                MENU_OPACITY_40 => set_pin_opacity(hwnd, st, 102),
                MENU_ASK_AI => ask_ai_with_pin(st),
                _ => {}
            }
        });
    }

    unsafe fn set_pin_opacity(hwnd: HWND, st: &mut PinState, opacity: u8) {
        st.opacity = opacity.clamp(51, 255);
        let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), st.opacity, LWA_ALPHA);
        let pct = (st.opacity as f64 / 255.0 * 100.0).round() as i32;
        show_hud(hwnd, st, format!("不透明度 {pct}%"));
        let _ = InvalidateRect(hwnd, None, false);
    }

    // Software alpha-blended rectangle helper on top-down BGRA buffer
    fn blend_rect_bgra(
        buf: &mut [u8],
        buf_w: i32,
        buf_h: i32,
        x0: i32,
        y0: i32,
        x1: i32,
        y1: i32,
        r: u8,
        g: u8,
        b: u8,
        alpha: u8,
        radius: i32,
    ) {
        let lx0 = x0.max(0);
        let ly0 = y0.max(0);
        let lx1 = x1.min(buf_w);
        let ly1 = y1.min(buf_h);
        if lx0 >= lx1 || ly0 >= ly1 {
            return;
        }
        let rad = radius.min((x1 - x0) / 2).min((y1 - y0) / 2).max(0);
        let rad_sq = (rad * rad) as f32;
        let a_f = alpha as f32 / 255.0;
        let inv_a = 1.0 - a_f;

        for py in ly0..ly1 {
            for px in lx0..lx1 {
                if rad > 0 {
                    let dx = if px < x0 + rad {
                        (x0 + rad - 1 - px) as f32
                    } else if px >= x1 - rad {
                        (px - (x1 - rad)) as f32
                    } else {
                        0.0
                    };
                    let dy = if py < y0 + rad {
                        (y0 + rad - 1 - py) as f32
                    } else if py >= y1 - rad {
                        (py - (y1 - rad)) as f32
                    } else {
                        0.0
                    };
                    if dx > 0.0 && dy > 0.0 && dx * dx + dy * dy > rad_sq {
                        continue;
                    }
                }
                let idx = ((py * buf_w + px) * 4) as usize;
                buf[idx] = (b as f32 * a_f + buf[idx] as f32 * inv_a) as u8;
                buf[idx + 1] = (g as f32 * a_f + buf[idx + 1] as f32 * inv_a) as u8;
                buf[idx + 2] = (r as f32 * a_f + buf[idx + 2] as f32 * inv_a) as u8;
            }
        }
    }

    /// Anti-aliased rounded rectangle using a smooth signed-distance field (zero jagged edges).
    fn draw_aa_rounded_rect_bgra(
        buf: &mut [u8],
        buf_w: i32,
        buf_h: i32,
        x0: f32,
        y0: f32,
        x1: f32,
        y1: f32,
        r: u8,
        g: u8,
        b: u8,
        alpha: u8,
        radius: f32,
    ) {
        let half_w = ((x1 - x0) * 0.5).max(0.0);
        let half_h = ((y1 - y0) * 0.5).max(0.0);
        if half_w <= 0.0 || half_h <= 0.0 || alpha == 0 {
            return;
        }
        let cx = (x0 + x1) * 0.5;
        let cy = (y0 + y1) * 0.5;
        let rad = radius.min(half_w).min(half_h).max(0.0);

        let ix0 = (x0.floor() as i32 - 1).max(0);
        let iy0 = (y0.floor() as i32 - 1).max(0);
        let ix1 = (x1.ceil() as i32 + 1).min(buf_w);
        let iy1 = (y1.ceil() as i32 + 1).min(buf_h);
        let base_a = alpha as f32 / 255.0;

        for py in iy0..iy1 {
            let dy = (py as f32 + 0.5 - cy).abs() - (half_h - rad);
            for px in ix0..ix1 {
                let dx = (px as f32 + 0.5 - cx).abs() - (half_w - rad);
                let dist = dx.max(0.0).hypot(dy.max(0.0)) + dx.max(dy).min(0.0) - rad;
                let cov = (0.5 - dist).clamp(0.0, 1.0);
                if cov <= 0.0 {
                    continue;
                }
                let a = base_a * cov;
                let inv_a = 1.0 - a;
                let idx = ((py * buf_w + px) * 4) as usize;
                buf[idx] = (b as f32 * a + buf[idx] as f32 * inv_a) as u8;
                buf[idx + 1] = (g as f32 * a + buf[idx + 1] as f32 * inv_a) as u8;
                buf[idx + 2] = (r as f32 * a + buf[idx + 2] as f32 * inv_a) as u8;
            }
        }
    }

    /// Seamless anti-aliased rounded L-shaped corner bracket (single SDF pass, zero overlap artifacts).
    fn draw_aa_corner_bracket_bgra(
        buf: &mut [u8],
        buf_w: i32,
        buf_h: i32,
        corner_x: f32,
        corner_y: f32,
        dir_x: f32, // +1 for left corners, -1 for right corners
        dir_y: f32, // +1 for top corners, -1 for bottom corners
        arm: f32,
        thick: f32,
        r: u8,
        g: u8,
        b: u8,
        alpha: u8,
        glow_r: u8,
        glow_g: u8,
        glow_b: u8,
        glow_alpha: u8,
    ) {
        let half_t = thick * 0.5;
        let x_min = corner_x.min(corner_x + dir_x * arm);
        let x_max = corner_x.max(corner_x + dir_x * arm);
        let y_min = corner_y.min(corner_y + dir_y * arm);
        let y_max = corner_y.max(corner_y + dir_y * arm);

        let ix0 = ((x_min - half_t - 3.0).floor() as i32).max(0);
        let iy0 = ((y_min - half_t - 3.0).floor() as i32).max(0);
        let ix1 = ((x_max + half_t + 3.0).ceil() as i32).min(buf_w);
        let iy1 = ((y_max + half_t + 3.0).ceil() as i32).min(buf_h);

        let h_end_x = corner_x + dir_x * arm;
        let v_end_y = corner_y + dir_y * arm;
        let fg_a = alpha as f32 / 255.0;
        let gl_a = glow_alpha as f32 / 255.0;

        let seg_dist = |px: f32, py: f32, ax: f32, ay: f32, bx: f32, by: f32| -> f32 {
            let abx = bx - ax;
            let aby = by - ay;
            let len_sq = abx * abx + aby * aby;
            let t = if len_sq > 0.0 {
                (((px - ax) * abx + (py - ay) * aby) / len_sq).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let cx = ax + abx * t;
            let cy = ay + aby * t;
            (px - cx).hypot(py - cy)
        };

        for py in iy0..iy1 {
            let fy = py as f32 + 0.5;
            for px in ix0..ix1 {
                let fx = px as f32 + 0.5;
                let d_h = seg_dist(fx, fy, corner_x, corner_y, h_end_x, corner_y);
                let d_v = seg_dist(fx, fy, corner_x, corner_y, corner_x, v_end_y);
                let d = d_h.min(d_v) - half_t;

                let idx = ((py * buf_w + px) * 4) as usize;

                // Soft ambient glow / subtle contrast halo
                if gl_a > 0.0 && d > -0.5 && d < 2.6 {
                    let g_cov = (1.0 - ((d + 0.5) / 3.1)).clamp(0.0, 1.0);
                    let a = gl_a * g_cov * g_cov;
                    let inv_a = 1.0 - a;
                    buf[idx] = (glow_b as f32 * a + buf[idx] as f32 * inv_a) as u8;
                    buf[idx + 1] = (glow_g as f32 * a + buf[idx + 1] as f32 * inv_a) as u8;
                    buf[idx + 2] = (glow_r as f32 * a + buf[idx + 2] as f32 * inv_a) as u8;
                }

                // Crisp anti-aliased stroke
                let cov = (0.5 - d).clamp(0.0, 1.0);
                if cov > 0.0 {
                    let a = fg_a * cov;
                    let inv_a = 1.0 - a;
                    buf[idx] = (b as f32 * a + buf[idx] as f32 * inv_a) as u8;
                    buf[idx + 1] = (g as f32 * a + buf[idx + 1] as f32 * inv_a) as u8;
                    buf[idx + 2] = (r as f32 * a + buf[idx + 2] as f32 * inv_a) as u8;
                }
            }
        }
    }

    fn draw_border_bgra(buf: &mut [u8], w: i32, h: i32, r: u8, g: u8, b: u8, alpha: u8) {
        blend_rect_bgra(buf, w, h, 0, 0, w, 1, r, g, b, alpha, 0);
        blend_rect_bgra(buf, w, h, 0, h - 1, w, h, r, g, b, alpha, 0);
        blend_rect_bgra(buf, w, h, 0, 1, 1, h - 1, r, g, b, alpha, 0);
        blend_rect_bgra(buf, w, h, w - 1, 1, w, h - 1, r, g, b, alpha, 0);
    }

    /// Refined Win11-style hover resize indicators:
    /// - Default hover: translucent sky-blue rounded corner brackets & slim midpoint edge pills
    /// - Active edge/corner hover: turns crisp pure white with a subtle sky-blue glow halo
    fn draw_resize_affordance_bgra(
        buf: &mut [u8],
        w: i32,
        h: i32,
        hover_hit: u32,
        has_bottom_bar: bool,
    ) {
        let small = w.min(h) < 110;
        let arm = if small { 9.0 } else { 13.0 };
        let base_thick = if small { 2.2 } else { 2.8 };
        let inset = 4.5_f32;

        // Subtle inner soft blue rim glow for depth
        if w > 4 && h > 4 {
            blend_rect_bgra(buf, w, h, 1, 1, w - 1, 2, 125, 211, 252, 55, 0);
            blend_rect_bgra(buf, w, h, 1, h - 2, w - 1, h - 1, 125, 211, 252, 55, 0);
            blend_rect_bgra(buf, w, h, 1, 2, 2, h - 2, 125, 211, 252, 55, 0);
            blend_rect_bgra(buf, w, h, w - 2, 2, w - 1, h - 2, 125, 211, 252, 55, 0);
        }

        let draw_corner = |buf: &mut [u8], cx: f32, cy: f32, dx: f32, dy: f32, active: bool| {
            let (r, g, b, a, gr, gg, gb, ga, t) = if active {
                // Active/hovered corner -> crisp white with soft sky-blue halo
                (255, 255, 255, 252, 14, 165, 233, 170, base_thick + 0.7)
            } else {
                // Rest hover -> sleek sky blue with subtle dark-slate ambient shadow for readability
                (56, 189, 248, 235, 15, 23, 42, 115, base_thick)
            };
            draw_aa_corner_bracket_bgra(
                buf, w, h, cx, cy, dx, dy, arm, t, r, g, b, a, gr, gg, gb, ga,
            );
        };

        draw_corner(buf, inset, inset, 1.0, 1.0, hover_hit == HTTOPLEFT);
        draw_corner(buf, w as f32 - inset, inset, -1.0, 1.0, hover_hit == HTTOPRIGHT);
        draw_corner(buf, inset, h as f32 - inset, 1.0, -1.0, hover_hit == HTBOTTOMLEFT);
        draw_corner(
            buf,
            w as f32 - inset,
            h as f32 - inset,
            -1.0,
            -1.0,
            hover_hit == HTBOTTOMRIGHT,
        );

        // Slim anti-aliased edge midpoint pills
        let draw_pill = |buf: &mut [u8], x0: f32, y0: f32, x1: f32, y1: f32, active: bool| {
            let rad = ((x1 - x0).min(y1 - y0)) * 0.5;
            if active {
                draw_aa_rounded_rect_bgra(
                    buf,
                    w,
                    h,
                    x0 - 1.5,
                    y0 - 1.5,
                    x1 + 1.5,
                    y1 + 1.5,
                    14,
                    165,
                    233,
                    135,
                    rad + 1.5,
                );
                draw_aa_rounded_rect_bgra(buf, w, h, x0, y0, x1, y1, 255, 255, 255, 252, rad);
            } else {
                draw_aa_rounded_rect_bgra(
                    buf,
                    w,
                    h,
                    x0 - 1.0,
                    y0 - 1.0,
                    x1 + 1.0,
                    y1 + 1.0,
                    15,
                    23,
                    42,
                    85,
                    rad + 1.0,
                );
                draw_aa_rounded_rect_bgra(buf, w, h, x0, y0, x1, y1, 56, 189, 248, 225, rad);
            }
        };

        if w >= 104 {
            let cx = w as f32 * 0.5;
            let top_act = hover_hit == HTTOP;
            let len = if top_act { 26.0 } else { 20.0 };
            let th = if top_act { 3.4 } else { 2.8 };
            draw_pill(buf, cx - len * 0.5, 3.0, cx + len * 0.5, 3.0 + th, top_act);

            if !has_bottom_bar {
                let bot_act = hover_hit == HTBOTTOM;
                let blen = if bot_act { 26.0 } else { 20.0 };
                let bth = if bot_act { 3.4 } else { 2.8 };
                draw_pill(
                    buf,
                    cx - blen * 0.5,
                    h as f32 - 3.0 - bth,
                    cx + blen * 0.5,
                    h as f32 - 3.0,
                    bot_act,
                );
            }
        }

        if h >= 104 {
            let cy = h as f32 * 0.5;
            let l_act = hover_hit == HTLEFT;
            let llen = if l_act { 26.0 } else { 20.0 };
            let lth = if l_act { 3.4 } else { 2.8 };
            draw_pill(buf, 3.0, cy - llen * 0.5, 3.0 + lth, cy + llen * 0.5, l_act);

            let r_act = hover_hit == HTRIGHT;
            let rlen = if r_act { 26.0 } else { 20.0 };
            let rth = if r_act { 3.4 } else { 2.8 };
            draw_pill(
                buf,
                w as f32 - 3.0 - rth,
                cy - rlen * 0.5,
                w as f32 - 3.0,
                cy + rlen * 0.5,
                r_act,
            );
        }
    }

    fn draw_glyph_minus(buf: &mut [u8], w: i32, h: i32, rect: (i32, i32, i32, i32)) {
        let cx = (rect.0 + rect.2) / 2;
        let cy = (rect.1 + rect.3) / 2;
        blend_rect_bgra(buf, w, h, cx - 4, cy - 1, cx + 5, cy + 1, 241, 245, 249, 240, 0);
    }

    fn draw_glyph_plus(buf: &mut [u8], w: i32, h: i32, rect: (i32, i32, i32, i32)) {
        let cx = (rect.0 + rect.2) / 2;
        let cy = (rect.1 + rect.3) / 2;
        blend_rect_bgra(buf, w, h, cx - 4, cy - 1, cx + 5, cy + 1, 241, 245, 249, 240, 0);
        blend_rect_bgra(buf, w, h, cx - 1, cy - 4, cx + 1, cy + 5, 241, 245, 249, 240, 0);
    }

    fn draw_glyph_close(buf: &mut [u8], w: i32, h: i32, rect: (i32, i32, i32, i32)) {
        let cx = (rect.0 + rect.2) / 2;
        let cy = (rect.1 + rect.3) / 2;
        for d in -3..=3 {
            blend_rect_bgra(buf, w, h, cx + d, cy + d, cx + d + 2, cy + d + 2, 248, 250, 252, 235, 0);
            blend_rect_bgra(buf, w, h, cx + d, cy - d, cx + d + 2, cy - d + 2, 248, 250, 252, 235, 0);
        }
    }

    unsafe fn paint_pin_window(hwnd: HWND, st: &mut PinState) {
        let mut ps = PAINTSTRUCT::default();
        let hdc = BeginPaint(hwnd, &mut ps);
        if hdc.is_invalid() {
            return;
        }

        let mut cr = RECT::default();
        let _ = GetClientRect(hwnd, &mut cr);
        let w = (cr.right - cr.left).max(1);
        let h = (cr.bottom - cr.top).max(1);

        st.ensure_scaled_bgra(w, h);

        let mut frame = st.cached_bgra.clone();

        let bar_layout = st.mini_bar_layout(w, h);

        // Subtle 1px border (sky-blue highlight + corner/edge resize grips on hover; neutral 1px frame at rest)
        if st.hovered {
            draw_border_bgra(&mut frame, w, h, 56, 189, 248, 235);
            draw_resize_affordance_bgra(&mut frame, w, h, st.hover_hit, bar_layout.is_some());
        } else {
            draw_border_bgra(&mut frame, w, h, 100, 116, 139, 170);
        }

        if let Some(bar) = bar_layout {
            // Smooth AA frosted dark pill capsule with soft outer shadow & subtle glass rim
            draw_aa_rounded_rect_bgra(
                &mut frame,
                w,
                h,
                bar.x as f32 - 1.0,
                bar.y as f32,
                (bar.x + bar.w) as f32 + 1.0,
                (bar.y + bar.h) as f32 + 2.0,
                2,
                6,
                23,
                95,
                11.0,
            );
            draw_aa_rounded_rect_bgra(
                &mut frame,
                w,
                h,
                bar.x as f32 - 0.5,
                bar.y as f32 - 0.5,
                (bar.x + bar.w) as f32 + 0.5,
                (bar.y + bar.h) as f32 + 0.5,
                255,
                255,
                255,
                42,
                10.5,
            );
            draw_aa_rounded_rect_bgra(
                &mut frame,
                w,
                h,
                bar.x as f32,
                bar.y as f32,
                (bar.x + bar.w) as f32,
                (bar.y + bar.h) as f32,
                15,
                23,
                42,
                215,
                10.0,
            );

            // Hover highlight on individual mini buttons
            if let Some(btn) = st.hover_btn {
                let (br, bg, bb, ba, r) = match btn {
                    MiniBtn::ZoomOut => (255, 255, 255, 42, bar.btn_minus),
                    MiniBtn::Reset100 => (56, 189, 248, 72, bar.btn_reset),
                    MiniBtn::ZoomIn => (255, 255, 255, 42, bar.btn_plus),
                    MiniBtn::Close => (239, 68, 68, 185, bar.btn_close),
                };
                draw_aa_rounded_rect_bgra(
                    &mut frame,
                    w,
                    h,
                    r.0 as f32,
                    r.1 as f32,
                    r.2 as f32,
                    r.3 as f32,
                    br,
                    bg,
                    bb,
                    ba,
                    6.5,
                );
            }

            draw_glyph_minus(&mut frame, w, h, bar.btn_minus);
            draw_glyph_plus(&mut frame, w, h, bar.btn_plus);
            draw_glyph_close(&mut frame, w, h, bar.btn_close);
        }

        // Optional transient zoom/opacity HUD badge in top-right corner
        let show_hud_now = st
            .hud_until
            .map(|u| Instant::now() < u)
            .unwrap_or(false)
            && st.hud_text.is_some();
        let hud_rect = if show_hud_now && w >= 72 && h >= 36 {
            let hud_w = 72.min(w - 12);
            let hud_h = 22;
            let hx = w - hud_w - 6;
            let hy = 6;
            blend_rect_bgra(&mut frame, w, h, hx, hy, hx + hud_w, hy + hud_h, 15, 23, 42, 210, 6);
            Some(RECT {
                left: hx,
                top: hy,
                right: hx + hud_w,
                bottom: hy + hud_h,
            })
        } else {
            None
        };

        // Render into offscreen memory DC then single BitBlt to prevent any flicker when drawing text
        let mem_dc = CreateCompatibleDC(hdc);
        let mem_bmp = CreateCompatibleBitmap(hdc, w, h);
        let old_bmp = SelectObject(mem_dc, mem_bmp);

        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h, // top-down
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let _ = SetDIBitsToDevice(
            mem_dc,
            0,
            0,
            w as u32,
            h as u32,
            0,
            0,
            0,
            h as u32,
            frame.as_ptr().cast(),
            &bmi,
            DIB_RGB_COLORS,
        );

        // Draw crisp Segoe UI text for zoom percentage in mini-bar and/or transient HUD
        if bar_layout.is_some() || hud_rect.is_some() {
            let font_name: Vec<u16> = "Segoe UI\0".encode_utf16().collect();
            let font: HFONT = CreateFontW(
                -12,
                0,
                0,
                0,
                FW_SEMIBOLD.0 as i32,
                0,
                0,
                0,
                DEFAULT_CHARSET.0 as u32,
                OUT_DEFAULT_PRECIS.0 as u32,
                CLIP_DEFAULT_PRECIS.0 as u32,
                PROOF_QUALITY.0 as u32,
                (DEFAULT_PITCH.0 | FF_SWISS.0) as u32,
                PCWSTR(font_name.as_ptr()),
            );
            let old_font = SelectObject(mem_dc, font);
            let _ = SetBkMode(mem_dc, TRANSPARENT);
            let _ = SetTextColor(mem_dc, COLORREF(0x00F8_FAFC)); // slate-50

            if let Some(bar) = bar_layout {
                let pct = (w as f64 / st.orig_w.max(1) as f64 * 100.0).round() as i32;
                let mut label: Vec<u16> = format!("{pct}%").encode_utf16().collect();
                let mut r = RECT {
                    left: bar.btn_reset.0,
                    top: bar.btn_reset.1,
                    right: bar.btn_reset.2,
                    bottom: bar.btn_reset.3,
                };
                let _ = DrawTextW(
                    mem_dc,
                    &mut label,
                    &mut r,
                    DT_CENTER | DT_VCENTER | DT_SINGLELINE,
                );
            }

            if let (Some(mut hr), Some(text)) = (hud_rect, st.hud_text.as_ref()) {
                let mut label: Vec<u16> = text.encode_utf16().collect();
                let _ = DrawTextW(
                    mem_dc,
                    &mut label,
                    &mut hr,
                    DT_CENTER | DT_VCENTER | DT_SINGLELINE,
                );
            }

            let _ = SelectObject(mem_dc, old_font);
            let _ = DeleteObject(font);
        }

        let _ = BitBlt(hdc, 0, 0, w, h, mem_dc, 0, 0, SRCCOPY);
        let _ = SelectObject(mem_dc, old_bmp);
        let _ = DeleteObject(mem_bmp);
        let _ = DeleteDC(mem_dc);
        let _ = EndPaint(hwnd, &ps);
    }

    unsafe extern "system" fn pin_wnd_proc(
        hwnd: HWND,
        msg: u32,
        w_param: WPARAM,
        l_param: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_ERASEBKGND => return LRESULT(1),
            WM_NCHITTEST => {
                let sx = (l_param.0 & 0xFFFF) as i16 as i32;
                let sy = ((l_param.0 >> 16) & 0xFFFF) as i16 as i32;
                let mut pt = POINT { x: sx, y: sy };
                let _ = ScreenToClient(hwnd, &mut pt);

                let mut cr = RECT::default();
                let _ = GetClientRect(hwnd, &mut cr);
                let w = cr.right - cr.left;
                let h = cr.bottom - cr.top;

                // Keep hover mini-bar strictly clickable (never hijack as bottom resize edge)
                let in_bar = PIN_MAP.with(|m| {
                    m.borrow()
                        .get(&(hwnd.0 as isize))
                        .and_then(|st| st.mini_bar_layout(w, h))
                        .map(|bar| bar.contains(pt.x, pt.y))
                        .unwrap_or(false)
                });
                if in_bar {
                    return LRESULT(HTCLIENT as isize);
                }

                let on_l = pt.x < BORDER_GRAB_PX;
                let on_r = pt.x >= w - BORDER_GRAB_PX;
                let on_t = pt.y < BORDER_GRAB_PX;
                let on_b = pt.y >= h - BORDER_GRAB_PX;

                let hit = match (on_l, on_r, on_t, on_b) {
                    (true, _, true, _) => HTTOPLEFT,
                    (_, true, true, _) => HTTOPRIGHT,
                    (true, _, _, true) => HTBOTTOMLEFT,
                    (_, true, _, true) => HTBOTTOMRIGHT,
                    (true, _, _, _) => HTLEFT,
                    (_, true, _, _) => HTRIGHT,
                    (_, _, true, _) => HTTOP,
                    (_, _, _, true) => HTBOTTOM,
                    _ => HTCLIENT,
                };
                return LRESULT(hit as isize);
            }
            WM_SIZING => {
                let edge = w_param.0 as u32;
                let rect_ptr = l_param.0 as *mut RECT;
                if !rect_ptr.is_null() {
                    let r = &mut *rect_ptr;
                    PIN_MAP.with(|m| {
                        if let Some(st) = m.borrow_mut().get_mut(&(hwnd.0 as isize)) {
                            let max_w = (st.orig_w * 4).max(400);
                            let max_h = (st.orig_h * 4).max(400);
                            let (nl, nt, nr, nb) = constrain_aspect_rect(
                                edge,
                                r.left,
                                r.top,
                                r.right,
                                r.bottom,
                                st.orig_w,
                                st.orig_h,
                                MIN_PIN_EDGE,
                                max_w,
                                max_h,
                            );
                            r.left = nl;
                            r.top = nt;
                            r.right = nr;
                            r.bottom = nb;
                            let pct = ((nr - nl).max(1) as f64 / st.orig_w.max(1) as f64 * 100.0)
                                .round() as i32;
                            show_hud(hwnd, st, format!("{pct}%"));
                        }
                    });
                }
                return LRESULT(1);
            }
            WM_SIZE => {
                let _ = InvalidateRect(hwnd, None, false);
                return LRESULT(0);
            }
            WM_PAINT => {
                PIN_MAP.with(|m| {
                    if let Some(st) = m.borrow_mut().get_mut(&(hwnd.0 as isize)) {
                        paint_pin_window(hwnd, st);
                    }
                });
                return LRESULT(0);
            }
            WM_MOUSEMOVE => {
                let lx = (l_param.0 & 0xFFFF) as i16 as i32;
                let ly = ((l_param.0 >> 16) & 0xFFFF) as i16 as i32;
                let mut cr = RECT::default();
                let _ = GetClientRect(hwnd, &mut cr);
                let w = cr.right - cr.left;
                let h = cr.bottom - cr.top;

                let mut need_repaint = false;
                let mut move_target: Option<(i32, i32)> = None;

                PIN_MAP.with(|m| {
                    let mut map = m.borrow_mut();
                    let Some(st) = map.get_mut(&(hwnd.0 as isize)) else {
                        return;
                    };
                    if !st.tracking_leave {
                        let mut tme = TRACKMOUSEEVENT {
                            cbSize: size_of::<TRACKMOUSEEVENT>() as u32,
                            dwFlags: TME_LEAVE,
                            hwndTrack: hwnd,
                            dwHoverTime: 0,
                        };
                        let _ = TrackMouseEvent(&mut tme);
                        st.tracking_leave = true;
                    }
                    if !st.hovered || st.hover_hit != HTCLIENT {
                        st.hovered = true;
                        st.hover_hit = HTCLIENT;
                        need_repaint = true;
                    }

                    if st.dragging {
                        let mut cur = POINT::default();
                        let _ = GetCursorPos(&mut cur);
                        let nx = st.drag_start_win.x + (cur.x - st.drag_start_cursor.x);
                        let ny = st.drag_start_win.y + (cur.y - st.drag_start_cursor.y);
                        move_target = Some((nx, ny));
                    } else {
                        let next_btn = st
                            .mini_bar_layout(w, h)
                            .and_then(|bar| bar.hit_test(lx, ly));
                        if next_btn != st.hover_btn {
                            st.hover_btn = next_btn;
                            need_repaint = true;
                        }
                    }
                });

                if let Some((nx, ny)) = move_target {
                    let _ = SetWindowPos(
                        hwnd,
                        HWND::default(),
                        nx,
                        ny,
                        0,
                        0,
                        SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                    );
                } else if need_repaint {
                    let _ = InvalidateRect(hwnd, None, false);
                }
                return LRESULT(0);
            }
            WM_NCMOUSEMOVE_MSG => {
                let hit = w_param.0 as u32;
                let mut need_repaint = false;
                PIN_MAP.with(|m| {
                    if let Some(st) = m.borrow_mut().get_mut(&(hwnd.0 as isize)) {
                        if !st.tracking_nc_leave {
                            let mut tme = TRACKMOUSEEVENT {
                                cbSize: size_of::<TRACKMOUSEEVENT>() as u32,
                                dwFlags: TME_LEAVE | TME_NONCLIENT,
                                hwndTrack: hwnd,
                                dwHoverTime: 0,
                            };
                            let _ = TrackMouseEvent(&mut tme);
                            st.tracking_nc_leave = true;
                        }
                        if !st.hovered || st.hover_hit != hit || st.hover_btn.is_some() {
                            st.hovered = true;
                            st.hover_hit = hit;
                            st.hover_btn = None;
                            need_repaint = true;
                        }
                    }
                });
                if need_repaint {
                    let _ = InvalidateRect(hwnd, None, false);
                }
                return DefWindowProcW(hwnd, msg, w_param, l_param);
            }
            WM_MOUSELEAVE_MSG | WM_NCMOUSELEAVE_MSG => {
                let mut cur = POINT::default();
                let mut wr = RECT::default();
                let still_inside = GetCursorPos(&mut cur).is_ok()
                    && GetWindowRect(hwnd, &mut wr).is_ok()
                    && cur.x >= wr.left
                    && cur.x < wr.right
                    && cur.y >= wr.top
                    && cur.y < wr.bottom;

                let mut need_repaint = false;
                PIN_MAP.with(|m| {
                    if let Some(st) = m.borrow_mut().get_mut(&(hwnd.0 as isize)) {
                        if msg == WM_MOUSELEAVE_MSG {
                            st.tracking_leave = false;
                        } else {
                            st.tracking_nc_leave = false;
                        }
                        if !still_inside && !st.dragging {
                            st.hovered = false;
                            st.hover_hit = 0;
                            st.hover_btn = None;
                            need_repaint = true;
                        }
                    }
                });
                if need_repaint {
                    let _ = InvalidateRect(hwnd, None, false);
                }
                return LRESULT(0);
            }
            WM_LBUTTONDOWN => {
                let lx = (l_param.0 & 0xFFFF) as i16 as i32;
                let ly = ((l_param.0 >> 16) & 0xFFFF) as i16 as i32;
                let mut cr = RECT::default();
                let _ = GetClientRect(hwnd, &mut cr);
                let w = cr.right - cr.left;
                let h = cr.bottom - cr.top;

                let mut close_now = false;
                PIN_MAP.with(|m| {
                    let mut map = m.borrow_mut();
                    let Some(st) = map.get_mut(&(hwnd.0 as isize)) else {
                        return;
                    };
                    if let Some(btn) = st.mini_bar_layout(w, h).and_then(|b| b.hit_test(lx, ly)) {
                        let cur_scale = w as f64 / st.orig_w.max(1) as f64;
                        match btn {
                            MiniBtn::ZoomOut => {
                                let ns = next_stepped_scale(cur_scale, false);
                                apply_scale_centered(hwnd, st, ns);
                            }
                            MiniBtn::Reset100 => apply_scale_centered(hwnd, st, 1.0),
                            MiniBtn::ZoomIn => {
                                let ns = next_stepped_scale(cur_scale, true);
                                apply_scale_centered(hwnd, st, ns);
                            }
                            MiniBtn::Close => close_now = true,
                        }
                        return;
                    }

                    let mut cur = POINT::default();
                    let mut wr = RECT::default();
                    let _ = GetCursorPos(&mut cur);
                    let _ = GetWindowRect(hwnd, &mut wr);
                    st.dragging = true;
                    st.drag_start_cursor = cur;
                    st.drag_start_win = POINT {
                        x: wr.left,
                        y: wr.top,
                    };
                    let _ = SetCapture(hwnd);
                });

                if close_now {
                    let _ = DestroyWindow(hwnd);
                }
                return LRESULT(0);
            }
            WM_LBUTTONUP => {
                let was_dragging = PIN_MAP.with(|m| {
                    if let Some(st) = m.borrow_mut().get_mut(&(hwnd.0 as isize)) {
                        let d = st.dragging;
                        st.dragging = false;
                        d
                    } else {
                        false
                    }
                });
                if was_dragging {
                    let _ = ReleaseCapture();
                }
                return LRESULT(0);
            }
            WM_LBUTTONDBLCLK => {
                let lx = (l_param.0 & 0xFFFF) as i16 as i32;
                let ly = ((l_param.0 >> 16) & 0xFFFF) as i16 as i32;
                let mut cr = RECT::default();
                let _ = GetClientRect(hwnd, &mut cr);
                let w = cr.right - cr.left;
                let h = cr.bottom - cr.top;

                // If user rapidly clicks +/- on mini-bar, treat double-click as another button click (never close!)
                let mut handled_bar = false;
                let mut close_now = false;
                PIN_MAP.with(|m| {
                    let mut map = m.borrow_mut();
                    let Some(st) = map.get_mut(&(hwnd.0 as isize)) else {
                        return;
                    };
                    if let Some(btn) = st.mini_bar_layout(w, h).and_then(|b| b.hit_test(lx, ly)) {
                        handled_bar = true;
                        let cur_scale = w as f64 / st.orig_w.max(1) as f64;
                        match btn {
                            MiniBtn::ZoomOut => {
                                apply_scale_centered(hwnd, st, next_stepped_scale(cur_scale, false))
                            }
                            MiniBtn::Reset100 => apply_scale_centered(hwnd, st, 1.0),
                            MiniBtn::ZoomIn => {
                                apply_scale_centered(hwnd, st, next_stepped_scale(cur_scale, true))
                            }
                            MiniBtn::Close => close_now = true,
                        }
                    }
                });

                if !handled_bar || close_now {
                    let _ = DestroyWindow(hwnd);
                }
                return LRESULT(0);
            }
            WM_MOUSEWHEEL => {
                let delta = ((w_param.0 >> 16) & 0xFFFF) as i16;
                let sx = (l_param.0 & 0xFFFF) as i16 as i32;
                let sy = ((l_param.0 >> 16) & 0xFFFF) as i16 as i32;
                let alt_down = (GetKeyState(VK_MENU.0 as i32) as u16 & 0x8000) != 0;

                PIN_MAP.with(|m| {
                    let mut map = m.borrow_mut();
                    let Some(st) = map.get_mut(&(hwnd.0 as isize)) else {
                        return;
                    };
                    if alt_down {
                        let next_op = if delta > 0 {
                            st.opacity.saturating_add(25)
                        } else {
                            st.opacity.saturating_sub(25)
                        };
                        set_pin_opacity(hwnd, st, next_op);
                    } else {
                        let mut wr = RECT::default();
                        let _ = GetWindowRect(hwnd, &mut wr);
                        let cur_scale = (wr.right - wr.left).max(1) as f64 / st.orig_w.max(1) as f64;
                        let factor = if delta > 0 { 1.10 } else { 1.0 / 1.10 };
                        apply_scale_around_point(hwnd, st, cur_scale * factor, sx, sy);
                    }
                });
                return LRESULT(0);
            }
            WM_RBUTTONUP => {
                show_pin_context_menu(hwnd);
                return LRESULT(0);
            }
            WM_KEYDOWN => {
                let vk = w_param.0 as u16;
                let ctrl_down = (GetKeyState(VK_CONTROL.0 as i32) as u16 & 0x8000) != 0;
                if vk == VK_ESCAPE.0 {
                    let _ = DestroyWindow(hwnd);
                    return LRESULT(0);
                }
                PIN_MAP.with(|m| {
                    let mut map = m.borrow_mut();
                    let Some(st) = map.get_mut(&(hwnd.0 as isize)) else {
                        return;
                    };
                    if ctrl_down && vk == b'C' as u16 {
                        copy_pin_image(st);
                        show_hud(hwnd, st, "已复制".to_string());
                        let _ = InvalidateRect(hwnd, None, false);
                    } else if ctrl_down && vk == b'S' as u16 {
                        save_pin_image(st);
                    } else if !ctrl_down && vk == b'1' as u16 {
                        apply_scale_centered(hwnd, st, 1.0);
                    } else if !ctrl_down && (vk == 0xBB || vk == 0x6B) {
                        // '+' / '='
                        let mut wr = RECT::default();
                        let _ = GetWindowRect(hwnd, &mut wr);
                        let cur_scale = (wr.right - wr.left).max(1) as f64 / st.orig_w.max(1) as f64;
                        apply_scale_centered(hwnd, st, next_stepped_scale(cur_scale, true));
                    } else if !ctrl_down && (vk == 0xBD || vk == 0x6D) {
                        // '-'
                        let mut wr = RECT::default();
                        let _ = GetWindowRect(hwnd, &mut wr);
                        let cur_scale = (wr.right - wr.left).max(1) as f64 / st.orig_w.max(1) as f64;
                        apply_scale_centered(hwnd, st, next_stepped_scale(cur_scale, false));
                    }
                });
                return LRESULT(0);
            }
            WM_TIMER => {
                if w_param.0 == TIMER_HUD_HIDE {
                    let _ = KillTimer(hwnd, TIMER_HUD_HIDE);
                    PIN_MAP.with(|m| {
                        if let Some(st) = m.borrow_mut().get_mut(&(hwnd.0 as isize)) {
                            st.hud_text = None;
                            st.hud_until = None;
                        }
                    });
                    let _ = InvalidateRect(hwnd, None, false);
                }
                return LRESULT(0);
            }
            WM_NCDESTROY => {
                let removed = PIN_MAP.with(|m| m.borrow_mut().remove(&(hwnd.0 as isize)).is_some());
                if removed {
                    PIN_COUNT.fetch_sub(1, Ordering::SeqCst);
                }
                return LRESULT(0);
            }
            _ => {}
        }
        DefWindowProcW(hwnd, msg, w_param, l_param)
    }
}
