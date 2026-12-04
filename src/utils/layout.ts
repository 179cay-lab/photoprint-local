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
