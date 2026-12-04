// ============================================================
// PhotoPrint Local — Auto Layout & Distribution Algorithms
// ============================================================

import type { PrintObject } from '../types';
import { footprint, normAngle, positionForFootprint } from './crop';

interface LayoutResult {
  /** Updated objects with new positions */
  objects: PrintObject[];
  /** Number of objects that fit on the page */
  fitted: number;
  /** Number of objects that didn't fit */
  overflow: number;
}

/**
 * Xếp ảnh theo hàng (giữ thứ tự), có lề an toàn và khoảng cách.
 *
 * Sửa so với bản cũ:
 *  - KHÔNG đổi widthMm/heightMm khi xoay (bản cũ vừa hoán đổi W/H vừa xoay 90° => ảnh bị méo,
 *    bị "co lại" và văng ra ngoài vì ảnh xoay quanh góc trên-trái).
 *  - Dùng khung bao thật của ảnh đã xoay để tính chỗ.
 *  - Không xoá góc xoay sẵn có của ảnh.
 *  - Ảnh không vừa trang được báo bằng `overflow` thay vì chồng lên nhau.
 */
export function autoLayout(
  objects: PrintObject[],
  paperW: number,
  paperH: number,
  spacingMm: number,
  marginMm = 0
): LayoutResult {
  if (objects.length === 0) {
    return { objects: [], fitted: 0, overflow: 0 };
  }

  const m = Math.max(0, marginMm);
  const maxX = paperW - m;
  const maxY = paperH - m;
  const eps = 0.05;

  let x = m;
  let y = m;
  let rowH = 0;
  let fitted = 0;
  const result: PrintObject[] = [];

  const sizeAt = (obj: PrintObject, rot: number) => footprint({ ...obj, xMm: 0, yMm: 0, rotation: rot });

  for (const obj of objects) {
    const rot0 = normAngle(obj.rotation || 0);
    const rot1 = normAngle(rot0 + 90);
    const f0 = sizeAt(obj, rot0);
    const f1 = sizeAt(obj, rot1);

    const fitsHere = (f: { w: number; h: number }) => x + f.w <= maxX + eps && y + f.h <= maxY + eps;
    const fitsNewRow = (f: { w: number; h: number }) => m + f.w <= maxX + eps && y + rowH + spacingMm + f.h <= maxY + eps;

    let rot = rot0;
    let f = f0;
    let ok = false;

    if (fitsHere(f0)) ok = true;
    else if (fitsNewRow(f0)) {
      x = m; y += rowH + spacingMm; rowH = 0; ok = true;
    } else if (fitsHere(f1)) {
      rot = rot1; f = f1; ok = true;
    } else if (fitsNewRow(f1)) {
      x = m; y += rowH + spacingMm; rowH = 0; rot = rot1; f = f1; ok = true;
    }

    if (!ok) {
      // Không vừa trang: giữ nguyên vị trí cũ để người dùng tự xử lý
      result.push(obj);
      continue;
    }

    result.push({ ...obj, rotation: rot, ...positionForFootprint(obj, rot, x, y) });
    x += f.w + spacingMm;
    rowH = Math.max(rowH, f.h);
    fitted++;
  }

  return { objects: result, fitted, overflow: objects.length - fitted };
}

/**
 * Calculate optimal spacing in mm so that items in the row fill the printable area evenly.
 */
export function calculateOptimalSpacing(
  objects: PrintObject[],
  paperW: number,
  marginMm: number,
  defaultSpacingMm: number
): number {
  if (objects.length < 2) return defaultSpacingMm;

  const widths = objects.map((o) => footprint(o).w);
  const avgW = widths.reduce((sum, w) => sum + w, 0) / widths.length;
  const printableW = paperW - marginMm * 2;
  const cols = Math.min(objects.length, Math.floor(printableW / avgW));

  if (cols <= 1) return defaultSpacingMm;

  const remainingSpace = printableW - cols * avgW;
  const optimal = remainingSpace / (cols - 1);

  return Math.max(0, Math.round(optimal * 10) / 10);
}

type Box = { id: string; x: number; y: number; w: number; h: number };

/**
 * "Dàn đều" kiểu Photoshop nhưng theo TỪNG HÀNG (ngang) hoặc TỪNG CỘT (dọc).
 * Bản cũ dồn mọi ảnh đã chọn vào một hàng -> ảnh ở hàng dưới bị đẩy ra ngoài giấy ("mất ảnh").
 *  - Ảnh chồng ≥ 50% theo chiều kia với mọi ảnh trong hàng/cột thì được coi là cùng hàng/cột.
 *  - ≥3 ảnh: giữ ảnh đầu & cuối, chia đều khoảng trống ở giữa.
 *  - 2 ảnh, hoặc ảnh đang chồng lên nhau: đặt cách nhau đúng `spacingMm`.
 *  - Không bao giờ đẩy ảnh ra ngoài lề giấy.
 * Trả về độ dời (mm) theo trục đang dàn cho từng ảnh.
 */
export function distributeInLines(
  boxes: Box[],
  axis: 'horizontal' | 'vertical',
  spacingMm: number,
  paperW: number,
  paperH: number,
  marginMm: number
): { shifts: Map<string, number>; lines: number } {
  const H = axis === 'horizontal';
  const pos = (b: Box) => (H ? b.x : b.y);
  const len = (b: Box) => (H ? b.w : b.h);
  const cpos = (b: Box) => (H ? b.y : b.x);
  const clen = (b: Box) => (H ? b.h : b.w);
  const lo = marginMm;
  const hi = (H ? paperW : paperH) - marginMm;

  // Gom hàng/cột: một ảnh chỉ vào hàng nếu chồng ≥ 50% (theo chiều kia) với MỌI ảnh trong hàng đó,
  // để một ảnh to/nằm ngang không "nối" hai hàng khác nhau lại với nhau.
  const ov = (p: Box, q: Box) => {
    const o = Math.min(cpos(p) + clen(p), cpos(q) + clen(q)) - Math.max(cpos(p), cpos(q));
    return o / Math.min(clen(p), clen(q));
  };
  const sorted = [...boxes].sort((a, b) => cpos(a) - cpos(b));
  const lines: { items: Box[] }[] = [];
  for (const bx of sorted) {
    let best: { items: Box[] } | null = null;
    let bestScore = 0;
    for (const l of lines) {
      const score = Math.min(...l.items.map((it) => ov(bx, it)));
      if (score >= 0.5 && score > bestScore) { best = l; bestScore = score; }
    }
    if (best) best.items.push(bx);
    else lines.push({ items: [bx] });
  }

  const shifts = new Map<string, number>();
  let used = 0;
  for (const line of lines) {
    const items = line.items.sort((a, b) => pos(a) - pos(b));
    if (items.length < 2) continue;
    used++;
    const n = items.length;
    const total = items.reduce((s, it) => s + len(it), 0);
    const first = items[0], last = items[n - 1];
    let start = pos(first);
    let gap = spacingMm;
    if (n > 2) {
      const free = pos(last) + len(last) - pos(first) - total;
      if (free >= 0) gap = free / (n - 1);
    }
    // Không vừa giấy -> thu khoảng cách, rồi kéo cả hàng vào trong lề
    const usable = hi - lo;
    if (total + gap * (n - 1) > usable) gap = Math.max(0, (usable - total) / (n - 1));
    const width = total + gap * (n - 1);
    if (start + width > hi) start = hi - width;
    if (start < lo) start = lo;

    let cur = start;
    for (const it of items) {
      shifts.set(it.id, cur - pos(it));
      cur += len(it) + gap;
    }
  }
  return { shifts, lines: used };
}
