// ============================================================
// In CCCD / GPLX — chụp 2 mặt, tự bắt 4 góc, nắn phẳng, khử bóng, in đúng 85.6 × 53.98 mm
// ============================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { loadImageFile } from '../../utils/image';
import {
  CARD_H_MM, CARD_W_MM, detectCorners, loadCv, loadImg, printCards, renderCard,
  type CardFilter, type CardLayout, type Pt,
} from '../../utils/idcard';
import { NumberInput } from '../common/NumberInput';
import { useProjectStore } from '../../store/useProjectStore';
import './Dialogs.css';

type Side = 'front' | 'back';
interface SideState {
  img: HTMLImageElement;
  corners: Pt[];
  found: boolean;
  preview: string | null;
}

const FILTERS: { id: CardFilter; label: string; title: string }[] = [
  { id: 'none', label: 'Gốc', title: 'Giữ nguyên màu ảnh chụp' },
  { id: 'auto', label: 'Tự động', title: 'Xoá bóng tay/bóng máy, cân sáng, giữ màu thẻ' },
  { id: 'sharp', label: 'Rõ nét', title: 'Như Tự động, chữ đậm và nét hơn' },
  { id: 'bw', label: 'Đen trắng', title: 'Kiểu bản photocopy' },
];

const PRINT_PX_PER_MM = 600 / 25.4; // 600 dpi
const PREVIEW_PX_PER_MM = 6;

const lsNum = (k: string, d: number) => {
  const v = parseFloat(localStorage.getItem(k) ?? '');
  return Number.isFinite(v) ? v : d;
};

