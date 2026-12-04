// @ts-nocheck — mã xử lý ảnh OpenCV.js (đã thử trên ảnh thật), giữ dạng JS thuần cho dễ chỉnh tham số.
// ============================================================
// Nhận diện thẻ CCCD / GPLX (chuẩn ID-1: 85.6 × 53.98 mm, bo góc 3.18 mm)
//  1. Dò cạnh trên 3 kênh Lab (thường + nhạy)  2. Ứng viên tứ giác từ contour + cặp đường thẳng Hough
//  3. Chấm điểm: tỉ lệ thẻ, góc vuông, độ khớp cạnh, độ chênh màu trong/ngoài từng cạnh
//  4. Đẩy cạnh ra mép thật (khi dính đường kẻ trong thẻ), bù cạnh hụt theo tỉ lệ thẻ khi chụp gần thẳng  5. Khớp đường thẳng bỏ phần bo góc -> góc thật
// ============================================================
// Card (ID-1, 85.6 x 53.98 mm) corner detection with OpenCV.js
export const CARD_RATIO = 85.6 / 53.98;

const WORK = 800; // px on long side for detection

/** Returns {corners:[tl,tr,br,bl] in source px, score, method} or null */
export function detectCard(cv, src) {
  const k = WORK / Math.max(src.cols, src.rows);
  const small = new cv.Mat();
  cv.resize(src, small, new cv.Size(Math.round(src.cols * k), Math.round(src.rows * k)), 0, 0, cv.INTER_AREA);
  const rgb = new cv.Mat();
  cv.cvtColor(small, rgb, cv.COLOR_RGBA2RGB);
  const W = rgb.cols, H = rgb.rows, imgArea = W * H;

  const cands = [];
  const edgeMaps = buildEdgeMaps(cv, rgb);
  for (const { name, edges } of edgeMaps) {
    collectQuads(cv, edges, imgArea, W, H, name, cands);
  }

  const raw = edgeMaps[1].edges;
  const sens = edgeMaps[2].edges;
  const union = new cv.Mat();
  cv.bitwise_or(raw, sens, union);
  const support = cv.Mat.zeros(raw.rows, raw.cols, cv.CV_8U);
  const k3 = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5));
  cv.dilate(union, support, k3);
  k3.delete();
  houghQuads(cv, raw, W, H, cands);
  houghQuads(cv, sens, W, H, cands);
  const labB = new cv.Mat();
  cv.cvtColor(rgb, labB, cv.COLOR_RGB2Lab);
  cv.GaussianBlur(labB, labB, new cv.Size(7, 7), 0);
  const labD = labB.data;
  let best = null;
  for (const c of cands) {
    const geo = scoreQuad(c.pts, polyArea(c.pts), imgArea, W, H);
    if (geo <= 0) { c.score = 0; continue; }
    const sup = edgeSupport(support.data, W, H, c.pts);
    if (sup < 0.3) { c.score = 0; continue; }
    const con = sideContrast(labD, W, H, c.pts);
    c.con = con;
    c.score = geo * sup * sup * Math.min(1, con / 15);
    c.sup = sup;
    if (!best || c.score > best.score) best = c;
  }
  support.delete();
  if (best) { const g = growSides(labD, W, H, best.pts); if (g) { best.pts = g; best.method += '+grow'; } }
  if (best) { const f = fixAspect(labD, W, H, best.pts); if (f) { best.pts = f; best.method += '+ratio'; } }
  labB.delete();
  const refineMap = union;

  // refine with line fitting on combined edges
  if (best) {
    const refined = refineCorners(cv, refineMap, best.pts, W, H);
    if (refined) best.pts = refined;
  }
  edgeMaps.forEach((e) => e.edges.delete());
  union.delete();
  small.delete(); rgb.delete();
  if (!best) return null;
  return { corners: best.pts.map((p) => ({ x: p.x / k, y: p.y / k })), score: best.score, method: best.method };
}

