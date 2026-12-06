import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowUpRight,
  Check,
  Download,
  Grid2x2,
  Pencil,
  Pin,
  Sparkles,
  Square,
  Type,
  Undo2,
  X,
} from "lucide-react";
import {
  ANNOTATION_COLORS,
  compositeAnnotatedCropPng,
  fontSizeForPreset,
  mosaicSpecForPreset,
  renderAnnotations,
  strokeWidthForPreset,
  type AnnotationItem,
  type AnnotationTool,
  type SizePreset,
} from "../lib/annotations";
import {
  cancelRegionCapture,
  completeRegionCapture,
  getFrozenCaptureBmp,
  getFrozenCaptureMeta,
  revealCaptureWindow,
} from "../lib/commands";
import type { CaptureAction, FrozenCaptureMeta } from "../types/app";

export interface SelectionRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

type InteractionState =
  | { type: "draw"; startX: number; startY: number }
  | { type: "move"; startX: number; startY: number; orig: SelectionRect }
  | {
      type: "resize";
      handle: ResizeHandle;
      startX: number;
      startY: number;
      orig: SelectionRect;
    }
  | { type: "annotate" };

interface ActiveTextDraft {
  id: number;
  cssX: number;
  cssY: number;
  physX: number;
  physY: number;
  value: string;
  createdAt: number;
}

const MIN_SELECTION_PX = 8;

const HANDLE_SPECS: Array<{
  id: ResizeHandle;
  cursor: string;
  style: React.CSSProperties;
}> = [
  { id: "nw", cursor: "nwse-resize", style: { left: -5, top: -5 } },
  {
    id: "n",
    cursor: "ns-resize",
    style: { left: "50%", top: -5, transform: "translateX(-50%)" },
  },
  { id: "ne", cursor: "nesw-resize", style: { right: -5, top: -5 } },
  {
    id: "e",
    cursor: "ew-resize",
    style: { right: -5, top: "50%", transform: "translateY(-50%)" },
  },
  { id: "se", cursor: "nwse-resize", style: { right: -5, bottom: -5 } },
  {
    id: "s",
    cursor: "ns-resize",
    style: { left: "50%", bottom: -5, transform: "translateX(-50%)" },
  },
  { id: "sw", cursor: "nesw-resize", style: { left: -5, bottom: -5 } },
  {
    id: "w",
    cursor: "ew-resize",
    style: { left: -5, top: "50%", transform: "translateY(-50%)" },
  },
];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function normalizeBox(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  vw: number,
  vh: number
): SelectionRect {
  const cx1 = clamp(x1, 0, vw);
  const cy1 = clamp(y1, 0, vh);
  const cx2 = clamp(x2, 0, vw);
  const cy2 = clamp(y2, 0, vh);
  const x = Math.min(cx1, cx2);
  const y = Math.min(cy1, cy2);
  return {
    x,
    y,
    w: Math.abs(cx2 - cx1),
    h: Math.abs(cy2 - cy1),
  };
}