export function IdCardDialog({ onClose }: { onClose: () => void }) {
  const showToast = useProjectStore((s) => s.showToast);
  const [sides, setSides] = useState<Record<Side, SideState | null>>({ front: null, back: null });
  const [active, setActive] = useState<Side>('front');
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<CardFilter>(() => (localStorage.getItem('idcard_filter') as CardFilter) || 'auto');
  const [padMm, setPadMm] = useState(() => lsNum('idcard_pad', 1));
  const [rounded, setRounded] = useState(() => localStorage.getItem('idcard_rounded') !== 'false');
  const [layout, setLayout] = useState<CardLayout>(() => (localStorage.getItem('idcard_layout') as CardLayout) || 'same');
  const [copies, setCopies] = useState(1);
  const [offX, setOffX] = useState(() => lsNum('idcard_offx', 0));
  const [offY, setOffY] = useState(() => lsNum('idcard_offy', 0));

  useEffect(() => {
    localStorage.setItem('idcard_filter', filter);
    localStorage.setItem('idcard_pad', String(padMm));
    localStorage.setItem('idcard_rounded', String(rounded));
    localStorage.setItem('idcard_layout', layout);
    localStorage.setItem('idcard_offx', String(offX));
    localStorage.setItem('idcard_offy', String(offY));
  }, [filter, padMm, rounded, layout, offX, offY]);

  // Tải sẵn OpenCV khi mở hộp thoại
  useEffect(() => {
    loadCv().catch(() => showToast('Không tải được bộ xử lý ảnh'));
  }, [showToast]);

  const loadSide = async (side: Side, file: File) => {
    try {
      setBusy('Đang dò cạnh thẻ…');
      const { dataUrl } = await loadImageFile(file);
      const img = await loadImg(dataUrl);
      const { corners, found } = await detectCorners(img);
      setSides((s) => ({ ...s, [side]: { img, corners, found, preview: null } }));
      setActive(side);
      if (!found) showToast('Chưa tự bắt được thẻ — kéo 4 chấm vào đúng 4 góc');
    } catch (err) {
      console.error('[idcard] load failed', err);
      showToast(`Không xử lý được ảnh: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const redetect = async (side: Side) => {
    const st = sides[side];
    if (!st) return;
    setBusy('Đang dò cạnh thẻ…');
    const { corners, found } = await detectCorners(st.img);
    setBusy(null);
    setSides((s) => ({ ...s, [side]: { ...st, corners, found, preview: null } }));
    if (!found) showToast('Chưa tự bắt được thẻ — kéo 4 chấm vào đúng 4 góc');
  };

  const setCorners = useCallback((side: Side, corners: Pt[]) => {
    setSides((s) => (s[side] ? { ...s, [side]: { ...s[side]!, corners } } : s));
  }, []);

  // Xem trước (debounce)
  const frontKey = sides.front ? sides.front.corners.map((p) => `${p.x | 0},${p.y | 0}`).join() : '';
  const backKey = sides.back ? sides.back.corners.map((p) => `${p.x | 0},${p.y | 0}`).join() : '';
  useEffect(() => {
    const t = setTimeout(async () => {
      for (const side of ['front', 'back'] as Side[]) {
        const st = sides[side];
        if (!st) continue;
        const c = await renderCard(st.img, st.corners, { filter, padMm, pxPerMm: PREVIEW_PX_PER_MM });
        const url = c.toDataURL('image/jpeg', 0.85);
        setSides((s) => (s[side] && s[side]!.img === st.img ? { ...s, [side]: { ...s[side]!, preview: url } } : s));
      }
    }, 180);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frontKey, backKey, filter, padMm]);

  const handlePrint = async () => {
    if (!sides.front && !sides.back) return;
    setBusy('Đang chuẩn bị bản in 600 dpi…');
    try {
      const out: Record<Side, string | null> = { front: null, back: null };
      for (const side of ['front', 'back'] as Side[]) {
        const st = sides[side];
        if (!st) continue;
        const c = await renderCard(st.img, st.corners, { filter, padMm, pxPerMm: PRINT_PX_PER_MM });
        out[side] = c.toDataURL('image/jpeg', 0.95);
      }
      printCards({ front: out.front, back: out.back, layout, copies, padMm, rounded, backOffsetX: offX, backOffsetY: offY });
      if (layout === 'duplex') {
        showToast('In 2 mặt: chọn "In 2 mặt – lật cạnh dài" trong máy in. Không có thì in trang 1, lật giấy, in trang 2');
      }
    } finally {
      setBusy(null);
    }
  };

  const cur = sides[active];

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card idcard-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">🪪 In CCCD / Giấy phép lái xe</div>
          <button className="btn-icon" onClick={onClose} title="Đóng">✕</button>
        </div>

        <div className="modal-body idcard-body">
          <div className="idcard-main">
            <div className="idcard-tabs">
              {(['front', 'back'] as Side[]).map((side) => (
                <SideSlot
                  key={side}
                  side={side}
                  state={sides[side]}
                  active={active === side}
                  onPick={() => setActive(side)}
                  onFile={(f) => loadSide(side, f)}
                  onClear={() => setSides((s) => ({ ...s, [side]: null }))}
                />
              ))}
            </div>

            {cur ? (
              <>
                <CornerEditor
                  key={active}
                  img={cur.img}
                  corners={cur.corners}
                  onChange={(c) => setCorners(active, c)}
                />
                <div className="idcard-hint">
                  Kéo 4 chấm cam vào đúng 4 góc thẻ (góc bo tròn: đặt ở chỗ 2 cạnh thẳng gặp nhau).
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => redetect(active)}>
                    🔍 Tự dò lại
                  </button>
                </div>
              </>
            ) : (
              <div className="idcard-empty">
                Chọn ảnh chụp <b>{active === 'front' ? 'mặt trước' : 'mặt sau'}</b> ở ô phía trên.
                <br />
                Mẹo: đặt thẻ trên nền tối hoặc nền gỗ, chụp thẳng, tránh đèn chiếu thẳng vào tem 3D.
              </div>
            )}
          </div>

          <div className="idcard-side">
            <div className="idcard-previews">
              {(['front', 'back'] as Side[]).map((side) => (
                <div key={side} className="idcard-preview">
                  <span>{side === 'front' ? 'Mặt trước' : 'Mặt sau'}</span>
                  {sides[side]?.preview ? (
                    <img
                      src={sides[side]!.preview!}
                      style={{ borderRadius: rounded ? `${((3.18 + padMm) / (CARD_W_MM + 2 * padMm)) * 100}% / ${((3.18 + padMm) / (CARD_H_MM + 2 * padMm)) * 100}%` : 0 }}
                      alt=""
                    />
                  ) : (
                    <div className="idcard-preview-empty">—</div>
                  )}
                </div>
              ))}
            </div>

            <div className="idcard-group">
              <label>Làm đẹp ảnh</label>
              <div className="idcard-seg">
                {FILTERS.map((f) => (
                  <button key={f.id} type="button" title={f.title}
                    className={`btn btn-sm ${filter === f.id ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setFilter(f.id)}>{f.label}</button>
                ))}
              </div>
            </div>

            <div className="idcard-group idcard-row">
              <label title="Lấy thêm một chút ảnh ngoài mép để không lẹm thẻ. Thẻ vẫn in đúng 85,6 × 53,98 mm">Nới viền (mm)</label>
              <NumberInput value={padMm} min={0} max={3} decimals={1} onCommit={(v) => setPadMm(Math.max(0, Math.min(3, v)))} />
              <label className="idcard-check">
                <input type="checkbox" checked={rounded} onChange={(e) => setRounded(e.target.checked)} /> Bo góc như thẻ
              </label>
            </div>

            <div className="idcard-group">
              <label>Kiểu in (A4, đúng kích thước thật)</label>
              <div className="idcard-seg">
                <button type="button" className={`btn btn-sm ${layout === 'same' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setLayout('same')} title="Mặt trước và mặt sau nằm cạnh nhau trên cùng 1 mặt giấy">
                  Trước + sau cùng 1 mặt
                </button>
                <button type="button" className={`btn btn-sm ${layout === 'duplex' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setLayout('duplex')} title="Mặt trước ở mặt giấy trước, mặt sau ở mặt giấy sau, trùng khít như thẻ thật">
                  In 2 mặt như thẻ thật
                </button>
              </div>
            </div>

            <div className="idcard-group idcard-row">
              <label>Số bộ</label>
              <NumberInput value={copies} min={1} max={4} decimals={0} onCommit={(v) => setCopies(Math.max(1, Math.min(4, Math.round(v))))} />
            </div>

            {layout === 'duplex' && (
              <div className="idcard-group idcard-row">
                <label title="Mặt sau in lệch so với mặt trước? Nhập số mm để bù. Dương = sang phải / xuống dưới">Bù lệch mặt sau X / Y (mm)</label>
                <NumberInput value={offX} min={-10} max={10} decimals={1} onCommit={setOffX} />
                <NumberInput value={offY} min={-10} max={10} decimals={1} onCommit={setOffY} />
              </div>
            )}

            <div className="idcard-note">
              Khi in chọn tỉ lệ <b>100% / Kích thước thật</b>, tắt “Vừa trang (Fit to page)”.
            </div>
          </div>
        </div>

        <div className="modal-footer">
          {busy && <span className="idcard-busy">{busy}</span>}
          <button type="button" className="btn btn-secondary" onClick={onClose}>Đóng</button>
          <button type="button" className="btn btn-primary" disabled={!!busy || (!sides.front && !sides.back)} onClick={handlePrint}>
            🖨️ In thẻ
          </button>
        </div>
      </div>
    </div>
  );
}

