// ============================================================
// PhotoPrint Local — Color Utilities
// ============================================================

import type { ColorData } from '../types';

/**
 * "Tự tối ưu màu in" preset.
 * Slightly boosts brightness and contrast to compensate for inkjet printing
 * which tends to produce darker, less vibrant output than screen.
 */
export const PRINT_OPTIMIZE_PRESET: ColorData = {
  brightness: 5,
  contrast: 8,
  saturation: -3,
  temperature: 0,
  highlights: 3,
  shadows: 5,
};

// ---- Tông màu (Ấm/lạnh, Highlight, Shadow) bằng SVG filter ----
// CSS không có sẵn 3 chỉnh này. Bản cũ: "Ấm" = sepia (làm nhạt, ngả nâu cả ảnh), "Lạnh" = xoay màu
// (đổi màu da), Highlight/Shadow chỉ cộng thêm độ sáng toàn ảnh. Giờ dùng SVG filter đúng nghĩa:
//  - Ấm/lạnh: tăng đỏ – giảm xanh dương (hoặc ngược lại), không làm nhạt màu.
//  - Shadow: chỉ nâng/hạ vùng tối. Highlight: chỉ nâng/hạ vùng sáng.
// Dùng chung cho canvas (ctx.filter), xem trước và bản in nên màu in khớp màn hình.

function smooth(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function toneKey(c: ColorData) {
  return `${c.temperature}_${c.highlights}_${c.shadows}`.replace(/-/g, 'm');
}

function hasTone(c: ColorData) {
  return c.temperature !== 0 || c.highlights !== 0 || c.shadows !== 0;
}

/** Markup của 1 <filter> SVG cho phần tông màu. */
function toneFilterMarkup(c: ColorData): string {
  const id = `pp-tone-${toneKey(c)}`;
  const s = c.shadows / 100;   // -1..1
  const h = c.highlights / 100;
  const t = c.temperature / 100;
  const n = 32;
  const table = Array.from({ length: n + 1 }, (_, i) => {
    const x = i / n;
    const y = x + s * 0.3 * (1 - smooth(0, 0.6, x)) + h * 0.3 * smooth(0.4, 1, x);
    return Math.min(1, Math.max(0, y)).toFixed(4);
  }).join(' ');
  const r = (1 + t * 0.15).toFixed(4);
  const b = (1 - t * 0.15).toFixed(4);
  const g = (1 + t * 0.03).toFixed(4);
  return `<filter id="${id}" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">` +
    `<feComponentTransfer><feFuncR type="table" tableValues="${table}"/><feFuncG type="table" tableValues="${table}"/><feFuncB type="table" tableValues="${table}"/></feComponentTransfer>` +
    `<feColorMatrix type="matrix" values="${r} 0 0 0 0 0 ${g} 0 0 0 0 0 ${b} 0 0 0 0 0 1 0"/>` +
    `</filter>`;
}

/** Đăng ký filter vào trang hiện tại (1 lần cho mỗi bộ giá trị). */
function ensureToneFilter(c: ColorData): string {
  const id = `pp-tone-${toneKey(c)}`;
  if (typeof document === 'undefined') return id;
  let host = document.getElementById('pp-tone-defs') as unknown as SVGSVGElement | null;
  if (!host) {
    host = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    host.id = 'pp-tone-defs';
    host.setAttribute('width', '0');
    host.setAttribute('height', '0');
    host.setAttribute('aria-hidden', 'true');
    host.style.position = 'absolute';
    host.style.width = '0';
    host.style.height = '0';
    document.body.appendChild(host);
  }
  if (!document.getElementById(id)) {
    host.insertAdjacentHTML('beforeend', toneFilterMarkup(c));
  }
  return id;
}

/** Thẻ <svg> chứa filter cho các màu đã cho — dùng khi in trong iframe riêng. */
export function toneFiltersSvg(colors: ColorData[]): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const c of colors) {
    if (!hasTone(c)) continue;
    const k = toneKey(c);
    if (seen.has(k)) continue;
    seen.add(k);
    parts.push(toneFilterMarkup(c));
  }
  if (parts.length === 0) return '';
  return `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${parts.join('')}</defs></svg>`;
}

/**
 * Convert our ColorData to CSS filter string.
 * Used for canvas preview, print preview and print rendering.
 */
export function colorDataToCSSFilter(color: ColorData): string {
  const filters: string[] = [];

  if (hasTone(color)) {
    filters.push(`url(#${ensureToneFilter(color)})`);
  }

  // Brightness: CSS filter 1.0 = normal, range ~0.5 to 1.5
  if (color.brightness !== 0) {
    filters.push(`brightness(${1 + color.brightness / 100})`);
  }

  // Contrast: CSS filter 1.0 = normal
  if (color.contrast !== 0) {
    filters.push(`contrast(${1 + color.contrast / 100})`);
  }

  // Saturation: CSS filter 1.0 = normal
  if (color.saturation !== 0) {
    filters.push(`saturate(${1 + color.saturation / 100})`);
  }

  return filters.length > 0 ? filters.join(' ') : 'none';
}

/**
 * Check if color adjustments are at default (no changes).
 */
export function isDefaultColor(color: ColorData): boolean {
  return (
    color.brightness === 0 &&
    color.contrast === 0 &&
    color.saturation === 0 &&
    color.temperature === 0 &&
    color.highlights === 0 &&
    color.shadows === 0
  );
}