export function CaptureWindow() {
  const [meta, setMeta] = useState<FrozenCaptureMeta | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [rect, setRect] = useState<SelectionRect | null>(null);
  const [interaction, setInteraction] = useState<InteractionState | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Annotation layer state
  const [activeTool, setActiveTool] = useState<AnnotationTool | null>(null);
  const [color, setColor] = useState<string>(ANNOTATION_COLORS[0]);
  const [sizePreset, setSizePreset] = useState<SizePreset>("md");
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const [draftAnnotation, setDraftAnnotation] = useState<AnnotationItem | null>(null);
  const [textDraft, setTextDraft] = useState<ActiveTextDraft | null>(null);

  const objectUrlRef = useRef<string | null>(null);
  const baseImgRef = useRef<HTMLImageElement | null>(null);
  const basePixelsRef = useRef<ImageData | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const textInputRef = useRef<HTMLTextAreaElement | null>(null);

  const interactionRef = useRef<InteractionState | null>(null);
  const rectRef = useRef<SelectionRect | null>(null);
  const metaRef = useRef<FrozenCaptureMeta | null>(null);
  const submittingRef = useRef(false);
  const activeToolRef = useRef<AnnotationTool | null>(null);
  const annotationsRef = useRef<AnnotationItem[]>([]);
  const draftAnnotationRef = useRef<AnnotationItem | null>(null);
  const textDraftRef = useRef<ActiveTextDraft | null>(null);
  const colorRef = useRef<string>(color);
  const sizePresetRef = useRef<SizePreset>(sizePreset);

  interactionRef.current = interaction;
  rectRef.current = rect;
  metaRef.current = meta;
  submittingRef.current = submitting;
  activeToolRef.current = activeTool;
  annotationsRef.current = annotations;
  draftAnnotationRef.current = draftAnnotation;
  textDraftRef.current = textDraft;
  colorRef.current = color;
  sizePresetRef.current = sizePreset;

  const getScaleFactors = useCallback(() => {
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    const imgW = metaRef.current?.imageWidth ?? Math.round(vw * (window.devicePixelRatio || 1));
    const imgH = metaRef.current?.imageHeight ?? Math.round(vh * (window.devicePixelRatio || 1));
    return { vw, vh, imgW, imgH, sx: imgW / vw, sy: imgH / vh };
  }, []);

  const ensureBasePixels = useCallback((): ImageData | null => {
    if (basePixelsRef.current) return basePixelsRef.current;
    const img = baseImgRef.current;
    if (!img || !img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) {
      return null;
    }
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height);
    basePixelsRef.current = data;
    return data;
  }, []);

  const resetAllState = useCallback(() => {
    setRect(null);
    setInteraction(null);
    setSubmitting(false);
    setActiveTool(null);
    setAnnotations([]);
    setDraftAnnotation(null);
    setTextDraft(null);
    basePixelsRef.current = null;
  }, []);

  const revokeCurrentPreview = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    basePixelsRef.current = null;
    setPreviewUrl(null);
  }, []);

  const loadFrame = useCallback(
    async (incomingMeta: FrozenCaptureMeta | null) => {
      resetAllState();
      setMeta(incomingMeta);
      if (!incomingMeta) {
        revokeCurrentPreview();
        return;
      }
      try {
        const buf = await getFrozenCaptureBmp();
        if (!buf || buf.byteLength === 0) {
          void revealCaptureWindow(incomingMeta.version);
          return;
        }
        const blob = new Blob([buf], { type: "image/bmp" });
        const nextUrl = URL.createObjectURL(blob);

        // Pre-decode lossless bitmap offscreen before revealing the transparent overlay window
        const preloader = new Image();
        preloader.src = nextUrl;
        await preloader.decode().catch(() => {});

        if (objectUrlRef.current) {
          URL.revokeObjectURL(objectUrlRef.current);
        }
        objectUrlRef.current = nextUrl;
        setPreviewUrl(nextUrl);

        // Allow React & WebView2 compositor to commit the decoded frame before showing HWND
        await Promise.race([
          new Promise<void>((resolve) =>
            window.requestAnimationFrame(() =>
              window.requestAnimationFrame(() => resolve())
            )
          ),
          new Promise<void>((resolve) => window.setTimeout(resolve, 28)),
        ]);
        void revealCaptureWindow(incomingMeta.version);
      } catch {
        void revealCaptureWindow(incomingMeta.version);
      }
    },
    [resetAllState, revokeCurrentPreview]
  );

  const commitTextDraft = useCallback((): AnnotationItem[] => {
    const draft = textDraftRef.current;
    if (!draft) return annotationsRef.current;
    setTextDraft(null);
    const trimmed = draft.value.replace(/\s+$/, "");
    if (!trimmed) return annotationsRef.current;
    const { sx } = getScaleFactors();
    const item: AnnotationItem = {
      kind: "text",
      x: draft.physX,
      y: draft.physY,
      text: trimmed,
      color: colorRef.current,
      fontSize: fontSizeForPreset(sizePresetRef.current, sx),
    };
    const next = [...annotationsRef.current, item];
    annotationsRef.current = next;
    setAnnotations(next);
    return next;
  }, [getScaleFactors]);

  const triggerExport = useCallback(
    (action: CaptureAction) => {
      const curRect = rectRef.current;
      if (!curRect || curRect.w < MIN_SELECTION_PX || curRect.h < MIN_SELECTION_PX) {
        return;
      }
      if (action === "ask_ai" && metaRef.current && !metaRef.current.enableAi) {
        return;
      }
      if (submittingRef.current) return;
      setSubmitting(true);

      const finalItems = commitTextDraft();
      const { vw, vh, imgW, imgH } = getScaleFactors();

      const xRatio = curRect.x / vw;
      const yRatio = curRect.y / vh;
      const wRatio = curRect.w / vw;
      const hRatio = curRect.h / vh;

      let annotatedPng: string | null = null;
      if (finalItems.length > 0 && baseImgRef.current && baseImgRef.current.complete) {
        const cropPx = Math.min(Math.round(xRatio * imgW), Math.max(0, imgW - 1));
        const cropPy = Math.min(Math.round(yRatio * imgH), Math.max(0, imgH - 1));
        const cropPw = Math.min(Math.max(4, Math.round(wRatio * imgW)), imgW - cropPx);
        const cropPh = Math.min(Math.max(4, Math.round(hRatio * imgH)), imgH - cropPy);
        const hasMosaic = finalItems.some((it) => it.kind === "mosaic");
        const pixels = hasMosaic ? ensureBasePixels() : basePixelsRef.current;
        annotatedPng = compositeAnnotatedCropPng(
          baseImgRef.current,
          pixels,
          cropPx,
          cropPy,
          cropPw,
          cropPh,
          finalItems
        );
      }

      void completeRegionCapture(action, xRatio, yRatio, wRatio, hRatio, annotatedPng);
    },
    [commitTextDraft, ensureBasePixels, getScaleFactors]
  );

  // Focus textarea reliably after mount (preventing initial mousedown from blurring it)
  useEffect(() => {
    if (!textDraft) return;
    const raf = window.requestAnimationFrame(() => {
      const el = textInputRef.current;
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [textDraft?.id]);

  // Listen for pre-warmed window lifecycle events & initial mount load
  useEffect(() => {
    void getFrozenCaptureMeta().then((m) => {
      if (m) {
        void loadFrame(m);
      }
    });

    const unlistenReady = listen<FrozenCaptureMeta>("capture:ready", (ev) => {
      void loadFrame(ev.payload);
    });
    const unlistenReset = listen("capture:reset", () => {
      resetAllState();
      setMeta(null);
      revokeCurrentPreview();
    });

    return () => {
      void unlistenReady.then((fn) => fn());
      void unlistenReset.then((fn) => fn());
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, [loadFrame, resetAllState, revokeCurrentPreview]);

  // Repaint live 1:1 physical annotation preview canvas whenever selection or annotations change
  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas || !rect) return;
    const { vw, vh, imgW, imgH } = getScaleFactors();
    const cropPx = Math.min(Math.round((rect.x / vw) * imgW), Math.max(0, imgW - 1));
    const cropPy = Math.min(Math.round((rect.y / vh) * imgH), Math.max(0, imgH - 1));
    const cropPw = Math.min(Math.max(1, Math.round((rect.w / vw) * imgW)), imgW - cropPx);
    const cropPh = Math.min(Math.max(1, Math.round((rect.h / vh) * imgH)), imgH - cropPy);

    if (canvas.width !== cropPw) canvas.width = cropPw;
    if (canvas.height !== cropPh) canvas.height = cropPh;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, cropPw, cropPh);

    const allItems = draftAnnotation ? [...annotations, draftAnnotation] : annotations;
    if (allItems.length === 0) return;

    const needsPixels = allItems.some((it) => it.kind === "mosaic");
    const pixels = needsPixels ? ensureBasePixels() : basePixelsRef.current;

    ctx.save();
    ctx.translate(-cropPx, -cropPy);
    renderAnnotations(ctx, allItems, pixels);
    ctx.restore();
  }, [rect, annotations, draftAnnotation, getScaleFactors, ensureBasePixels]);

  // Global mouse move / up tracking
  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      const act = interactionRef.current;
      if (!act) return;

      const { vw, vh, sx, sy } = getScaleFactors();

      if (act.type === "draw") {
        setRect(normalizeBox(act.startX, act.startY, e.clientX, e.clientY, vw, vh));
        return;
      }

      if (act.type === "annotate") {
        const curRect = rectRef.current;
        if (!curRect) return;
        const cx = clamp(e.clientX, curRect.x, curRect.x + curRect.w);
        const cy = clamp(e.clientY, curRect.y, curRect.y + curRect.h);
        const px = cx * sx;
        const py = cy * sy;

        setDraftAnnotation((prev) => {
          if (!prev) return prev;
          if (prev.kind === "rect" || prev.kind === "arrow") {
            return { ...prev, x2: px, y2: py };
          }
          if (prev.kind === "brush" || prev.kind === "mosaic") {
            const last = prev.points[prev.points.length - 1];
            if (last && Math.hypot(px - last.x, py - last.y) < 1.5) {
              return prev;
            }
            return { ...prev, points: [...prev.points, { x: px, y: py }] };
          }
          return prev;
        });
        return;
      }

      const dx = e.clientX - act.startX;
      const dy = e.clientY - act.startY;

      if (act.type === "move") {
        const nextX = clamp(act.orig.x + dx, 0, Math.max(0, vw - act.orig.w));
        const nextY = clamp(act.orig.y + dy, 0, Math.max(0, vh - act.orig.h));
        setRect({ x: nextX, y: nextY, w: act.orig.w, h: act.orig.h });
        return;
      }

      if (act.type === "resize") {
        let left = act.orig.x;
        let top = act.orig.y;
        let right = act.orig.x + act.orig.w;
        let bottom = act.orig.y + act.orig.h;

        if (act.handle.includes("w")) left += dx;
        if (act.handle.includes("e")) right += dx;
        if (act.handle.includes("n")) top += dy;
        if (act.handle.includes("s")) bottom += dy;

        setRect(normalizeBox(left, top, right, bottom, vw, vh));
      }
    };

    const onMouseUp = () => {
      const act = interactionRef.current;
      if (!act) return;

      if (act.type === "annotate") {
        const finished = draftAnnotationRef.current;
        setDraftAnnotation(null);
        setInteraction(null);
        if (finished) {
          const valid =
            finished.kind === "rect" || finished.kind === "arrow"
              ? Math.hypot(finished.x2 - finished.x1, finished.y2 - finished.y1) >= 4
              : finished.kind === "brush" || finished.kind === "mosaic"
              ? finished.points.length >= 1
              : true;
          if (valid) {
            setAnnotations((prev) => [...prev, finished]);
          }
        }
        return;
      }

      setInteraction(null);
      const cur = rectRef.current;
      if (cur && (cur.w < MIN_SELECTION_PX || cur.h < MIN_SELECTION_PX)) {
        setRect(null);
      }
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [getScaleFactors]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // While editing inline text box, let textarea own keys except Escape
      if (textDraftRef.current) {
        if (e.key === "Escape") {
          e.preventDefault();
          setTextDraft(null);
        }
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        void cancelRegionCapture();
        return;
      }

      const keyLower = e.key.toLowerCase();

      // Ctrl+Z undo annotation
      if ((e.ctrlKey || e.metaKey) && keyLower === "z") {
        if (annotationsRef.current.length > 0) {
          e.preventDefault();
          setAnnotations((prev) => prev.slice(0, -1));
        }
        return;
      }

      const cur = rectRef.current;
      if (!cur || interactionRef.current) return;

      if (e.key === "Enter" || ((e.ctrlKey || e.metaKey) && keyLower === "c")) {
        e.preventDefault();
        triggerExport("copy");
        return;
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === "s") {
        e.preventDefault();
        triggerExport("save");
        return;
      }
      if (!e.ctrlKey && !e.altKey && !e.metaKey) {
        if (keyLower === "t" || keyLower === "p") {
          e.preventDefault();
          triggerExport("pin");
          return;
        }
        if (keyLower === "a") {
          if (metaRef.current?.enableAi !== false) {
            e.preventDefault();
            triggerExport("ask_ai");
          }
          return;
        }
        if (keyLower === "r") {
          e.preventDefault();
          setActiveTool((t) => (t === "rect" ? null : "rect"));
          return;
        }
        if (keyLower === "w") {
          e.preventDefault();
          setActiveTool((t) => (t === "arrow" ? null : "arrow"));
          return;
        }
        if (keyLower === "b") {
          e.preventDefault();
          setActiveTool((t) => (t === "brush" ? null : "brush"));
          return;
        }
        if (keyLower === "m") {
          e.preventDefault();
          setActiveTool((t) => (t === "mosaic" ? null : "mosaic"));
          return;
        }
        if (keyLower === "x") {
          e.preventDefault();
          setActiveTool((t) => (t === "text" ? null : "text"));
          return;
        }
      }

      // 1px arrow nudge (Shift + Arrow resizes width/height)
      if (
        e.key === "ArrowLeft" ||
        e.key === "ArrowRight" ||
        e.key === "ArrowUp" ||
        e.key === "ArrowDown"
      ) {
        e.preventDefault();
        const vw = Math.max(1, window.innerWidth);
        const vh = Math.max(1, window.innerHeight);
        const step = 1;
        setRect((prev) => {
          if (!prev) return prev;
          if (e.shiftKey) {
            let w = prev.w;
            let h = prev.h;
            if (e.key === "ArrowLeft") w = Math.max(MIN_SELECTION_PX, w - step);
            if (e.key === "ArrowRight") w = Math.min(vw - prev.x, w + step);
            if (e.key === "ArrowUp") h = Math.max(MIN_SELECTION_PX, h - step);
            if (e.key === "ArrowDown") h = Math.min(vh - prev.y, h + step);
            return { ...prev, w, h };
          } else {
            let x = prev.x;
            let y = prev.y;
            if (e.key === "ArrowLeft") x = Math.max(0, x - step);
            if (e.key === "ArrowRight") x = Math.min(vw - prev.w, x + step);
            if (e.key === "ArrowUp") y = Math.max(0, y - step);
            if (e.key === "ArrowDown") y = Math.min(vh - prev.h, y + step);
            return { ...prev, x, y };
          }
        });
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [triggerExport]);

  const handleRightClickStep = () => {
    if (textDraftRef.current) {
      setTextDraft(null);
      return;
    }
    if (activeToolRef.current) {
      setActiveTool(null);
      return;
    }
    if (rectRef.current) {
      setRect(null);
      setInteraction(null);
      setAnnotations([]);
      setDraftAnnotation(null);
      return;
    }
    void cancelRegionCapture();
  };

  const handleBackdropMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button === 2) {
      e.preventDefault();
      handleRightClickStep();
      return;
    }
    if (e.button !== 0) return;
    if (textDraftRef.current) {
      commitTextDraft();
      return;
    }
    setActiveTool(null);
    setAnnotations([]);
    setDraftAnnotation(null);
    setRect({ x: e.clientX, y: e.clientY, w: 0, h: 0 });
    setInteraction({ type: "draw", startX: e.clientX, startY: e.clientY });
  };

  const handleSelectionMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button === 2) {
      e.preventDefault();
      e.stopPropagation();
      handleRightClickStep();
      return;
    }
    if (e.button !== 0 || !rect) return;
    e.stopPropagation();

    const tool = activeToolRef.current;
    if (!tool) {
      if (textDraftRef.current) {
        commitTextDraft();
      }
      setInteraction({
        type: "move",
        startX: e.clientX,
        startY: e.clientY,
        orig: rect,
      });
      return;
    }

    const { sx, sy } = getScaleFactors();
    const px = e.clientX * sx;
    const py = e.clientY * sy;

    if (tool === "text") {
      // Prevent browser default mousedown focus shift so the newly mounted textarea stays focused
      e.preventDefault();
      commitTextDraft();
      setTextDraft({
        id: Date.now(),
        cssX: e.clientX - rect.x,
        cssY: e.clientY - rect.y,
        physX: px,
        physY: py,
        value: "",
        createdAt: performance.now(),
      });
      return;
    }

    if (textDraftRef.current) {
      commitTextDraft();
    }

    const strokeWidth = strokeWidthForPreset(sizePresetRef.current, sx);
    if (tool === "rect") {
      setDraftAnnotation({
        kind: "rect",
        x1: px,
        y1: py,
        x2: px,
        y2: py,
        color: colorRef.current,
        strokeWidth,
      });
    } else if (tool === "arrow") {
      setDraftAnnotation({
        kind: "arrow",
        x1: px,
        y1: py,
        x2: px,
        y2: py,
        color: colorRef.current,
        strokeWidth,
      });
    } else if (tool === "brush") {
      setDraftAnnotation({
        kind: "brush",
        points: [{ x: px, y: py }],
        color: colorRef.current,
        strokeWidth,
      });
    } else if (tool === "mosaic") {
      ensureBasePixels();
      const spec = mosaicSpecForPreset(sizePresetRef.current, sx);
      setDraftAnnotation({
        kind: "mosaic",
        points: [{ x: px, y: py }],
        brushRadius: spec.brushRadius,
        blockSize: spec.blockSize,
      });
    }
    setInteraction({ type: "annotate" });
  };

  const handleResizeMouseDown = (
    handle: ResizeHandle,
    e: React.MouseEvent<HTMLDivElement>
  ) => {
    if (e.button !== 0 || !rect) return;
    e.stopPropagation();
    if (textDraftRef.current) {
      commitTextDraft();
    }
    setInteraction({
      type: "resize",
      handle,
      startX: e.clientX,
      startY: e.clientY,
      orig: rect,
    });
  };

  const vw = Math.max(1, window.innerWidth);
  const vh = Math.max(1, window.innerHeight);
  const physW = rect
    ? Math.max(
        1,
        Math.round(
          (rect.w / vw) * (meta?.imageWidth ?? vw * (window.devicePixelRatio || 1))
        )
      )
    : 0;
  const physH = rect
    ? Math.max(
        1,
        Math.round(
          (rect.h / vh) * (meta?.imageHeight ?? vh * (window.devicePixelRatio || 1))
        )
      )
    : 0;

  const enableAi = meta?.enableAi !== false;
  const showToolbar =
    !!rect &&
    (!interaction || interaction.type === "annotate") &&
    rect.w >= MIN_SELECTION_PX &&
    rect.h >= MIN_SELECTION_PX;

  // Smart toolbar placement: below-right -> above-right -> inside bottom-right
  const estToolbarW = enableAi ? 460 : 395;
  const estToolbarH = 38;
  const subBarH = activeTool ? 34 : 0;
  let toolbarLeft = 8;
  let toolbarTop = 8;
  let subBarBelow = true;

  if (rect) {
    toolbarLeft = clamp(rect.x + rect.w - estToolbarW, 8, Math.max(8, vw - estToolbarW - 8));
    if (rect.y + rect.h + 8 + estToolbarH + (subBarH ? subBarH + 6 : 0) <= vh - 8) {
      toolbarTop = rect.y + rect.h + 8;
      subBarBelow = true;
    } else if (rect.y - 8 - estToolbarH - (subBarH ? subBarH + 6 : 0) >= 8) {
      toolbarTop = rect.y - 8 - estToolbarH;
      subBarBelow = false;
    } else if (rect.y + rect.h + 8 + estToolbarH <= vh - 8) {
      toolbarTop = rect.y + rect.h + 8;
      subBarBelow = false;
    } else {
      toolbarTop = clamp(
        rect.y + rect.h - estToolbarH - 8,
        8,
        Math.max(8, vh - estToolbarH - 8)
      );
      subBarBelow = false;
    }
  }

  const selectionCursor =
    activeTool === "text"
      ? "text"
      : activeTool
      ? "crosshair"
      : interaction?.type === "move"
      ? "grabbing"
      : "move";

  const cssTextFontSize =
    sizePreset === "sm" ? 16 : sizePreset === "md" ? 22 : 30;

  const toggleTool = (tool: AnnotationTool) => {
    if (textDraftRef.current) {
      commitTextDraft();
    }
    setActiveTool((prev) => (prev === tool ? null : tool));
  };

  const TOOL_BUTTONS: Array<{
    id: AnnotationTool;
    title: string;
    icon: React.ReactNode;
  }> = [
    { id: "rect", title: "矩形 (R)", icon: <Square className="h-3.5 w-3.5" /> },
    { id: "arrow", title: "箭头 (W)", icon: <ArrowUpRight className="h-3.5 w-3.5" /> },
    { id: "brush", title: "画笔 (B)", icon: <Pencil className="h-3.5 w-3.5" /> },
    { id: "mosaic", title: "马赛克 (M)", icon: <Grid2x2 className="h-3.5 w-3.5" /> },
    { id: "text", title: "文字 (X)", icon: <Type className="h-3.5 w-3.5" /> },
  ];

  return (
    <div
      className="relative h-screen w-screen cursor-crosshair overflow-hidden bg-transparent select-none"
      onMouseDown={handleBackdropMouseDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Lossless frozen screen base layer */}
      {previewUrl && (
        <img
          ref={baseImgRef}
          src={previewUrl}
          alt=""
          draggable={false}
          className="pointer-events-none absolute inset-0 h-full w-full object-fill"
        />
      )}

      {/* Dim overlay & top instruction pill (rendered only once frozen frame is ready so zero flash occurs) */}
      {previewUrl && !rect && (
        <div className="pointer-events-none absolute inset-0 bg-black/35" />
      )}

      {previewUrl && !rect && (
        <div className="pointer-events-none absolute left-1/2 top-6 -translate-x-1/2 rounded-full border border-white/20 bg-slate-950/78 px-4 py-1.5 text-xs text-slate-100 shadow-lg backdrop-blur-md">
          拖拽框选区域 · Esc 或右键退出
        </div>
      )}

      {/* Selection cutout, live 1:1 physical annotation canvas & 8-way handles */}
      {rect && (
        <div
          className="absolute border-[1.5px] border-sky-400"
          style={{
            left: `${rect.x}px`,
            top: `${rect.y}px`,
            width: `${rect.w}px`,
            height: `${rect.h}px`,
            boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.45)",
            cursor: selectionCursor,
          }}
          onMouseDown={handleSelectionMouseDown}
          onDoubleClick={(e) => {
            e.stopPropagation();
            if (!activeTool) {
              triggerExport("copy");
            }
          }}
        >
          {/* Live vector & mosaic annotation preview layer */}
          <canvas
            ref={overlayCanvasRef}
            className="pointer-events-none absolute inset-0 h-full w-full"
          />

          {/* Inline text editor overlay */}
          {textDraft && (
            <textarea
              key={textDraft.id}
              ref={textInputRef}
              autoFocus
              value={textDraft.value}
              onChange={(e) => {
                const el = e.currentTarget;
                el.style.height = "auto";
                el.style.height = `${el.scrollHeight}px`;
                setTextDraft((prev) =>
                  prev ? { ...prev, value: e.target.value } : null
                );
              }}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation();
                // Ignore Enter while IME (e.g. Chinese Pinyin) is composing candidates
                if (e.nativeEvent.isComposing || e.keyCode === 229) {
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setTextDraft(null);
                } else if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  commitTextDraft();
                }
              }}
              onBlur={() => {
                // Guard against immediate blur fired by the spawning click on WebView2
                if (performance.now() - textDraft.createdAt < 180) {
                  textInputRef.current?.focus();
                  return;
                }
                commitTextDraft();
              }}
              placeholder="输入文字 (Enter 完成)"
              rows={1}
              style={{
                left: `${clamp(textDraft.cssX, 2, Math.max(2, rect.w - 120))}px`,
                top: `${clamp(textDraft.cssY, 2, Math.max(2, rect.h - 36))}px`,
                color,
                fontSize: `${cssTextFontSize}px`,
                lineHeight: 1.25,
                minWidth: "140px",
                width: `${clamp(
                  Math.max(
                    140,
                    Math.max(...textDraft.value.split("\n").map((l) => l.length), 6) *
                      cssTextFontSize *
                      0.9 +
                      24
                  ),
                  140,
                  Math.max(140, rect.w - clamp(textDraft.cssX, 2, Math.max(2, rect.w - 120)) - 6)
                )}px`,
                textShadow: "0 1px 3px rgba(15,23,42,0.9)",
              }}
              className="pointer-events-auto absolute z-20 resize-none overflow-hidden rounded border border-dashed border-sky-300 bg-slate-950/55 px-1.5 py-0.5 font-semibold caret-sky-300 outline-none placeholder:text-xs placeholder:font-normal placeholder:text-slate-300/80 select-text"
            />
          )}

          {/* Physical pixel dimension badge */}
          <div
            className="pointer-events-none absolute left-0 whitespace-nowrap rounded-md bg-slate-950/85 px-2 py-0.5 font-mono text-[11px] text-sky-200 shadow-sm"
            style={{
              top: rect.y > 28 ? "-26px" : "6px",
            }}
          >
            {physW} × {physH}
          </div>

          {/* 8-direction resize handles */}
          {(!interaction || interaction.type === "annotate") &&
            rect.w >= MIN_SELECTION_PX &&
            rect.h >= MIN_SELECTION_PX &&
            HANDLE_SPECS.map((h) => (
              <div
                key={h.id}
                onMouseDown={(e) => handleResizeMouseDown(h.id, e)}
                style={{
                  ...h.style,
                  cursor: h.cursor,
                }}
                className="absolute z-10 flex h-3 w-3 items-center justify-center"
              >
                <span className="h-2 w-2 rounded-full border border-sky-500 bg-white shadow-xs" />
              </div>
            ))}
        </div>
      )}

      {/* Unified floating toolbar (annotations + 4 exits) */}
      {showToolbar && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          style={{
            left: `${toolbarLeft}px`,
            top: `${toolbarTop}px`,
          }}
          className="absolute z-30 flex flex-col items-start gap-1.5"
        >
          {/* Secondary style bar when placed above main toolbar */}
          {activeTool && !subBarBelow && (
            <AnnotationStyleBar
              tool={activeTool}
              color={color}
              sizePreset={sizePreset}
              onColorChange={setColor}
              onSizeChange={setSizePreset}
            />
          )}

          <div className="flex items-center gap-0.5 rounded-xl border border-white/15 bg-slate-900/92 px-1.5 py-1 text-slate-100 shadow-2xl backdrop-blur-md">
            {/* 5 annotation tools */}
            {TOOL_BUTTONS.map((tb) => {
              const active = activeTool === tb.id;
              return (
                <button
                  key={tb.id}
                  type="button"
                  onClick={() => toggleTool(tb.id)}
                  title={tb.title}
                  className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
                    active
                      ? "bg-sky-500 text-white shadow-xs"
                      : "text-slate-200 hover:bg-white/12 hover:text-white"
                  }`}
                >
                  {tb.icon}
                </button>
              );
            })}

            <button
              type="button"
              disabled={annotations.length === 0}
              onClick={() => setAnnotations((prev) => prev.slice(0, -1))}
              title="撤销标注 (Ctrl+Z)"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-200 transition hover:bg-white/12 hover:text-white disabled:opacity-35"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>

            <div className="mx-1 h-4 w-px bg-white/15" />

            {/* 4 exits + cancel */}
            <button
              type="button"
              disabled={submitting}
              onClick={() => triggerExport("save")}
              title="保存到本地 (Ctrl+S)"
              className="flex h-7 items-center gap-1 rounded-lg px-2 text-xs text-slate-200 transition hover:bg-white/12 hover:text-white disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>保存</span>
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={() => triggerExport("pin")}
              title="钉在桌面 (T)"
              className="flex h-7 items-center gap-1 rounded-lg px-2 text-xs text-slate-200 transition hover:bg-white/12 hover:text-white disabled:opacity-50"
            >
              <Pin className="h-3.5 w-3.5" />
              <span>贴图</span>
            </button>

            {enableAi && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => triggerExport("ask_ai")}
                title="发送给 AI (A)"
                className="flex h-7 items-center gap-1 rounded-lg bg-sky-500/20 px-2 text-xs text-sky-200 transition hover:bg-sky-500/35 hover:text-white disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>问 AI</span>
              </button>
            )}

            <div className="mx-0.5 h-4 w-px bg-white/15" />

            <button
              type="button"
              disabled={submitting}
              onClick={() => void cancelRegionCapture()}
              title="取消 (Esc)"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-300 transition hover:bg-rose-500/25 hover:text-rose-200 disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={() => triggerExport("copy")}
              title="复制并完成 (Enter / 双击)"
              className="flex h-7 items-center gap-1 rounded-lg bg-emerald-500/90 px-2.5 text-xs font-medium text-white transition hover:bg-emerald-400 disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" />
              <span>完成</span>
            </button>
          </div>

          {/* Secondary style bar when placed below main toolbar */}
          {activeTool && subBarBelow && (
            <AnnotationStyleBar
              tool={activeTool}
              color={color}
              sizePreset={sizePreset}
              onColorChange={setColor}
              onSizeChange={setSizePreset}
            />
          )}
        </div>
      )}
    </div>
  );
}

function AnnotationStyleBar({
  tool,
  color,
  sizePreset,
  onColorChange,
  onSizeChange,
}: {
  tool: AnnotationTool;
  color: string;
  sizePreset: SizePreset;
  onColorChange: (c: string) => void;
  onSizeChange: (s: SizePreset) => void;
}) {
  const sizes: Array<{ id: SizePreset; dotPx: number; label: string }> = [
    { id: "sm", dotPx: 6, label: "细" },
    { id: "md", dotPx: 9, label: "中" },
    { id: "lg", dotPx: 12, label: "粗" },
  ];

  return (
    <div className="flex items-center gap-2 rounded-xl border border-white/15 bg-slate-900/90 px-2.5 py-1 shadow-xl backdrop-blur-md">
      <div className="flex items-center gap-1">
        {sizes.map((s) => (
          <button
            key={s.id}
            type="button"
            title={s.label}
            onClick={() => onSizeChange(s.id)}
            className={`flex h-6 w-6 items-center justify-center rounded-md transition ${
              sizePreset === s.id
                ? "bg-white/20 ring-1 ring-sky-400"
                : "hover:bg-white/10"
            }`}
          >
            <span
              className="rounded-full bg-slate-100"
              style={{ width: `${s.dotPx}px`, height: `${s.dotPx}px` }}
            />
          </button>
        ))}
      </div>

      {tool !== "mosaic" && (
        <>
          <div className="h-3.5 w-px bg-white/15" />
          <div className="flex items-center gap-1.5">
            {ANNOTATION_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => onColorChange(c)}
                className={`h-4 w-4 rounded-full transition ${
                  color === c
                    ? "scale-110 ring-2 ring-sky-400 ring-offset-1 ring-offset-slate-900"
                    : "hover:scale-110"
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