function SideSlot({ side, state, active, onPick, onFile, onClear }: {
  side: Side; state: SideState | null; active: boolean;
  onPick: () => void; onFile: (f: File) => void; onClear: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const label = side === 'front' ? 'Mặt trước' : 'Mặt sau';
  return (
    <div
      className={`idcard-slot ${active ? 'active' : ''}`}
      onClick={() => (state ? onPick() : inputRef.current?.click())}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) onFile(f); }}
    >
      <input ref={inputRef} type="file" accept="image/*" hidden
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
      <b>{label}</b>
      {state ? (
        <span className="idcard-slot-actions">
          {state.found ? '✓ Đã bắt góc' : '⚠ Chỉnh tay'}
          <button type="button" className="btn btn-secondary btn-sm" onClick={(e) => { e.stopPropagation(); inputRef.current?.click(); }}>Đổi ảnh</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={(e) => { e.stopPropagation(); onClear(); }}>Xoá</button>
        </span>
      ) : (
        <span>📷 Bấm hoặc kéo ảnh vào</span>
      )}
    </div>
  );
}

/** Ảnh + 4 chấm góc kéo được, có kính lúp khi kéo. */
function CornerEditor({ img, corners, onChange }: { img: HTMLImageElement; corners: Pt[]; onChange: (c: Pt[]) => void }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const lensRef = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [box, setBox] = useState({ w: 1, h: 1 });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const fit = () => {
      const maxW = el.clientWidth, maxH = el.clientHeight;
      const k = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight);
      setBox({ w: img.naturalWidth * k, h: img.naturalHeight * k });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [img]);

  const scale = box.w / img.naturalWidth;

  const drawLens = (p: Pt) => {
    const c = lensRef.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    const size = c.width;
    const srcSize = size / (scale * 3); // phóng 3× so với màn hình
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(img, p.x - srcSize / 2, p.y - srcSize / 2, srcSize, srcSize, 0, 0, size, size);
    ctx.strokeStyle = '#ff7a00';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(size / 2, 0); ctx.lineTo(size / 2, size);
    ctx.moveTo(0, size / 2); ctx.lineTo(size, size / 2);
    ctx.stroke();
  };

  const toImg = (e: React.PointerEvent) => {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(img.naturalWidth, (e.clientX - r.left) / scale)),
      y: Math.max(0, Math.min(img.naturalHeight, (e.clientY - r.top) / scale)),
    };
  };

  const onMove = (e: React.PointerEvent) => {
    if (drag === null) return;
    const p = toImg(e);
    const next = corners.map((c, i) => (i === drag ? p : c));
    onChange(next);
    drawLens(p);
  };

  const pts = corners.map((p) => `${p.x * scale},${p.y * scale}`).join(' ');
  const lensPos = drag !== null ? corners[drag] : null;

  return (
    <div className="idcard-editor" ref={wrapRef}>
      <div className="idcard-stage" style={{ width: box.w, height: box.h }}>
        <img src={img.src} width={box.w} height={box.h} alt="" draggable={false} />
        <svg
          width={box.w}
          height={box.h}
          onPointerMove={onMove}
          onPointerUp={() => setDrag(null)}
          onPointerLeave={() => setDrag(null)}
        >
          <polygon points={pts} fill="rgba(255,122,0,0.12)" stroke="#ff7a00" strokeWidth={2} />
          {corners.map((p, i) => (
            <circle
              key={i}
              cx={p.x * scale}
              cy={p.y * scale}
              r={11}
              className="idcard-handle"
              onPointerDown={(e) => {
                (e.currentTarget.ownerSVGElement as SVGSVGElement).setPointerCapture(e.pointerId);
                setDrag(i);
                drawLens(p);
              }}
            />
          ))}
        </svg>
        {lensPos && (
          <canvas
            ref={lensRef}
            width={130}
            height={130}
            className="idcard-lens"
            style={{
              left: lensPos.x * scale > box.w / 2 ? 8 : box.w - 138,
              top: 8,
            }}
          />
        )}
      </div>
    </div>
  );
}