function buildEdgeMaps(cv, rgb) {
  const out = [];
  const lab = new cv.Mat();
  cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
  const ch = new cv.MatVector();
  cv.split(lab, ch);
  const combined = cv.Mat.zeros(rgb.rows, rgb.cols, cv.CV_8U);
  for (let i = 0; i < 3; i++) {
    const c = ch.get(i);
    const blur = new cv.Mat();
    cv.GaussianBlur(c, blur, new cv.Size(5, 5), 0);
    const e = new cv.Mat();
    const m = median(cv, blur);
    const lo = Math.max(5, 0.5 * m * (i === 0 ? 0.6 : 0.25));
    cv.Canny(blur, e, lo, lo * 2.5);
    cv.bitwise_or(combined, e, combined);
    e.delete(); blur.delete(); c.delete();
  }
  ch.delete(); lab.delete();
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
  const closed = new cv.Mat();
  cv.morphologyEx(combined, closed, cv.MORPH_CLOSE, kernel);
  kernel.delete();
  out.push({ name: 'lab-canny', edges: closed });
  out.push({ name: 'lab-canny-raw', edges: combined });
  // nhạy: kéo giãn từng kênh Lab rồi Canny ngưỡng thấp (thẻ hồng nhạt trên nền trắng)
  const lab2 = new cv.Mat();
  cv.cvtColor(rgb, lab2, cv.COLOR_RGB2Lab);
  const ch2 = new cv.MatVector();
  cv.split(lab2, ch2);
  const sens = cv.Mat.zeros(rgb.rows, rgb.cols, cv.CV_8U);
  for (let i = 0; i < 3; i++) {
    const c = ch2.get(i);
    const n = new cv.Mat();
    cv.normalize(c, n, 0, 255, cv.NORM_MINMAX);
    cv.GaussianBlur(n, n, new cv.Size(5, 5), 0);
    const e = new cv.Mat();
    cv.Canny(n, e, 12, 30);
    cv.bitwise_or(sens, e, sens);
    e.delete(); n.delete(); c.delete();
  }
  ch2.delete(); lab2.delete();
  out.push({ name: 'sensitive', edges: sens });
  return out;
}

function median(cv, gray) {
  const hist = new Array(256).fill(0);
  const d = gray.data;
  for (let i = 0; i < d.length; i += 7) hist[d[i]]++;
  const total = hist.reduce((a, b) => a + b, 0);
  let acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total / 2) return v; }
  return 128;
}

function collectQuads(cv, edges, imgArea, W, H, method, cands) {
  const contours = new cv.MatVector();
  const hier = new cv.Mat();
  cv.findContours(edges, contours, hier, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
  for (let i = 0; i < contours.size(); i++) {
    const c = contours.get(i);
    const hull = new cv.Mat();
    cv.convexHull(c, hull);
    const area = cv.contourArea(hull);
    if (area < imgArea * 0.08) { hull.delete(); c.delete(); continue; }
    const peri = cv.arcLength(hull, true);
    for (const epsF of [0.02, 0.03, 0.045]) {
      const approx = new cv.Mat();
      cv.approxPolyDP(hull, approx, epsF * peri, true);
      if (approx.rows === 4) {
        const pts = orderPts([0, 1, 2, 3].map((j) => ({ x: approx.data32S[j * 2], y: approx.data32S[j * 2 + 1] })));
        const s = scoreQuad(pts, area, imgArea, W, H);
        if (s > 0) cands.push({ pts, score: s, method: `${method}/eps${epsF}` });
        approx.delete();
        break;
      }
      approx.delete();
    }
    hull.delete(); c.delete();
  }
  contours.delete(); hier.delete();
}

function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

function polyArea(p) {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a.x * b.y - b.x * a.y; }
  return Math.abs(s) / 2;
}

function scoreQuad(p, hullArea, imgArea, W, H) {
  const top = dist(p[0], p[1]), right = dist(p[1], p[2]), bottom = dist(p[2], p[3]), left = dist(p[3], p[0]);
  const long = Math.max((top + bottom) / 2, (left + right) / 2);
  const short = Math.min((top + bottom) / 2, (left + right) / 2);
  const ratio = long / short;
  const ratioErr = Math.abs(Math.log(ratio / CARD_RATIO));
  if (ratioErr > 0.35) return 0;
  // opposite sides similar (perspective tolerance)
  const par = Math.min(top, bottom) / Math.max(top, bottom) * Math.min(left, right) / Math.max(left, right);
  if (par < 0.6) return 0;
  // angles near 90
  let angPen = 0;
  for (let i = 0; i < 4; i++) {
    const a = p[(i + 3) % 4], b = p[i], c = p[(i + 1) % 4];
    const v1 = { x: a.x - b.x, y: a.y - b.y }, v2 = { x: c.x - b.x, y: c.y - b.y };
    const cos = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y));
    angPen += Math.abs(cos);
  }
  if (angPen / 4 > 0.35) return 0;
  const qa = polyArea(p);
  const fill = Math.min(hullArea, qa) / Math.max(hullArea, qa);
  // touching image border => likely the paper/table edge, penalize
  const m = 3;
  const touches = p.filter((q) => q.x < m || q.y < m || q.x > W - m || q.y > H - m).length;
  const areaF = qa / imgArea;
  if (areaF > 0.95) return 0;
  return Math.sqrt(areaF) * fill * Math.exp(-ratioErr * 6) * (1 - angPen / 4) * par * (touches ? 0.3 : 1);
}

