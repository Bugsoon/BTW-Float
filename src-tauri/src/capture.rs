use crate::clipboard_watch::encode_rgb_to_jpeg_data_url;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use image::{
    codecs::png::{CompressionType, FilterType as PngFilterType, PngEncoder},
    ExtendedColorType, GenericImageView, ImageEncoder, ImageFormat, RgbImage,
};
use parking_lot::Mutex;
use serde::Serialize;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;

pub struct FrozenMonitorCapture {
    pub version: u64,
    pub monitor_x: i32,
    pub monitor_y: i32,
    pub monitor_w: i32,
    pub monitor_h: i32,
    pub raw_rgb: RgbImage,
    pub bmp_bytes: Vec<u8>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrozenCaptureMeta {
    pub version: u64,
    pub monitor_x: i32,
    pub monitor_y: i32,
    pub monitor_w: i32,
    pub monitor_h: i32,
    pub image_width: u32,
    pub image_height: u32,
    pub enable_ai: bool,
}

#[derive(Debug, Clone, Copy)]
pub struct PhysicalRect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

static FROZEN_CAPTURE: OnceLock<Mutex<Option<FrozenMonitorCapture>>> = OnceLock::new();
static CAPTURE_VERSION: AtomicU64 = AtomicU64::new(1);

fn frozen_slot() -> &'static Mutex<Option<FrozenMonitorCapture>> {
    FROZEN_CAPTURE.get_or_init(|| Mutex::new(None))
}

pub fn get_frozen_meta(enable_ai: bool) -> Option<FrozenCaptureMeta> {
    let guard = frozen_slot().lock();
    let f = guard.as_ref()?;
    let (image_width, image_height) = f.raw_rgb.dimensions();
    Some(FrozenCaptureMeta {
        version: f.version,
        monitor_x: f.monitor_x,
        monitor_y: f.monitor_y,
        monitor_w: f.monitor_w,
        monitor_h: f.monitor_h,
        image_width,
        image_height,
        enable_ai,
    })
}

pub fn get_frozen_bmp_bytes() -> Option<Vec<u8>> {
    frozen_slot().lock().as_ref().map(|f| f.bmp_bytes.clone())
}

pub fn clear_frozen_capture() {
    *frozen_slot().lock() = None;
}

/// Encodes an `RgbImage` into a bottom-up 24-bit Windows DIB (40-byte BITMAPINFOHEADER + 4-byte aligned BGR rows).
pub fn encode_rgb_to_dib24(img: &RgbImage) -> Vec<u8> {
    let (w, h) = img.dimensions();
    let row_stride = ((w as usize) * 3 + 3) & !3;
    let pixel_bytes = row_stride * (h as usize);
    let mut out = Vec::with_capacity(40 + pixel_bytes);

    // BITMAPINFOHEADER (40 bytes)
    out.extend_from_slice(&40u32.to_le_bytes()); // biSize
    out.extend_from_slice(&(w as i32).to_le_bytes()); // biWidth
    out.extend_from_slice(&(h as i32).to_le_bytes()); // biHeight (>0 = bottom-up)
    out.extend_from_slice(&1u16.to_le_bytes()); // biPlanes
    out.extend_from_slice(&24u16.to_le_bytes()); // biBitCount
    out.extend_from_slice(&0u32.to_le_bytes()); // biCompression = BI_RGB
    out.extend_from_slice(&(pixel_bytes as u32).to_le_bytes()); // biSizeImage
    out.extend_from_slice(&0i32.to_le_bytes()); // biXPelsPerMeter
    out.extend_from_slice(&0i32.to_le_bytes()); // biYPelsPerMeter
    out.extend_from_slice(&0u32.to_le_bytes()); // biClrUsed
    out.extend_from_slice(&0u32.to_le_bytes()); // biClrImportant

    let raw = img.as_raw();
    let src_row_bytes = (w as usize) * 3;
    let pad = row_stride - src_row_bytes;
    let pad_zeros = [0u8; 3];

    for y in (0..h as usize).rev() {
        let row = &raw[y * src_row_bytes..(y + 1) * src_row_bytes];
        for px in row.chunks_exact(3) {
            out.push(px[2]);
            out.push(px[1]);
            out.push(px[0]);
        }
        if pad > 0 {
            out.extend_from_slice(&pad_zeros[..pad]);
        }
    }

    out
}

