// ============================================================
// PhotoPrint Local — Crop / Resize / Footprint helpers
// ============================================================
// Quy ước: xMm/yMm là góc trên-trái của ảnh CHƯA xoay, ảnh xoay quanh điểm đó
// (giống Fabric originX/originY = left/top và CSS transform-origin: top left).

import type { CropData, PrintObject } from '../types';
import { getRotatedBoundingBox } from './geometry';

type CropSource = Pick<PrintObject, 'crop' | 'originalWidthPx' | 'originalHeightPx'>;

/**
 * Đổi vùng cắt cho đúng tỉ lệ khung mới (wMm/hMm) để ảnh KHÔNG bị méo.
 * Giữ tâm vùng cắt cũ và giữ mức phóng hiện tại theo một chiều; chỉ thu nhỏ khi vượt ảnh gốc.
 */
export function cropForAspect(src: CropSource, wMm: number, hMm: number): CropData {
  const W = src.originalWidthPx || 1;
  const H = src.originalHeightPx || 1;
  const aspect = wMm / (hMm || 1);
  const c = src.crop || { x: 0, y: 0, width: 1, height: 1 };

  // Làm việc theo pixel ảnh gốc
  let cw = c.width * W;
  let ch = c.height * H;
  const cx = (c.x + c.width / 2) * W;
  const cy = (c.y + c.height / 2) * H;

  if (Math.abs(cw / ch - aspect) < 1e-4) return { ...c };

  if (cw / ch < aspect) {
    // Khung mới "bè" hơn -> mở rộng chiều ngang, hết chỗ thì giảm chiều cao
    cw = ch * aspect;
    if (cw > W) { cw = W; ch = W / aspect; }
  } else {
    ch = cw / aspect;
    if (ch > H) { ch = H; cw = H * aspect; }
  }

  const x = Math.min(Math.max(cx - cw / 2, 0), W - cw);
  const y = Math.min(Math.max(cy - ch / 2, 0), H - ch);
  return { x: x / W, y: y / H, width: cw / W, height: ch / H };
}

/** Đổi kích thước in, đồng thời cắt lại ảnh cho khớp tỉ lệ (không méo). */
export function resizeWithCrop(obj: PrintObject, wMm: number, hMm: number): Partial<PrintObject> {
  return {
    widthMm: round2(wMm),
    heightMm: round2(hMm),
    crop: cropForAspect(obj, wMm, hMm),
  };
}

/** Giữ hướng hiện tại của ảnh: đang ngang thì cỡ mới cũng ngang. */
export function keepOrientation(obj: Pick<PrintObject, 'widthMm' | 'heightMm'>, wMm: number, hMm: number): [number, number] {
  const objLandscape = obj.widthMm > obj.heightMm;
  const sizeLandscape = wMm > hMm;
  if (wMm === hMm || obj.widthMm === obj.heightMm || objLandscape === sizeLandscape) return [wMm, hMm];
  return [hMm, wMm];
}

/** Khung bao thật trên giấy (đã tính xoay). */
export function footprint(obj: Pick<PrintObject, 'xMm' | 'yMm' | 'widthMm' | 'heightMm' | 'rotation'>) {
  const b = getRotatedBoundingBox(obj.xMm, obj.yMm, obj.widthMm, obj.heightMm, obj.rotation || 0);
  return { x: b.minX, y: b.minY, w: b.widthMm, h: b.heightMm };
}

/** Tính xMm/yMm để khung bao (đã xoay) có góc trên-trái nằm tại (bx, by). */
export function positionForFootprint(
  obj: Pick<PrintObject, 'widthMm' | 'heightMm'>,
  rotation: number,
  bx: number,
  by: number
): { xMm: number; yMm: number } {
  const b = getRotatedBoundingBox(0, 0, obj.widthMm, obj.heightMm, rotation);
  return { xMm: round2(bx - b.minX), yMm: round2(by - b.minY) };
}

type Rect = { x: number; y: number; w: number; h: number };

/** Tìm chỗ trống đầu tiên (trên xuống, trái sang) cho khung w×h; null nếu hết chỗ. */
export function findFreeSpot(
  w: number,
  h: number,
  taken: Rect[],
  paperW: number,
  paperH: number,
  margin: number,
  gap: number
): { x: number; y: number } | null {
  const eps = 1e-6;
  const ys = [margin, ...taken.map((r) => r.y + r.h + gap)].sort((a, b) => a - b);
  for (const y of ys) {
    if (y + h > paperH - margin + eps) break;
    let x = margin;
    while (x + w <= paperW - margin + eps) {
      const hit = taken.find(
        (r) => x < r.x + r.w + gap - eps && x + w + gap > r.x + eps && y < r.y + r.h + gap - eps && y + h + gap > r.y + eps
      );
      if (!hit) return { x, y };
      x = hit.x + hit.w + gap;
    }
  }
  return null;
}

export function round2(v: number) {
  return Math.round(v * 100) / 100;
}

/** Góc xoay chuẩn hoá về 0..359. */
export function normAngle(deg: number) {
  return ((Math.round(deg * 100) / 100) % 360 + 360) % 360;
}