/** order TL, TR, BR, BL (by angle around centroid, TL = smallest x+y) */
export function orderPts(pts) {
  const cx = pts.reduce((s, p) => s + p.x, 0) / 4, cy = pts.reduce((s, p) => s + p.y, 0) / 4;
  const sorted = [...pts].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  // sorted is clockwise starting from left-ish (atan2 from -pi): rotate so TL first
  let tl = 0;
  sorted.forEach((p, i) => { if (p.x + p.y < sorted[tl].x + sorted[tl].y) tl = i; });
  return [0, 1, 2, 3].map((i) => sorted[(tl + i) % 4]);
}

/** Fit a line to edge pixels along each side (excluding near-corner zones), intersect neighbours. */
function refineCorners(cv, edges, pts, W, H) {
  const lines = [];
  const d = edges.data;
  for (let s = 0; s < 4; s++) {
    const a = pts[s], b = pts[(s + 1) % 4];
    const len = dist(a, b);
    const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
    const band = Math.max(4, len * 0.03);
    const xs = [], ys = [];
    const steps = Math.round(len);
    for (let t = 0; t <= steps; t++) {
      const f = t / steps;
      if (f < 0.12 || f > 0.88) continue; // skip rounded corners
      const px = a.x + (b.x - a.x) * f, py = a.y + (b.y - a.y) * f;
      // strongest edge pixel nearest along the normal
      let bestO = null;
      for (let o = 0; o <= band; o++) {
        for (const sg of o ? [1, -1] : [1]) {
          const x = Math.round(px + nx * o * sg), y = Math.round(py + ny * o * sg);
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          if (d[y * W + x]) { bestO = { x, y }; break; }
        }
        if (bestO) break;
      }
      if (bestO) { xs.push(bestO.x); ys.push(bestO.y); }
    }
    if (xs.length < steps * 0.25) return null;
    lines.push(fitLineRobust(xs, ys));
  }
  const out = [];
  for (let i = 0; i < 4; i++) {
    const p = intersect(lines[(i + 3) % 4], lines[i]);
    if (!p || dist(p, pts[i]) > Math.max(W, H) * 0.08) return null;
    out.push(p);
  }
  return out;
}