/// Encodes an `RgbImage` into a standard lossless 24-bit BMP file buffer (~2-5ms for 4K, instant WebView2 decode).
pub fn encode_rgb_to_bmp24(img: &RgbImage) -> Vec<u8> {
    let dib = encode_rgb_to_dib24(img);
    let file_size = 14u32 + dib.len() as u32;
    let mut out = Vec::with_capacity(file_size as usize);
    out.extend_from_slice(b"BM");
    out.extend_from_slice(&file_size.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes()); // reserved
    out.extend_from_slice(&54u32.to_le_bytes()); // bfOffBits = 14 + 40
    out.extend_from_slice(&dib);
    out
}

/// Fast lossless PNG encoding for clipboard `"PNG"` format and local file saving.
pub fn encode_rgb_to_png_bytes(img: &RgbImage) -> Option<Vec<u8>> {
    let (w, h) = img.dimensions();
    if w == 0 || h == 0 {
        return None;
    }
    let mut buf = Vec::with_capacity((w as usize * h as usize).min(2 * 1024 * 1024));
    let enc = PngEncoder::new_with_quality(&mut buf, CompressionType::Fast, PngFilterType::Sub);
    enc.write_image(img.as_raw(), w, h, ExtendedColorType::Rgb8)
        .ok()?;
    Some(buf)
}

/// Decodes a base64 PNG string (with or without `data:image/png;base64,` prefix) into raw PNG bytes and `RgbImage`.
pub fn decode_base64_png(input: &str) -> Option<(Vec<u8>, RgbImage)> {
    let payload = input
        .strip_prefix("data:image/png;base64,")
        .unwrap_or(input)
        .trim();
    let png_bytes = BASE64.decode(payload).ok()?;
    let dyn_img = image::load_from_memory_with_format(&png_bytes, ImageFormat::Png).ok()?;
    Some((png_bytes, dyn_img.to_rgb8()))
}

/// Computes the exact physical screen rectangle for a normalized `[0.0..1.0]` crop on the current frozen monitor.
pub fn crop_frozen_rgb(
    x_ratio: f64,
    y_ratio: f64,
    w_ratio: f64,
    h_ratio: f64,
    consume: bool,
) -> Option<(RgbImage, PhysicalRect)> {
    let mut guard = frozen_slot().lock();
    let frozen_ref = guard.as_ref()?;
    let (img_w, img_h) = frozen_ref.raw_rgb.dimensions();

    let rx = x_ratio.clamp(0.0, 1.0);
    let ry = y_ratio.clamp(0.0, 1.0);
    let rw = w_ratio.clamp(0.0, 1.0 - rx);
    let rh = h_ratio.clamp(0.0, 1.0 - ry);

    let px = ((rx * img_w as f64).round() as u32).min(img_w.saturating_sub(1));
    let py = ((ry * img_h as f64).round() as u32).min(img_h.saturating_sub(1));
    let pw = ((rw * img_w as f64).round() as u32)
        .max(4)
        .min(img_w - px);
    let ph = ((rh * img_h as f64).round() as u32)
        .max(4)
        .min(img_h - py);

    let cropped = frozen_ref.raw_rgb.view(px, py, pw, ph).to_image();
    let screen_rect = PhysicalRect {
        x: frozen_ref.monitor_x + px as i32,
        y: frozen_ref.monitor_y + py as i32,
        w: pw as i32,
        h: ph as i32,
    };

    if consume {
        *guard = None;
    }

    Some((cropped, screen_rect))
}

