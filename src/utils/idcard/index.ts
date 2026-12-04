// ============================================================
// In CCCD / GPLX: tải OpenCV (lười), dò góc, nắn phẳng, lọc ảnh, in
// ============================================================

import { detectCard, warpCard, enhanceCard, CARD_W_MM, CARD_H_MM, CARD_R_MM } from './detect';

export { CARD_W_MM, CARD_H_MM, CARD_R_MM };
export type Pt = { x: number; y: number };
export type CardFilter = 'none' | 'auto' | 'sharp' | 'bw';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CV = any;
let cvPromise: Promise<CV> | null = null;

/** OpenCV.js (~10 MB) chỉ tải khi mở chức năng in thẻ. */
export function loadCv(): Promise<CV> {
  if (!cvPromise) {
    cvPromise = import('@techstark/opencv-js').then(
      (mod) =>
        new Promise<CV>((resolve) => {
          const m = (mod as { default?: CV }).default ?? mod;
          if (m.Mat) return resolve(m);
          if (typeof m.then === 'function') {
            m.then((cv: CV) => {
              delete cv.then; // tránh promise tự resolve vòng lặp
              resolve(cv);
            });
          } else {
            m.onRuntimeInitialized = () => resolve(m);
          }
        })
    );
  }
  return cvPromise;
}

/** Đọc điểm ảnh qua canvas (cv.imread trên trình duyệt cho dữ liệu khác, làm dò cạnh sai). */
function readMat(cv: CV, img: HTMLImageElement) {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  return cv.matFromImageData(ctx.getImageData(0, 0, c.width, c.height));
}

export function loadImg(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không đọc được ảnh'));
    img.src = src;
  });
}

/** 4 góc TL, TR, BR, BL theo pixel ảnh; không tìm thấy thì trả khung mặc định giữa ảnh. */
export async function detectCorners(img: HTMLImageElement): Promise<{ corners: Pt[]; found: boolean }> {
  const cv = await loadCv();
  const src = readMat(cv, img);
  try {
    const r = detectCard(cv, src);
    if (r) return { corners: r.corners, found: true };
  } catch (e) {
    console.warn('detectCard failed', e);
  } finally {
    src.delete();
  }
  const w = img.naturalWidth, h = img.naturalHeight;
  let cw = w * 0.7, ch = cw / (CARD_W_MM / CARD_H_MM);
  if (ch > h * 0.7) { ch = h * 0.7; cw = ch * (CARD_W_MM / CARD_H_MM); }
  const x = (w - cw) / 2, y = (h - ch) / 2;
  return { corners: [{ x, y }, { x: x + cw, y }, { x: x + cw, y: y + ch }, { x, y: y + ch }], found: false };
}

/**
 * Nắn phẳng + lọc, trả về canvas đúng kích thước thẻ (+ nới viền) ở `pxPerMm`.
 * 600 dpi ≈ 23.62 px/mm cho bản in; xem trước dùng mật độ thấp hơn.
 */
export async function renderCard(
  img: HTMLImageElement,
  corners: Pt[],
  opts: { filter: CardFilter; padMm: number; pxPerMm: number }
): Promise<HTMLCanvasElement> {
  const cv = await loadCv();
  const src = readMat(cv, img);
  const warped = warpCard(cv, src, corners, opts.pxPerMm, opts.padMm);
  src.delete();
  let out = warped;
  if (opts.filter !== 'none') {
    out = enhanceCard(cv, warped, opts.filter);
    warped.delete();
  }
  const canvas = document.createElement('canvas');
  cv.imshow(canvas, out);
  out.delete();
  return canvas;
}

// ---------------- In ----------------

export type CardLayout = 'same' | 'duplex';

export interface CardPrintOptions {
  front: string | null; // dataURL
  back: string | null;
  layout: CardLayout;
  copies: number;
  padMm: number;
  rounded: boolean;
  /** Bù lệch mặt sau khi in 2 mặt (mm, dương = sang phải / xuống) */
  backOffsetX: number;
  backOffsetY: number;
}

const A4 = { w: 210, h: 297 };
const TOP = 15;
const GAP = 8;

/** Vị trí (mm) các thẻ trên trang A4 dọc. */
export function cardPositions(o: CardPrintOptions) {
  const w = CARD_W_MM + 2 * o.padMm;
  const h = CARD_H_MM + 2 * o.padMm;
  const copies = Math.max(1, Math.min(4, Math.round(o.copies)));
  type Item = { src: string; x: number; y: number };
  const pages: Item[][] = [];
  if (o.layout === 'same') {
    // mỗi bộ một hàng: trước | sau, căn giữa ngang
    const both = !!(o.front && o.back);
    const rowW = both ? 2 * w + GAP : w;
    const x0 = (A4.w - rowW) / 2;
    const page: Item[] = [];
    for (let i = 0; i < copies; i++) {
      const y = TOP + i * (h + GAP);
      if (o.front) page.push({ src: o.front, x: x0, y });
      if (o.back) page.push({ src: o.back, x: both ? x0 + w + GAP : x0, y });
    }
    pages.push(page);
  } else {
    // 2 mặt: trang 1 mặt trước; trang 2 mặt sau đối xứng qua trục dọc (lật giấy theo cạnh dài)
    const x = (A4.w - w) / 2;
    const p1: Item[] = [], p2: Item[] = [];
    for (let i = 0; i < copies; i++) {
      const y = TOP + i * (h + GAP);
      if (o.front) p1.push({ src: o.front, x, y });
      if (o.back) p2.push({ src: o.back, x: A4.w - x - w + o.backOffsetX, y: y + o.backOffsetY });
    }
    pages.push(p1, p2);
  }
  return { pages, w, h };
}

export function printCards(o: CardPrintOptions): void {
  const { pages, w, h } = cardPositions(o);
  const radius = o.rounded ? CARD_R_MM + o.padMm : 0;
  const body = pages
    .map(
      (items) =>
        `<div class="page">${items
          .map(
            (it) =>
              `<img src="${it.src}" style="left:${it.x}mm;top:${it.y}mm;width:${w}mm;height:${h}mm;border-radius:${radius}mm">`
          )
          .join('')}</div>`
    )
    .join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    @page { size: ${A4.w}mm ${A4.h}mm; margin: 0; }
    html, body { margin: 0; padding: 0; }
    .page { position: relative; width: ${A4.w}mm; height: ${A4.h}mm; overflow: hidden; page-break-after: always; break-after: page; }
    .page:last-child { page-break-after: auto; break-after: auto; }
    img { position: absolute; display: block; object-fit: fill; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  </style></head><body>${body}</body></html>`;

  document.getElementById('idcard-print-iframe')?.remove();
  const iframe = document.createElement('iframe');
  iframe.id = 'idcard-print-iframe';
  Object.assign(iframe.style, {
    position: 'fixed', left: '-10000px', top: '-10000px', width: `${A4.w}mm`, height: `${A4.h}mm`, border: 'none', opacity: '0',
  });
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument!;
  doc.open();
  doc.write(html);
  doc.close();
  const imgs = Array.from(doc.querySelectorAll('img'));
  Promise.all(imgs.map((im) => (im.complete ? im.decode().catch(() => {}) : new Promise((r) => { im.onload = r; im.onerror = r; })))).then(() => {
    setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      setTimeout(() => iframe.remove(), 45000);
    }, 150);
  });
}