// total least squares with 2 passes of outlier rejection
function fitLineRobust(xs, ys) {
  let idx = xs.map((_, i) => i);
  let line;
  for (let pass = 0; pass < 3; pass++) {
    const n = idx.length;
    const mx = idx.reduce((s, i) => s + xs[i], 0) / n, my = idx.reduce((s, i) => s + ys[i], 0) / n;
    let sxx = 0, syy = 0, sxy = 0;
    for (const i of idx) { const dx = xs[i] - mx, dy = ys[i] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    line = { x: mx, y: my, dx: Math.cos(th), dy: Math.sin(th) };
    const res = idx.map((i) => Math.abs((xs[i] - mx) * -line.dy + (ys[i] - my) * line.dx));
    const sorted = [...res].sort((a, b) => a - b);
    const thr = Math.max(1.5, sorted[Math.floor(sorted.length * 0.7)] * 1.5);
    idx = idx.filter((_, j) => res[j] <= thr);
  }
  return line;
}

function intersect(l1, l2) {
  const det = l1.dx * l2.dy - l1.dy * l2.dx;
  if (Math.abs(det) < 1e-6) return null;
  const t = ((l2.x - l1.x) * l2.dy - (l2.y - l1.y) * l2.dx) / det;
  return { x: l1.x + l1.dx * t, y: l1.y + l1.dy * t };
}

export const CARD_W_MM = 85.6, CARD_H_MM = 53.98, CARD_R_MM = 3.18;

/**
 * Nắn phẳng thẻ về hình chữ nhật đúng tỉ lệ, ở `pxPerMm` (600 dpi ≈ 23.62), có nới viền `padMm` mỗi bên
 * (lấy thêm ảnh thật ngoài mép để không lẹm thẻ; kích thước thẻ vẫn giữ đúng 85.6 × 53.98 mm).
 */
export function warpCard(cv, src, corners, pxPerMm = 11.8, padMm = 0) {
  let p = corners;
  if (dist(p[0], p[1]) < dist(p[1], p[2])) p = [p[3], p[0], p[1], p[2]]; // dọc -> ngang
  const pad = padMm * pxPerMm;
  const cw = CARD_W_MM * pxPerMm, ch = CARD_H_MM * pxPerMm;
  const outW = Math.round(cw + 2 * pad), outH = Math.round(ch + 2 * pad);
  const s = cv.matFromArray(4, 1, cv.CV_32FC2, p.flatMap((q) => [q.x, q.y]));
  const d = cv.matFromArray(4, 1, cv.CV_32FC2, [pad, pad, pad + cw, pad, pad + cw, pad + ch, pad, pad + ch]);
  const M = cv.getPerspectiveTransform(s, d);
  const out = new cv.Mat();
  cv.warpPerspective(src, out, M, new cv.Size(outW, outH), cv.INTER_CUBIC, cv.BORDER_REPLICATE);
  s.delete(); d.delete(); M.delete();
  return out;
}

/**
 * Làm sạch kiểu máy quét: ước lượng nền sáng (độ chiếu sáng) rồi chia ra để xoá bóng tay/bóng máy,
 * cân lại mức trắng-đen, tăng nét nhẹ. mode: 'auto' | 'sharp' | 'bw'.
 */
export function enhanceCard(cv, rgba, mode = 'auto') {
  const rgb = new cv.Mat();
  cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
  const W = rgb.cols, H = rgb.rows;
  // nền: đóng (xoá chữ/chi tiết tối) rồi làm mờ thật mạnh
  const k = Math.max(15, Math.round(Math.min(W, H) / 12) | 1);
  const ker = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(k, k));
  const bg = new cv.Mat();
  cv.morphologyEx(rgb, bg, cv.MORPH_CLOSE, ker);
  const bk = Math.round(Math.min(W, H) / 4) | 1;
  cv.GaussianBlur(bg, bg, new cv.Size(bk, bk), 0);
  ker.delete();
  const src = rgb.data, b = bg.data;
  const N = W * H;
  // độ sáng nền (chỉ 1 kênh) -> chỉ bù sáng, GIỮ NGUYÊN màu thẻ
  const bgL = new Float32Array(N);
  for (let i = 0, j = 0; j < N; i += 3, j++) bgL[j] = 0.299 * b[i] + 0.587 * b[i + 1] + 0.114 * b[i + 2];
  const sb = Float32Array.from(bgL).sort();
  const target = sb[Math.floor(N * 0.9)];
  const flat = new Float32Array(N * 3);
  const lum = new Float32Array(N);
  for (let i = 0, j = 0; j < N; i += 3, j++) {
    const g = Math.min(2.2, target / Math.max(10, bgL[j]));
    flat[i] = src[i] * g; flat[i + 1] = src[i + 1] * g; flat[i + 2] = src[i + 2] * g;
    lum[j] = 0.299 * flat[i] + 0.587 * flat[i + 1] + 0.114 * flat[i + 2];
  }
  const sorted = Float32Array.from(lum).sort();
  const lo = sorted[Math.floor(N * 0.01)], hi = sorted[Math.floor(N * 0.997)];
  const gain = 250 / Math.max(20, hi - lo);
  const sat = mode === 'sharp' ? 1.15 : 1.08;
  const out = new Uint8ClampedArray(N * 4);
  for (let i = 0, j = 0; j < N; i += 3, j++) {
    const L = (lum[j] - lo) * gain;
    if (mode === 'bw') {
      const g = L < 128 ? L * 0.85 : 255 - (255 - L) * 0.6;
      out[j * 4] = out[j * 4 + 1] = out[j * 4 + 2] = g;
    } else {
      // giữ sắc độ: kéo giãn theo độ sáng, tăng bão hoà nhẹ
      const k = L / Math.max(1, lum[j]);
      for (let c = 0; c < 3; c++) out[j * 4 + c] = L + (flat[i + c] * k - L) * sat;
    }
    out[j * 4 + 3] = 255;
  }
  rgb.delete(); bg.delete();
  let res = cv.matFromImageData({ data: out, width: W, height: H });
  if (mode !== 'auto' || true) {
    // unsharp mask: auto nhẹ, sharp mạnh
    const amt = mode === 'sharp' ? 0.9 : mode === 'bw' ? 0.6 : 0.4;
    const bl = new cv.Mat();
    cv.GaussianBlur(res, bl, new cv.Size(0, 0), Math.max(1, W / 900));
    const sh = new cv.Mat();
    cv.addWeighted(res, 1 + amt, bl, -amt, 0, sh);
    bl.delete(); res.delete(); res = sh;
  }
  if (mode === 'sharp') {
    const c2 = new cv.Mat();
    res.convertTo(c2, -1, 1.12, -14);
    res.delete(); res = c2;
  }
  return res;
}