/// Computes only the physical screen rectangle for a normalized crop without cloning pixels (used when annotated PNG is supplied).
pub fn resolve_frozen_physical_rect(
    x_ratio: f64,
    y_ratio: f64,
    w_ratio: f64,
    h_ratio: f64,
    consume: bool,
) -> Option<PhysicalRect> {
    let mut guard = frozen_slot().lock();
    let frozen_ref = guard.as_ref()?;
    let (img_w, img_h) = frozen_ref.raw_rgb.dimensions();

    let rx = x_ratio.clamp(0.0, 1.0);
    let ry = y_ratio.clamp(0.0, 1.0);
    let rw = w_ratio.clamp(0.0, 1.0 - rx);
    let rh = h_ratio.clamp(0.0, 1.0 - ry);

    let px = ((rx * img_w as f64).round() as u32).min(img_w.saturating_sub(1));
    let py = ((ry * img_h as f64).round() as u32).min(img_h.saturating_sub(1));
    let pw = ((rw * img_w as f64).round() as u32)
        .max(4)
        .min(img_w - px);
    let ph = ((rh * img_h as f64).round() as u32)
        .max(4)
        .min(img_h - py);

    let rect = PhysicalRect {
        x: frozen_ref.monitor_x + px as i32,
        y: frozen_ref.monitor_y + py as i32,
        w: pw as i32,
        h: ph as i32,
    };

    if consume {
        *guard = None;
    }

    Some(rect)
}

/// Captures the full monitor containing `(cursor_x, cursor_y)` into `FROZEN_CAPTURE`
/// and returns its metadata (with lossless BMP ready for instant WebView2 display).
pub fn freeze_monitor_at_point(
    cursor_x: i32,
    cursor_y: i32,
    enable_ai: bool,
) -> Option<FrozenCaptureMeta> {
    #[cfg(windows)]
    {
        let (mx, my, mw, mh) = imp::get_monitor_full_rect(cursor_x, cursor_y)?;
        let raw = imp::bitblt_screen_rect(mx, my, mw, mh)?;
        let (image_width, image_height) = raw.dimensions();
        let bmp_bytes = encode_rgb_to_bmp24(&raw);
        let version = CAPTURE_VERSION.fetch_add(1, Ordering::SeqCst);

        *frozen_slot().lock() = Some(FrozenMonitorCapture {
            version,
            monitor_x: mx,
            monitor_y: my,
            monitor_w: mw,
            monitor_h: mh,
            raw_rgb: raw,
            bmp_bytes,
        });

        Some(FrozenCaptureMeta {
            version,
            monitor_x: mx,
            monitor_y: my,
            monitor_w: mw,
            monitor_h: mh,
            image_width,
            image_height,
            enable_ai,
        })
    }
    #[cfg(not(windows))]
    {
        let _ = (cursor_x, cursor_y, enable_ai);
        None
    }
}

/// Captures the foreground active window cleanly using DWM extended frame bounds.
pub fn capture_foreground_window_jpeg() -> Option<String> {
    #[cfg(windows)]
    {
        let (x, y, w, h) = imp::get_foreground_window_bounds()?;
        let rgb = imp::bitblt_screen_rect(x, y, w, h)?;
        encode_rgb_to_jpeg_data_url(rgb, 1920, 86)
    }
    #[cfg(not(windows))]
    {
        None
    }
}

/// Loads a dropped local image file and encodes it as a resized JPEG data URL.
pub fn load_dropped_image_file(path: &std::path::Path) -> Option<String> {
    let img = image::open(path).ok()?;
    encode_rgb_to_jpeg_data_url(img.to_rgb8(), 1920, 86)
}

/// Opens a native Windows Save File dialog (defaulting to timestamped PNG) and writes `png_bytes`.
/// Returns `Ok(Some(saved_path))`, `Ok(None)` if cancelled, or `Err(reason)` on I/O failure.
pub fn save_png_with_dialog(png_bytes: &[u8]) -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        let Some(path) = imp::pick_save_png_path() else {
            return Ok(None);
        };
        std::fs::write(&path, png_bytes).map_err(|e| format!("保存截图失败: {e}"))?;
        Ok(Some(path))
    }
    #[cfg(not(windows))]
    {
        let _ = png_bytes;
        Err("仅支持 Windows 平台".to_string())
    }
}

#[cfg(windows)]
pub fn wait_dwm_flush() {
    unsafe {
        let _ = windows::Win32::Graphics::Dwm::DwmFlush();
    }
}

#[cfg(not(windows))]
pub fn wait_dwm_flush() {}

