export type AnnotationTool = "rect" | "arrow" | "brush" | "mosaic" | "text";

export interface PhysPoint {
  x: number;
  y: number;
}

export type AnnotationItem =
  | {
      kind: "rect";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: string;
      strokeWidth: number;
    }
  | {
      kind: "arrow";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: string;
      strokeWidth: number;
    }
  | {
      kind: "brush";
      points: PhysPoint[];
      color: string;
      strokeWidth: number;
    }
  | {
      kind: "mosaic";
      points: PhysPoint[];
      brushRadius: number;
      blockSize: number;
    }
  | {
      kind: "text";
      x: number;
      y: number;
      text: string;
      color: string;
      fontSize: number;
    };

export const ANNOTATION_COLORS = [
  "#ef4444", // red
  "#f97316", // orange
  "#eab308", // yellow
  "#22c55e", // green
  "#38bdf8", // sky
  "#f8fafc", // white
] as const;

export type SizePreset = "sm" | "md" | "lg";

export function strokeWidthForPreset(preset: SizePreset, dpr: number): number {
  const base = preset === "sm" ? 2.5 : preset === "md" ? 4.5 : 7.5;
  return Math.max(2, Math.round(base * dpr));
}

export function fontSizeForPreset(preset: SizePreset, dpr: number): number {
  const base = preset === "sm" ? 16 : preset === "md" ? 22 : 30;
  return Math.max(12, Math.round(base * dpr));
}

export function mosaicSpecForPreset(
  preset: SizePreset,
  dpr: number
): { brushRadius: number; blockSize: number } {
  const radius = preset === "sm" ? 12 : preset === "md" ? 20 : 30;
  const block = preset === "sm" ? 8 : preset === "md" ? 12 : 18;
  return {
    brushRadius: Math.max(8, Math.round(radius * dpr)),
    blockSize: Math.max(6, Math.round(block * dpr)),
  };
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  strokeWidth: number
) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 2) return;

  const angle = Math.atan2(dy, dx);
  const headLen = Math.min(len * 0.65, Math.max(strokeWidth * 3.8, 14));
  const headHalfW = headLen * 0.48;
  const neckHalfW = strokeWidth * 0.55;
  const tailHalfW = Math.max(1, strokeWidth * 0.28);
  const shaftEnd = len - headLen * 0.72;

  ctx.save();
  ctx.translate(x1, y1);
  ctx.rotate(angle);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -tailHalfW);
  ctx.lineTo(shaftEnd, -neckHalfW);
  ctx.lineTo(len - headLen, -headHalfW);
  ctx.lineTo(len, 0);
  ctx.lineTo(len - headLen, headHalfW);
  ctx.lineTo(shaftEnd, neckHalfW);
  ctx.lineTo(0, tailHalfW);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawMosaicStroke(
  ctx: CanvasRenderingContext2D,
  item: Extract<AnnotationItem, { kind: "mosaic" }>,
  basePixels: ImageData | null
) {
  if (!basePixels || item.points.length === 0) return;

  const imgW = basePixels.width;
  const imgH = basePixels.height;
  const data = basePixels.data;
  const bs = Math.max(4, Math.round(item.blockSize));
  const r = Math.max(bs, item.brushRadius);
  const rSq = r * r;
  const visited = new Set<number>();

  const stampCircle = (cx: number, cy: number) => {
    const minBx = Math.max(0, Math.floor((cx - r) / bs));
    const maxBx = Math.min(Math.floor((imgW - 1) / bs), Math.floor((cx + r) / bs));
    const minBy = Math.max(0, Math.floor((cy - r) / bs));
    const maxBy = Math.min(Math.floor((imgH - 1) / bs), Math.floor((cy + r) / bs));

    for (let by = minBy; by <= maxBy; by++) {
      for (let bx = minBx; bx <= maxBx; bx++) {
        const px = bx * bs;
        const py = by * bs;
        const bcx = px + bs * 0.5;
        const bcy = py + bs * 0.5;
        const ddx = bcx - cx;
        const ddy = bcy - cy;
        if (ddx * ddx + ddy * ddy > rSq) continue;

        const key = by * 65536 + bx;
        if (visited.has(key)) continue;
        visited.add(key);

        const sx = Math.min(imgW - 1, Math.max(0, Math.floor(bcx)));
        const sy = Math.min(imgH - 1, Math.max(0, Math.floor(bcy)));
        const idx = (sy * imgW + sx) * 4;
        ctx.fillStyle = `rgb(${data[idx]}, ${data[idx + 1]}, ${data[idx + 2]})`;
        ctx.fillRect(px, py, Math.min(bs, imgW - px), Math.min(bs, imgH - py));
      }
    }
  };

  for (let i = 0; i < item.points.length; i++) {
    const p = item.points[i];
    if (i === 0) {
      stampCircle(p.x, p.y);
      continue;
    }
    const prev = item.points[i - 1];
    const dist = Math.hypot(p.x - prev.x, p.y - prev.y);
    const steps = Math.max(1, Math.ceil(dist / (bs * 0.5)));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      stampCircle(prev.x + (p.x - prev.x) * t, prev.y + (p.y - prev.y) * t);
    }
  }
}