/** fraction of the quad perimeter (minus corner zones) lying on edge pixels; mixes mean and weakest side */
function edgeSupport(d, W, H, p) {
  const fr = [];
  for (let s = 0; s < 4; s++) {
    const a = p[s], b = p[(s + 1) % 4];
    const n = Math.max(20, Math.round(dist(a, b) / 2));
    let hit = 0, tot = 0;
    for (let t = 0; t <= n; t++) {
      const f = t / n;
      if (f < 0.1 || f > 0.9) continue;
      const x = Math.round(a.x + (b.x - a.x) * f), y = Math.round(a.y + (b.y - a.y) * f);
      tot++;
      if (x >= 0 && y >= 0 && x < W && y < H && d[y * W + x]) hit++;
    }
    fr.push(tot ? hit / tot : 0);
  }
  const mean = fr.reduce((a, b) => a + b, 0) / 4;
  return 0.5 * mean + 0.5 * Math.min(...fr);
}

/** Quads from pairs of long straight lines (robust when something crosses the card edge). */
function houghQuads(cv, edges, W, H, cands) {
  // HoughLinesP có yếu tố ngẫu nhiên -> cố định hạt giống và gộp vài lần chạy để kết quả ổn định, giống nhau mọi máy
  const minDim = Math.min(W, H);
  const lines = [];
  for (const seed of [1, 7, 42]) {
    if (cv.setRNGSeed) cv.setRNGSeed(seed);
    const segs = new cv.Mat();
    cv.HoughLinesP(edges, segs, 1, Math.PI / 180, 30, minDim * 0.12, 12);
    const nSeg = segs.data32S.length / 4;
    for (let i = 0; i < nSeg; i++) {
      const [x1, y1, x2, y2] = segs.data32S.slice(i * 4, i * 4 + 4);
      const len = Math.hypot(x2 - x1, y2 - y1);
      let th = Math.atan2(y2 - y1, x2 - x1) + Math.PI / 2; // góc pháp tuyến
      th = ((th % Math.PI) + Math.PI) % Math.PI;
      const rho = x1 * Math.cos(th) + y1 * Math.sin(th);
      const m = lines.find((l) => angDiff(l.th, th) < 0.05 && Math.abs(l.rho - rho * (Math.abs(l.th - th) > Math.PI / 2 ? -1 : 1)) < 8);
      if (m) m.len += len;
      else lines.push({ th, rho, len });
    }
    segs.delete();
  }
  lines.sort((a, b) => b.len - a.len);
  if (lines.length < 4) return;
  const top = lines;
  // Thử vài hướng chính (theo tổng độ dài đường), không chỉ đường dài nhất (mép tay nghiêng có thể dài hơn cạnh thẻ)
  const bins = new Array(36).fill(0); // 5° mỗi ô, trục [0, 180)
  for (const l of top) bins[Math.floor(((l.th * 180) / Math.PI) / 5) % 36] += l.len;
  const fold = new Array(18).fill(0); // gộp hướng vuông góc: thẻ có 2 hướng cách nhau 90°
  for (let i = 0; i < 36; i++) fold[i % 18] += bins[i] + (bins[(i - 1 + 36) % 36] + bins[(i + 1) % 36]) * 0.5;
  const peaks = fold.map((v, i) => ({ v, i })).sort((x, y) => y.v - x.v);
  const tried = [];
  for (const pk of peaks) {
    if (tried.length >= 3) break;
    if (tried.some((t) => Math.min(Math.abs(t - pk.i), 18 - Math.abs(t - pk.i)) < 3)) continue;
    tried.push(pk.i);
  }
  const asLine = (l) => ({ x: l.rho * Math.cos(l.th), y: l.rho * Math.sin(l.th), dx: -Math.sin(l.th), dy: Math.cos(l.th) });
  for (const t of tried) {
    const th0 = ((t * 5 + 2.5) * Math.PI) / 180;
    const gA = top.filter((l) => angDiff(l.th, th0) < 0.3).slice(0, 20);
    const gB = top.filter((l) => angDiff(l.th, th0 + Math.PI / 2) < 0.3).slice(0, 20);
  for (let i = 0; i < gA.length; i++) for (let j = i + 1; j < gA.length; j++) {
      for (let u = 0; u < gB.length; u++) for (let v = u + 1; v < gB.length; v++) {
        const L = [gA[i], gB[u], gA[j], gB[v]].map(asLine);
        const pts = [];
        for (let q = 0; q < 4; q++) { const p = intersect(L[q], L[(q + 1) % 4]); if (!p) break; pts.push(p); }
        if (pts.length < 4) continue;
        if (pts.some((p) => p.x < -W * 0.02 || p.y < -H * 0.02 || p.x > W * 1.02 || p.y > H * 1.02)) continue;
        const o = orderPts(pts);
        if (polyArea(o) < W * H * 0.05) continue;
        cands.push({ pts: o, score: 0, method: 'hough' });
      }
    }
  }
}