#[cfg(test)]
mod tests {
    use super::{
        crop_frozen_rgb, decode_base64_png, encode_rgb_to_bmp24, encode_rgb_to_png_bytes,
        frozen_slot, FrozenMonitorCapture,
    };
    use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
    use image::{Rgb, RgbImage};

    #[test]
    fn crops_normalized_ratios_and_preserves_screen_coords() {
        let mut img = RgbImage::new(200, 100);
        for y in 0..100 {
            for x in 0..200 {
                img.put_pixel(x, y, Rgb([(x % 255) as u8, (y % 255) as u8, 128]));
            }
        }
        let bmp = encode_rgb_to_bmp24(&img);
        assert_eq!(&bmp[0..2], b"BM");

        *frozen_slot().lock() = Some(FrozenMonitorCapture {
            version: 1,
            monitor_x: -1920,
            monitor_y: 0,
            monitor_w: 200,
            monitor_h: 100,
            raw_rgb: img,
            bmp_bytes: bmp,
        });

        let (cropped, rect) =
            crop_frozen_rgb(0.25, 0.2, 0.5, 0.5, true).expect("should crop lossless rgb");
        assert_eq!(cropped.dimensions(), (100, 50));
        assert_eq!(rect.x, -1870);
        assert_eq!(rect.y, 20);
        assert_eq!(rect.w, 100);
        assert_eq!(rect.h, 50);
        assert!(frozen_slot().lock().is_none());

        let png = encode_rgb_to_png_bytes(&cropped).expect("png encode");
        let b64 = format!("data:image/png;base64,{}", BASE64.encode(&png));
        let (_raw_png, decoded) = decode_base64_png(&b64).expect("png decode");
        assert_eq!(decoded.dimensions(), (100, 50));
    }
}