/**
 * Renders all annotations in physical monitor pixel coordinates onto `ctx`.
 * Caller sets `ctx.translate(-cropPx, -cropPy)` so both live preview canvas and
 * final offscreen export canvas produce identical 1:1 physical output.
 */
export function renderAnnotations(
  ctx: CanvasRenderingContext2D,
  items: AnnotationItem[],
  basePixels: ImageData | null
) {
  for (const item of items) {
    switch (item.kind) {
      case "mosaic":
        drawMosaicStroke(ctx, item, basePixels);
        break;
      case "rect": {
        const x = Math.min(item.x1, item.x2);
        const y = Math.min(item.y1, item.y2);
        const w = Math.abs(item.x2 - item.x1);
        const h = Math.abs(item.y2 - item.y1);
        if (w < 1 && h < 1) break;
        ctx.save();
        ctx.strokeStyle = item.color;
        ctx.lineWidth = item.strokeWidth;
        ctx.lineJoin = "miter";
        ctx.strokeRect(x, y, w, h);
        ctx.restore();
        break;
      }
      case "arrow":
        drawArrow(ctx, item.x1, item.y1, item.x2, item.y2, item.color, item.strokeWidth);
        break;
      case "brush": {
        if (item.points.length === 0) break;
        ctx.save();
        ctx.strokeStyle = item.color;
        ctx.fillStyle = item.color;
        ctx.lineWidth = item.strokeWidth;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        if (item.points.length === 1) {
          ctx.beginPath();
          ctx.arc(item.points[0].x, item.points[0].y, item.strokeWidth / 2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.moveTo(item.points[0].x, item.points[0].y);
          for (let i = 1; i < item.points.length - 1; i++) {
            const mx = (item.points[i].x + item.points[i + 1].x) * 0.5;
            const my = (item.points[i].y + item.points[i + 1].y) * 0.5;
            ctx.quadraticCurveTo(item.points[i].x, item.points[i].y, mx, my);
          }
          const last = item.points[item.points.length - 1];
          ctx.lineTo(last.x, last.y);
          ctx.stroke();
        }
        ctx.restore();
        break;
      }
      case "text": {
        if (!item.text.trim()) break;
        ctx.save();
        ctx.font = `600 ${item.fontSize}px "Segoe UI", "Microsoft YaHei", sans-serif`;
        ctx.textBaseline = "top";
        const lineHeight = Math.round(item.fontSize * 1.25);
        const lines = item.text.split("\n");
        ctx.lineJoin = "round";
        ctx.lineWidth = Math.max(2, Math.round(item.fontSize * 0.14));
        ctx.strokeStyle = "rgba(15, 23, 42, 0.72)";
        ctx.fillStyle = item.color;
        lines.forEach((line, idx) => {
          const ly = item.y + idx * lineHeight;
          ctx.strokeText(line, item.x, ly);
          ctx.fillText(line, item.x, ly);
        });
        ctx.restore();
        break;
      }
    }
  }
}

/**
 * Composites the cropped region of `baseImg` + `items` at exact 1:1 physical resolution
 * and returns a lossless `data:image/png;base64,...` URL.
 */
export function compositeAnnotatedCropPng(
  baseImg: HTMLImageElement,
  basePixels: ImageData | null,
  cropPx: number,
  cropPy: number,
  cropPw: number,
  cropPh: number,
  items: AnnotationItem[]
): string | null {
  if (cropPw <= 0 || cropPh <= 0) return null;
  const canvas = document.createElement("canvas");
  canvas.width = cropPw;
  canvas.height = cropPh;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.drawImage(baseImg, cropPx, cropPy, cropPw, cropPh, 0, 0, cropPw, cropPh);
  ctx.save();
  ctx.translate(-cropPx, -cropPy);
  renderAnnotations(ctx, items, basePixels);
  ctx.restore();

  return canvas.toDataURL("image/png");
}