function angDiff(a, b) {
  let d = Math.abs(a - b) % Math.PI;
  return Math.min(d, Math.PI - d);
}

/** Colour difference (ΔE in Lab, 8-bit scale) between a band just inside and just outside each side; returns the weakest side. */
function sideContrast(lab, W, H, p) {
  return Math.min(...sideContrasts(lab, W, H, p));
}

function sideContrasts(lab, W, H, p) {
  const cx = (p[0].x + p[1].x + p[2].x + p[3].x) / 4, cy = (p[0].y + p[1].y + p[2].y + p[3].y) / 4;
  const off = Math.max(4, Math.min(W, H) * 0.012);
  const at = (x, y) => {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= W || y >= H) return null;
    const i = (y * W + x) * 3;
    return [lab[i], lab[i + 1], lab[i + 2]];
  };
  const sides = [];
  for (let s = 0; s < 4; s++) {
    const a = p[s], b = p[(s + 1) % 4];
    const len = dist(a, b);
    let nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    if ((cx - mx) * nx + (cy - my) * ny < 0) { nx = -nx; ny = -ny; } // n points inward
    const ds = [];
    for (let t = 1; t < 16; t++) {
      const f = 0.12 + (0.76 * t) / 16;
      const px = a.x + (b.x - a.x) * f, py = a.y + (b.y - a.y) * f;
      const i = at(px + nx * off, py + ny * off), o = at(px - nx * off, py - ny * off);
      if (!i || !o) continue;
      ds.push(Math.hypot(i[0] - o[0], i[1] - o[1], i[2] - o[2]));
    }
    if (ds.length < 4) { sides.push(0); continue; }
    ds.sort((x, y) => x - y);
    sides.push(ds[Math.floor(ds.length / 2)]);
  }
  return sides;
}

/**
 * Đẩy từng cạnh ra ngoài nếu phía ngoài vẫn còn "màu thẻ" (cạnh đang nằm trên đường kẻ bên trong thẻ).
 * Dò profile màu theo pháp tuyến, chọn chỗ chuyển màu mạnh nhất từ màu thẻ sang màu nền.
 */