#[cfg(windows)]
mod imp {
    use image::RgbImage;
    use std::ffi::c_void;
    use std::mem::size_of;
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{HWND, POINT, RECT};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
        GetDIBits, GetMonitorInfoW, MonitorFromPoint, ReleaseDC, SelectObject, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, MONITORINFO, MONITOR_DEFAULTTONEAREST, SRCCOPY,
    };
    use windows::Win32::System::SystemInformation::GetLocalTime;
    use windows::Win32::UI::Controls::Dialogs::{
        GetSaveFileNameW, OFN_NOCHANGEDIR, OFN_OVERWRITEPROMPT, OFN_PATHMUSTEXIST, OPENFILENAMEW,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowRect};

    pub fn get_monitor_full_rect(x: i32, y: i32) -> Option<(i32, i32, i32, i32)> {
        unsafe {
            let hmon = MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST);
            let mut info = MONITORINFO {
                cbSize: size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if !GetMonitorInfoW(hmon, &mut info).as_bool() {
                return None;
            }
            let r = info.rcMonitor;
            let w = r.right - r.left;
            let h = r.bottom - r.top;
            if w <= 0 || h <= 0 {
                return None;
            }
            Some((r.left, r.top, w, h))
        }
    }

    pub fn get_foreground_window_bounds() -> Option<(i32, i32, i32, i32)> {
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.0.is_null() {
                return None;
            }
            let mut rect = RECT::default();
            let hr = DwmGetWindowAttribute(
                hwnd,
                DWMWA_EXTENDED_FRAME_BOUNDS,
                (&mut rect as *mut RECT).cast::<c_void>(),
                size_of::<RECT>() as u32,
            );
            if hr.is_err() && GetWindowRect(hwnd, &mut rect).is_err() {
                return None;
            }
            let w = rect.right - rect.left;
            let h = rect.bottom - rect.top;
            if w <= 16 || h <= 16 {
                return None;
            }
            Some((rect.left, rect.top, w, h))
        }
    }

    pub fn bitblt_screen_rect(x: i32, y: i32, width: i32, height: i32) -> Option<RgbImage> {
        if width <= 0 || height <= 0 {
            return None;
        }
        unsafe {
            let screen_dc = GetDC(HWND(std::ptr::null_mut()));
            if screen_dc.is_invalid() {
                return None;
            }
            let mem_dc = CreateCompatibleDC(screen_dc);
            if mem_dc.is_invalid() {
                let _ = ReleaseDC(HWND(std::ptr::null_mut()), screen_dc);
                return None;
            }
            let bmp = CreateCompatibleBitmap(screen_dc, width, height);
            if bmp.is_invalid() {
                let _ = DeleteDC(mem_dc);
                let _ = ReleaseDC(HWND(std::ptr::null_mut()), screen_dc);
                return None;
            }

            let old = SelectObject(mem_dc, bmp);
            let ok = BitBlt(mem_dc, 0, 0, width, height, screen_dc, x, y, SRCCOPY).is_ok();

            let mut out = None;
            if ok {
                let mut bmi = BITMAPINFO {
                    bmiHeader: BITMAPINFOHEADER {
                        biSize: size_of::<BITMAPINFOHEADER>() as u32,
                        biWidth: width,
                        biHeight: -height, // top-down
                        biPlanes: 1,
                        biBitCount: 32,
                        biCompression: BI_RGB.0,
                        ..Default::default()
                    },
                    ..Default::default()
                };
                let mut bgra = vec![0u8; (width as usize) * (height as usize) * 4];
                let lines = GetDIBits(
                    mem_dc,
                    bmp,
                    0,
                    height as u32,
                    Some(bgra.as_mut_ptr().cast()),
                    &mut bmi,
                    DIB_RGB_COLORS,
                );
                if lines > 0 {
                    let mut rgb = Vec::with_capacity((width as usize) * (height as usize) * 3);
                    for px in bgra.as_chunks::<4>().0 {
                        rgb.push(px[2]);
                        rgb.push(px[1]);
                        rgb.push(px[0]);
                    }
                    out = RgbImage::from_raw(width as u32, height as u32, rgb);
                }
            }

            let _ = SelectObject(mem_dc, old);
            let _ = DeleteObject(bmp);
            let _ = DeleteDC(mem_dc);
            let _ = ReleaseDC(HWND(std::ptr::null_mut()), screen_dc);
            out
        }
    }

    pub fn pick_save_png_path() -> Option<String> {
        unsafe {
            let st = GetLocalTime();
            let default_name = format!(
                "BTW_{:04}{:02}{:02}_{:02}{:02}{:02}.png",
                st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute, st.wSecond
            );

            let mut file_buf = vec![0u16; 4096];
            for (i, ch) in default_name.encode_utf16().enumerate() {
                if i + 1 < file_buf.len() {
                    file_buf[i] = ch;
                }
            }

            let init_dir_wide: Option<Vec<u16>> = dirs::picture_dir()
                .or_else(dirs::desktop_dir)
                .map(|p| {
                    p.to_string_lossy()
                        .encode_utf16()
                        .chain(std::iter::once(0))
                        .collect()
                });

            let filter: Vec<u16> = "PNG 图片 (*.png)\0*.png\0所有文件 (*.*)\0*.*\0\0"
                .encode_utf16()
                .collect();
            let def_ext: Vec<u16> = "png\0".encode_utf16().collect();
            let title: Vec<u16> = "保存截图\0".encode_utf16().collect();

            let mut ofn = OPENFILENAMEW {
                lStructSize: size_of::<OPENFILENAMEW>() as u32,
                lpstrFilter: PCWSTR(filter.as_ptr()),
                nFilterIndex: 1,
                lpstrFile: PWSTR(file_buf.as_mut_ptr()),
                nMaxFile: file_buf.len() as u32,
                lpstrInitialDir: init_dir_wide
                    .as_ref()
                    .map(|v| PCWSTR(v.as_ptr()))
                    .unwrap_or(PCWSTR::null()),
                lpstrTitle: PCWSTR(title.as_ptr()),
                Flags: OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR,
                lpstrDefExt: PCWSTR(def_ext.as_ptr()),
                ..Default::default()
            };

            if !GetSaveFileNameW(&mut ofn).as_bool() {
                return None;
            }

            let nul = file_buf.iter().position(|&c| c == 0).unwrap_or(file_buf.len());
            let mut selected = String::from_utf16_lossy(&file_buf[..nul]);
            if selected.is_empty() {
                return None;
            }
            if !selected.to_ascii_lowercase().ends_with(".png") {
                selected.push_str(".png");
            }
            Some(selected)
        }
    }
}