function growSides(lab, W, H, p) {
  const cx = (p[0].x + p[1].x + p[2].x + p[3].x) / 4, cy = (p[0].y + p[1].y + p[2].y + p[3].y) / 4;
  const lines = [];
  let moved = false;
  for (let s = 0; s < 4; s++) {
    const a = p[s], b = p[(s + 1) % 4];
    const len = dist(a, b);
    let nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    if ((cx - mx) * nx + (cy - my) * ny > 0) { nx = -nx; ny = -ny; } // n points OUTward
    const other = dist(p[(s + 1) % 4], p[(s + 2) % 4]);
    const maxOut = Math.round(other * 0.2);
    const meanAt = (o) => {
      let L = 0, A = 0, B = 0, n = 0;
      for (let t = 0; t <= 24; t++) {
        const f = 0.15 + (0.7 * t) / 24;
        const x = Math.round(a.x + (b.x - a.x) * f + nx * o), y = Math.round(a.y + (b.y - a.y) * f + ny * o);
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const i = (y * W + x) * 3;
        L += lab[i]; A += lab[i + 1]; B += lab[i + 2]; n++;
      }
      return n > 8 ? [L / n, A / n, B / n] : null;
    };
    const ref = meanAt(-Math.max(6, other * 0.04));
    let shift = 0;
    if (ref) {
      const prof = [];
      for (let o = -2; o <= maxOut; o++) {
        const c = meanAt(o);
        if (!c) break;
        prof.push({ o, d: Math.hypot(c[0] - ref[0], c[1] - ref[1], c[2] - ref[2]) });
      }
      // first offset where colour leaves the card colour for good (stays different for 4px)
      const T = 14;
      for (let i = 0; i + 4 < prof.length; i++) {
        if (prof.slice(i, i + 5).every((q) => q.d > T)) { shift = Math.max(0, prof[i].o - 1); break; }
      }
      if (shift > 2) moved = true; else shift = 0;
    }
    lines.push({ x: a.x + nx * shift, y: a.y + ny * shift, dx: (b.x - a.x) / len, dy: (b.y - a.y) / len });
  }
  if (!moved) return null;
  const out = [];
  for (let i = 0; i < 4; i++) { const q = intersect(lines[(i + 3) % 4], lines[i]); if (!q) return null; out.push(q); }
  return out;
}

/**
 * Ảnh chụp gần thẳng mà khung hụt tỉ lệ 85.6 : 53.98 -> một cạnh đang nằm lẹm vào trong
 * (thường là cạnh đè lên tay/nền cùng màu). Đẩy cạnh có độ chênh màu yếu hơn ra cho đủ tỉ lệ.
 */
function fixAspect(lab, W, H, p) {
  const top = dist(p[0], p[1]), right = dist(p[1], p[2]), bottom = dist(p[2], p[3]), left = dist(p[3], p[0]);
  // chỉ khi gần như nhìn thẳng (cạnh đối gần bằng nhau), phối cảnh mạnh thì tỉ lệ không tin được
  if (Math.min(top, bottom) / Math.max(top, bottom) < 0.94 || Math.min(left, right) / Math.max(left, right) < 0.94) return null;
  const wAvg = (top + bottom) / 2, hAvg = (left + right) / 2;
  const landscape = wAvg >= hAvg;
  const long = landscape ? wAvg : hAvg, short = landscape ? hAvg : wAvg;
  const ratio = long / short;
  const con = sideContrasts(lab, W, H, p); // [top, right, bottom, left]
  let sides, need;
  if (ratio > CARD_RATIO * 1.03) {
    need = long / CARD_RATIO - short; // chiều ngắn bị hụt
    sides = landscape ? [0, 2] : [1, 3];
  } else if (ratio < CARD_RATIO / 1.03) {
    need = short * CARD_RATIO - long; // chiều dài bị hụt
    sides = landscape ? [1, 3] : [0, 2];
  } else return null;
  if (need > short * 0.15) return null; // lệch quá nhiều: không đoán
  const s = con[sides[0]] <= con[sides[1]] ? sides[0] : sides[1];
  const cx = (p[0].x + p[1].x + p[2].x + p[3].x) / 4, cy = (p[0].y + p[1].y + p[2].y + p[3].y) / 4;
  const a = p[s], b = p[(s + 1) % 4];
  const len = dist(a, b);
  let nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
  if ((cx - (a.x + b.x) / 2) * nx + (cy - (a.y + b.y) / 2) * ny > 0) { nx = -nx; ny = -ny; }
  const out = p.map((q) => ({ ...q }));
  out[s] = { x: a.x + nx * need, y: a.y + ny * need };
  out[(s + 1) % 4] = { x: b.x + nx * need, y: b.y + ny * need };
  return out;
}
