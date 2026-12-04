// ============================================================
// PhotoPrint Local — Main Project Store (Zustand)
// ============================================================

import { create } from 'zustand';
import { v4 as uuidv4 } from 'uuid';
import type {
  PrintObject,
  PaperSizeType,
  UnitType,
} from '../types';
import { PAPER_SIZES, DEFAULT_SPACING_MM } from '../constants/paper';
import { autoLayout, calculateOptimalSpacing } from '../utils/layout';
import { getRotatedPositionAroundCenter } from '../utils/geometry';
import { findFreeSpot, footprint, keepOrientation, normAngle, positionForFootprint, resizeWithCrop, round2 } from '../utils/crop';

/** Đặt các ảnh mới vào chỗ trống trên giấy mà KHÔNG xếp lại các ảnh đã có. Trả về số ảnh hết chỗ. */
function placeIntoFreeSpots(
  existing: PrintObject[],
  incoming: PrintObject[],
  paperW: number,
  paperH: number,
  margin: number,
  gap: number
): { placed: PrintObject[]; outside: number } {
  const taken = existing.map(footprint);
  const placed: PrintObject[] = [];
  let outside = 0;
  for (const obj of incoming) {
    const fp = footprint({ ...obj, xMm: 0, yMm: 0 });
    let spot = findFreeSpot(fp.w, fp.h, taken, paperW, paperH, margin, gap);
    let rotation = obj.rotation || 0;
    if (!spot) {
      // Thử xoay 90° nếu nằm ngang mới vừa chỗ trống
      const rot = normAngle(rotation + 90);
      const fpr = footprint({ ...obj, xMm: 0, yMm: 0, rotation: rot });
      const s2 = findFreeSpot(fpr.w, fpr.h, taken, paperW, paperH, margin, gap);
      if (s2) { spot = s2; rotation = rot; }
    }
    if (!spot) outside++;
    const pos = spot ? positionForFootprint(obj, rotation, spot.x, spot.y) : positionForFootprint(obj, rotation, margin, margin);
    const next = { ...obj, rotation, ...pos };
    placed.push(next);
    taken.push(footprint(next));
  }
  return { placed, outside };
}


// ---- Undo/Redo State Snapshot ----
interface UndoSnapshot {
  objects: PrintObject[];
  paperSize: PaperSizeType;
}

interface ProjectState {
  // Paper
  paperSize: PaperSizeType;
  setPaperSize: (size: PaperSizeType) => void;
  fitObjectsToPaper: (targetSize?: PaperSizeType) => void;

  // Objects
  objects: PrintObject[];
  selectedObjectId: string | null;
  selectedObjectIds: string[];
  selectObject: (id: string | null) => void;
  selectObjects: (ids: string[]) => void;

  // Add image
  addObject: (obj: Omit<PrintObject, 'id'>) => string;
  /** Thêm nhiều ảnh một lần (1 bước hoàn tác), đặt vào chỗ trống, không xếp lại ảnh cũ. */
  addObjects: (objs: Omit<PrintObject, 'id'>[]) => string[];
  /** Đổi cỡ in cho các ảnh (cắt lại cho khớp tỉ lệ, không méo). */
  resizeObjects: (ids: string[], widthMm: number, heightMm: number, opts?: { keepOrientation?: boolean; silent?: boolean }) => void;
  removeObject: (id: string) => void;
  removeSelected: () => void;
  updateObject: (id: string, updates: Partial<PrintObject>) => void;
  rotateObject: (id: string, deltaDeg: number) => void;
  fitSelectedToFullPaper: () => void;
  clearAll: () => void;

  // Duplicate
  duplicateObject: (id: string, count?: number) => void;
  duplicateSelected: (count?: number) => void;

  // Clipboard (Copy / Paste)
  clipboard: PrintObject[];
  copySelected: () => void;
  paste: () => void;

  // Auto layout & Spacing
  spacingMm: number;
  setSpacingMm: (spacing: number) => void;
  runAutoLayout: () => void;
  autoFitSpacing: () => void;
  fillPaper: () => void;

  // Senior / Easy Mode
  easyMode: boolean;
  toggleEasyMode: () => void;

  // Safe Margin (Lề an toàn)
  marginEnabled: boolean;
  setMarginEnabled: (enabled: boolean) => void;
  marginMm: number;
  setMarginMm: (margin: number) => void;

  // Cutting Border (Viền đen cắt ảnh thẻ)
  borderEnabled: boolean;
  setBorderEnabled: (enabled: boolean) => void;
  borderWidthMm: number;
  setBorderWidthMm: (width: number) => void;
  borderColor: string;
  setBorderColor: (color: string) => void;

  // Aspect ratio lock (Khóa / mở khóa kéo méo ảnh)
  lockRatio: boolean;
  setLockRatio: (locked: boolean) => void;
  toggleLockRatio: () => void;

  // Alignment & Distribution
  alignObjects: (
    type:
      | 'left'
      | 'center-h'
      | 'right'
      | 'top'
      | 'center-v'
      | 'bottom'
      | 'center-paper'
  ) => void;
  distributeObjects: (axis: 'horizontal' | 'vertical') => void;

  // Snap
  snapEnabled: boolean;
  setSnapEnabled: (enabled: boolean) => void;

  // Unit display
  unit: UnitType;
  setUnit: (unit: UnitType) => void;

  // Zoom (visual only, does not affect print)
  zoom: number;
  setZoom: (zoom: number) => void;

  // Last used size preset (mm)
  lastUsedSize: { widthMm: number; heightMm: number } | null;
  setLastUsedSize: (size: { widthMm: number; heightMm: number }) => void;

  // Undo / Redo
  undoStack: UndoSnapshot[];
  redoStack: UndoSnapshot[];
  pushUndo: () => void;
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;

  // Size picker dialog
  showSizePicker: boolean;
  pendingImages: Array<{
    dataUrl: string;
    width: number;
    height: number;
    fileName: string;
  }>;
  openSizePicker: (images: Array<{
    dataUrl: string;
    width: number;
    height: number;
    fileName: string;
  }>) => void;
  closeSizePicker: () => void;

  // Crop editor
  showCropEditor: boolean;
  cropTargetId: string | null;
  cropTargetRatio: number | null;
  openCropEditor: (objectId: string, targetRatio: number) => void;
  closeCropEditor: () => void;

  // Print preview
  showPreview: boolean;
  setShowPreview: (show: boolean) => void;

  // Settings dialog & defaults
  showSettings: boolean;
  openSettings: () => void;
  closeSettings: () => void;
  saveAllSettingsAsDefault: (settings?: {
    paperSize?: PaperSizeType;
    unit?: UnitType;
    borderEnabled?: boolean;
    borderWidthMm?: number;
    borderColor?: string;
    marginEnabled?: boolean;
    marginMm?: number;
    spacingMm?: number;
    lockRatio?: boolean;
  }) => void;
  resetDefaultSettings: () => void;

  // Project save/open (.photoprint)
  exportProject: () => void;
  importProject: (jsonData: string) => void;

  // Toast feedback
  toastMessage: string | null;
  showToast: (message: string) => void;
}

let _toastTimer: ReturnType<typeof setTimeout> | null = null;

function keepValidSelection(state: { selectedObjectIds: string[] }, objects: PrintObject[]) {
  const ids = new Set(objects.map((o) => o.id));
  const sel = state.selectedObjectIds.filter((id) => ids.has(id));
  return { selectedObjectIds: sel, selectedObjectId: sel[0] || null };
}

export const useProjectStore = create<ProjectState>((set, get) => ({
  // ---- Paper ----
  paperSize: (localStorage.getItem('photoprint_paperSize') as PaperSizeType) || 'A4',
  setPaperSize: (size) => {
    const currentPaper = get().paperSize;
    if (currentPaper === size) return;

    localStorage.setItem('photoprint_paperSize', size);
    get().pushUndo();

    const currentObjects = get().objects;
    const newPaper = PAPER_SIZES[size];
    const margin = get().marginEnabled ? get().marginMm : 0;
    const maxAllowedW = Math.max(10, newPaper.widthMm - 2 * margin);
    const maxAllowedH = Math.max(10, newPaper.heightMm - 2 * margin);

    let needsReformat = false;
    const adjustedObjects = currentObjects.map((obj) => {
      let w = obj.widthMm;
      let h = obj.heightMm;

      // If photo itself is larger than the printable paper area (crucial when switching A4 -> A5!)
      if (w > maxAllowedW || h > maxAllowedH) {
        needsReformat = true;
        const ratio = w / (h || 1);
        if (w / maxAllowedW > h / maxAllowedH) {
          w = maxAllowedW;
          h = maxAllowedW / ratio;
        } else {
          h = maxAllowedH;
          w = maxAllowedH * ratio;
        }
      }

      // Check if position is out of paper bounds
      if (obj.xMm + w > newPaper.widthMm || obj.yMm + h > newPaper.heightMm) {
        needsReformat = true;
      }

      return {
        ...obj,
        widthMm: Number(w.toFixed(1)),
        heightMm: Number(h.toFixed(1)),
      };
    });

    if (needsReformat && adjustedObjects.length > 0) {
      const layoutRes = autoLayout(
        adjustedObjects,
        newPaper.widthMm,
        newPaper.heightMm,
        get().spacingMm,
        margin
      );
      set({ paperSize: size, objects: layoutRes.objects });
      get().showToast(`✓ Đã đổi sang khổ ${size} & tự động xếp vừa trang!`);
    } else {
      set({ paperSize: size });
      get().showToast(`Đã chuyển sang khổ ${size}`);
    }
  },

  fitObjectsToPaper: (targetSize?: PaperSizeType) => {
    const state = get();
    const size = targetSize || state.paperSize;
    const paper = PAPER_SIZES[size];
    const margin = state.marginEnabled ? state.marginMm : 0;
    const maxAllowedW = Math.max(10, paper.widthMm - 2 * margin);
    const maxAllowedH = Math.max(10, paper.heightMm - 2 * margin);

    if (state.objects.length === 0) return;

    state.pushUndo();

    const adjusted = state.objects.map((obj) => {
      let w = obj.widthMm;
      let h = obj.heightMm;
      if (w > maxAllowedW || h > maxAllowedH) {
        const ratio = w / (h || 1);
        if (w / maxAllowedW > h / maxAllowedH) {
          w = maxAllowedW;
          h = maxAllowedW / ratio;
        } else {
          h = maxAllowedH;
          w = maxAllowedH * ratio;
        }
      }
      return {
        ...obj,
        widthMm: Number(w.toFixed(1)),
        heightMm: Number(h.toFixed(1)),
      };
    });

    const layoutRes = autoLayout(
      adjusted,
      paper.widthMm,
      paper.heightMm,
      state.spacingMm,
      margin
    );

    set({ objects: layoutRes.objects });
    state.showToast(`✓ Đã thu gọn và dàn đều các ảnh vừa vặn khổ ${size}`);
  },

  // ---- Objects ----
  objects: [],
  selectedObjectId: null,
  selectedObjectIds: [],
  selectObject: (id) =>
    set({
      selectedObjectId: id,
      selectedObjectIds: id ? [id] : [],
    }),
  selectObjects: (ids) =>
    set({
      selectedObjectIds: ids,
      selectedObjectId: ids.length === 1 ? ids[0] : ids[0] || null,
    }),

  addObject: (obj) => {
    const id = uuidv4();
    const newObj: PrintObject = { ...obj, id };
    get().pushUndo();
    set((s) => ({ objects: [...s.objects, newObj] }));
    return id;
  },

  addObjects: (objs) => {
    if (objs.length === 0) return [];
    const state = get();
    const paper = PAPER_SIZES[state.paperSize];
    const margin = state.marginEnabled ? state.marginMm : 0;
    const incoming: PrintObject[] = objs.map((o) => ({ ...o, id: uuidv4() }));
    const { placed, outside } = placeIntoFreeSpots(state.objects, incoming, paper.widthMm, paper.heightMm, margin, state.spacingMm);
    state.pushUndo();
    const ids = placed.map((o) => o.id);
    set((s) => ({ objects: [...s.objects, ...placed], selectedObjectId: ids[0] || null, selectedObjectIds: ids }));
    if (outside > 0) {
      get().showToast(`⚠️ Giấy đã hết chỗ: ${outside} ảnh đang nằm chồng ở góc trên. Hãy bấm "Tự động xếp", đổi cỡ nhỏ hơn hoặc dùng khổ A4.`);
    } else {
      get().showToast(`✓ Đã thêm ${placed.length} ảnh vào giấy`);
    }
    return ids;
  },

  resizeObjects: (ids, widthMm, heightMm, opts) => {
    const idSet = new Set(ids);
    if (idSet.size === 0 || widthMm <= 0 || heightMm <= 0) return;
    get().pushUndo();
    set((s) => ({
      objects: s.objects.map((o) => {
        if (!idSet.has(o.id)) return o;
        const [w, h] = opts?.keepOrientation ? keepOrientation(o, widthMm, heightMm) : [widthMm, heightMm];
        // Giữ nguyên góc trên-trái của khung bao khi đổi cỡ (không để ảnh "trôi" khi đang xoay)
        const fp = footprint(o);
        const next = { ...o, ...resizeWithCrop(o, w, h) };
        return { ...next, ...positionForFootprint(next, next.rotation || 0, fp.x, fp.y) };
      }),
    }));
  },

  removeObject: (id) => {
    get().pushUndo();
    set((s) => ({
      objects: s.objects.filter((o) => o.id !== id),
      selectedObjectId: s.selectedObjectId === id ? null : s.selectedObjectId,
      selectedObjectIds: s.selectedObjectIds.filter((item) => item !== id),
    }));
  },

  removeSelected: () => {
    const state = get();
    const idsToRemove = new Set(
      state.selectedObjectIds.length > 0
        ? state.selectedObjectIds
        : state.selectedObjectId
        ? [state.selectedObjectId]
        : []
    );
    if (idsToRemove.size === 0) return;
    state.pushUndo();
    set((s) => ({
      objects: s.objects.filter((o) => !idsToRemove.has(o.id)),
      selectedObjectId: null,
      selectedObjectIds: [],
    }));
  },

  updateObject: (id, updates) => {
    set((s) => ({
      objects: s.objects.map((o) => (o.id === id ? { ...o, ...updates } : o)),
    }));
  },

  rotateObject: (id, deltaDeg) => {
    const state = get();
    const obj = state.objects.find((o) => o.id === id);
    if (!obj) return;

    state.pushUndo();
    const newPos = getRotatedPositionAroundCenter(
      obj.xMm,
      obj.yMm,
      obj.widthMm,
      obj.heightMm,
      obj.rotation,
      deltaDeg
    );

    set((s) => ({
      objects: s.objects.map((o) =>
        o.id === id
          ? {
              ...o,
              ...newPos,
            }
          : o
      ),
    }));
  },

  fitSelectedToFullPaper: () => {
    const state = get();
    const id = state.selectedObjectId || (state.selectedObjectIds && state.selectedObjectIds[0]);
    if (!id) return;
    const obj = state.objects.find((o) => o.id === id);
    if (!obj) return;

    state.pushUndo();
    const paper = PAPER_SIZES[state.paperSize];

    // Set photo to full paper dimensions without any offset (borderless)
    set((s) => ({
      objects: s.objects.map((o) =>
        o.id === id
          ? {
              ...o,
              ...resizeWithCrop(o, paper.widthMm, paper.heightMm), // cắt cho vừa, không kéo méo ảnh
              xMm: 0,
              yMm: 0,
              rotation: 0,
            }
          : o
      ),
      marginEnabled: false, // Turn off safe margin guide so user sees clean full bleed
    }));
    get().showToast(
      `Đã căn tràn toàn khổ ${state.paperSize} (${paper.widthMm / 10}×${paper.heightMm / 10}cm). Khi in nhớ chọn "Borderless" (In tràn lề)!`
    );
  },

  clearAll: () => {
    get().pushUndo();
    set({ objects: [], selectedObjectId: null, selectedObjectIds: [] });
    get().showToast('Đã xóa toàn bộ ảnh trên giấy');
  },

  // ---- Duplicate ----
  duplicateObject: (id, count = 1) => {
    const state = get();
    const source = state.objects.find((o) => o.id === id);
    if (!source) return;

    state.pushUndo();
    const newObjects: PrintObject[] = [];
    const newIds: string[] = [];
    for (let i = 0; i < count; i++) {
      const newId = uuidv4();
      newIds.push(newId);
      newObjects.push({ ...source, id: newId });
    }
    const paperD = PAPER_SIZES[state.paperSize];
    const { placed } = placeIntoFreeSpots(state.objects, newObjects, paperD.widthMm, paperD.heightMm, state.marginEnabled ? state.marginMm : 0, state.spacingMm);
    set((s) => ({
      objects: [...s.objects, ...placed],
      selectedObjectId: newIds[0] || null,
      selectedObjectIds: newIds,
    }));
    get().showToast(`Đã nhân bản ${newObjects.length} ảnh`);
  },

  duplicateSelected: (count = 1) => {
    const state = get();
    const targets =
      state.selectedObjectIds.length > 0
        ? state.objects.filter((o) => state.selectedObjectIds.includes(o.id))
        : state.selectedObjectId
        ? state.objects.filter((o) => o.id === state.selectedObjectId)
        : [];
    if (targets.length === 0) return;

    state.pushUndo();
    const newObjects: PrintObject[] = [];
    const newIds: string[] = [];

    for (let i = 0; i < count; i++) {
      for (const source of targets) {
        const id = uuidv4();
        newIds.push(id);
        newObjects.push({ ...source, id });
      }
    }

    // Đặt bản sao vào chỗ trống thay vì chồng lệch 5mm (dễ tràn ra ngoài giấy)
    const paperD = PAPER_SIZES[state.paperSize];
    const { placed, outside } = placeIntoFreeSpots(state.objects, newObjects, paperD.widthMm, paperD.heightMm, state.marginEnabled ? state.marginMm : 0, state.spacingMm);
    if (outside > 0) setTimeout(() => get().showToast(`⚠️ Hết chỗ trên giấy: ${outside} bản sao đang nằm chồng ở góc trên`), 0);

    set((s) => ({
      objects: [...s.objects, ...placed],
      selectedObjectId: newIds[0] || null,
      selectedObjectIds: newIds,
    }));
    get().showToast(`Đã nhân bản thêm ${newObjects.length} ảnh`);
  },

  // ---- Clipboard (Copy / Paste) ----
  clipboard: [],

  copySelected: () => {
    const state = get();
    let toCopy: PrintObject[] = [];
    if (state.selectedObjectIds && state.selectedObjectIds.length > 0) {
      const setIds = new Set(state.selectedObjectIds);
      toCopy = state.objects.filter((o) => setIds.has(o.id));
    } else if (state.selectedObjectId) {
      const found = state.objects.find((o) => o.id === state.selectedObjectId);
      if (found) toCopy = [found];
    }
    if (toCopy.length > 0) {
      set({ clipboard: JSON.parse(JSON.stringify(toCopy)) });
      get().showToast(`Đã sao chép ${toCopy.length} ảnh`);
    }
  },

  paste: () => {
    const state = get();
    if (!state.clipboard || state.clipboard.length === 0) return;

    state.pushUndo();
    const offsetMm = 5;
    const newObjects: PrintObject[] = [];
    const newIds: string[] = [];

    for (const src of state.clipboard) {
      const id = uuidv4();
      newIds.push(id);
      newObjects.push({ ...src, id });
    }
    const paperD = PAPER_SIZES[state.paperSize];
    const placedRes = placeIntoFreeSpots(state.objects, newObjects, paperD.widthMm, paperD.heightMm, state.marginEnabled ? state.marginMm : 0, state.spacingMm);
    newObjects.splice(0, newObjects.length, ...placedRes.placed);

    // Advance clipboard coordinates so consecutive pastes step outward
    const updatedClipboard = state.clipboard.map((c) => ({
      ...c,
      xMm: c.xMm + offsetMm,
      yMm: c.yMm + offsetMm,
    }));

    set((s) => ({
      objects: [...s.objects, ...newObjects],
      clipboard: updatedClipboard,
      selectedObjectId: newIds[0] || null,
      selectedObjectIds: newIds,
    }));
    get().showToast(`Đã dán ${newObjects.length} ảnh vào giấy`);
  },

  // ---- Auto Layout & Spacing ----
  spacingMm: (() => {
    const saved = localStorage.getItem('photoprint_spacing');
    return saved ? Number(saved) : DEFAULT_SPACING_MM;
  })(),
  setSpacingMm: (spacing) => {
    localStorage.setItem('photoprint_spacing', String(spacing));
    set({ spacingMm: spacing });
  },

  // ---- Safe Margin (Lề an toàn) ----
  marginEnabled: localStorage.getItem('photoprint_marginEnabled') !== 'false',
  setMarginEnabled: (enabled) => {
    localStorage.setItem('photoprint_marginEnabled', String(enabled));
    set({ marginEnabled: enabled });
  },
  marginMm: (() => {
    const saved = localStorage.getItem('photoprint_marginMm');
    return saved ? Number(saved) : 5; // 5mm = 0.5cm
  })(),
  setMarginMm: (margin) => {
    localStorage.setItem('photoprint_marginMm', String(margin));
    set({ marginMm: Math.max(0, margin) });
  },

  // ---- Cutting Border (Viền cắt ảnh) ----
  borderEnabled: localStorage.getItem('photoprint_borderEnabled') !== 'false',
  setBorderEnabled: (enabled) => {
    localStorage.setItem('photoprint_borderEnabled', String(enabled));
    set({ borderEnabled: enabled });
  },
  borderWidthMm: (() => {
    const saved = localStorage.getItem('photoprint_borderWidthMm');
    return saved ? Number(saved) : 0.25; // 0.25mm viền đen mảnh chuẩn cắt ảnh thẻ
  })(),
  setBorderWidthMm: (width) => {
    localStorage.setItem('photoprint_borderWidthMm', String(width));
    set({ borderWidthMm: Math.max(0.05, width) });
  },
  borderColor: localStorage.getItem('photoprint_borderColor') || '#000000',
  setBorderColor: (color) => {
    localStorage.setItem('photoprint_borderColor', color);
    set({ borderColor: color });
  },

  // ---- Aspect Ratio Lock (Khóa / mở khóa kéo méo ảnh) ----
  lockRatio: localStorage.getItem('photoprint_lockRatio') !== 'false',
  setLockRatio: (locked) => {
    localStorage.setItem('photoprint_lockRatio', String(locked));
    set({ lockRatio: locked });
  },
  toggleLockRatio: () => {
    const next = !get().lockRatio;
    localStorage.setItem('photoprint_lockRatio', String(next));
    set({ lockRatio: next });
  },

  runAutoLayout: () => {
    const state = get();
    if (state.objects.length === 0) return;

    state.pushUndo();
    const paper = PAPER_SIZES[state.paperSize];
    const margin = state.marginEnabled ? state.marginMm : 0;
    const result = autoLayout(
      state.objects,
      paper.widthMm,
      paper.heightMm,
      state.spacingMm,
      margin
    );
    set({ objects: result.objects });
    if (result.overflow > 0) {
      state.showToast(`⚠️ ${result.overflow} ảnh không vừa khổ ${state.paperSize}. Hãy bớt ảnh, giảm cỡ, giảm lề hoặc dùng A4.`);
    }
  },

  autoFitSpacing: () => {
    const state = get();
    if (state.objects.length < 2) return;
    const paper = PAPER_SIZES[state.paperSize];
    const margin = state.marginEnabled ? state.marginMm : 0;
    const optimal = calculateOptimalSpacing(
      state.objects,
      paper.widthMm,
      margin,
      state.spacingMm
    );
    state.setSpacingMm(optimal);
    state.runAutoLayout();
  },

  fillPaper: () => {
    const state = get();
    if (state.objects.length === 0) {
      state.showToast('Vui lòng thêm ít nhất 1 ảnh để xếp kín giấy');
      return;
    }
    const target =
      state.selectedObjectIds.length > 0
        ? state.objects.find((o) => state.selectedObjectIds.includes(o.id))
        : state.selectedObjectId
        ? state.objects.find((o) => o.id === state.selectedObjectId)
        : state.objects[0];

    if (!target) return;

    const paper = PAPER_SIZES[state.paperSize];
    const margin = state.marginEnabled ? state.marginMm : 0;
    const spacing = state.spacingMm;
    const usableW = paper.widthMm - 2 * margin;
    const usableH = paper.heightMm - 2 * margin;

    // Thử cả hai hướng (giữ nguyên ảnh, chỉ xoay 90°) và chọn hướng xếp được nhiều ảnh hơn
    const grid = (w: number, h: number) => {
      const cols = Math.max(0, Math.floor((usableW + spacing) / (w + spacing)));
      const rows = Math.max(0, Math.floor((usableH + spacing) / (h + spacing)));
      return { cols, rows, n: cols * rows, w, h };
    };
    const base = normAngle(Math.round((target.rotation || 0) / 90) * 90) % 180 === 0 ? 0 : 90;
    const upright = grid(target.widthMm, target.heightMm);
    const turned = grid(target.heightMm, target.widthMm);
    const useTurned = turned.n > upright.n;
    const g = useTurned ? turned : upright;
    const rotation = useTurned ? (base === 0 ? 90 : 0) : base;
    const fp = footprint({ ...target, xMm: 0, yMm: 0, rotation });

    if (g.n === 0) {
      state.showToast(`⚠️ Ảnh ${target.widthMm / 10}×${target.heightMm / 10} cm lớn hơn vùng in của khổ ${state.paperSize}`);
      return;
    }

    const others = state.objects.length - 1;
    if (others > 0 && !window.confirm(`Xếp kín giấy bằng ${g.n} ảnh "${target.fileName}" sẽ thay thế ${others} ảnh khác đang có trên giấy. Tiếp tục?`)) {
      return;
    }

    state.pushUndo();
    const gridW = g.cols * fp.w + (g.cols - 1) * spacing;
    const gridH = g.rows * fp.h + (g.rows - 1) * spacing;
    const startX = margin + (usableW - gridW) / 2;
    const startY = margin + (usableH - gridH) / 2;

    const newObjects: PrintObject[] = [];
    for (let r = 0; r < g.rows; r++) {
      for (let c = 0; c < g.cols; c++) {
        const id = r === 0 && c === 0 ? target.id : uuidv4();
        newObjects.push({
          ...target,
          id,
          rotation,
          ...positionForFootprint(target, rotation, startX + c * (fp.w + spacing), startY + r * (fp.h + spacing)),
        });
      }
    }

    set({
      objects: newObjects,
      selectedObjectId: newObjects[0].id,
      selectedObjectIds: newObjects.map((o) => o.id),
    });
    state.showToast(`✨ Đã xếp kín ${g.n} ảnh (${g.cols}×${g.rows}) trên khổ ${state.paperSize}!`);
  },

  // ---- Senior / Easy Mode ----
  easyMode: localStorage.getItem('photoprint_easyMode') === 'true',
  toggleEasyMode: () => {
    const next = !get().easyMode;
    localStorage.setItem('photoprint_easyMode', String(next));
    set({ easyMode: next });
    if (next) {
      document.body.classList.add('easy-mode');
      get().showToast('👓 Đã bật Chế độ Dễ nhìn (Chữ to, Nút to)');
    } else {
      document.body.classList.remove('easy-mode');
      get().showToast('Đã tắt Chế độ Dễ nhìn');
    }
  },

  // ---- Photoshop-style Align & Distribute ----
  // Dùng khung bao thật (đã tính xoay) để căn; bản cũ dùng xMm+widthMm nên ảnh xoay bị lệch.
  alignObjects: (type) => {
    const state = get();
    if (state.objects.length === 0) return;
    const paper = PAPER_SIZES[state.paperSize];
    const margin = state.marginEnabled ? state.marginMm : 0;

    let targets = state.objects;
    if (state.selectedObjectIds && state.selectedObjectIds.length > 0) {
      const selectedSet = new Set(state.selectedObjectIds);
      targets = state.objects.filter((o) => selectedSet.has(o.id));
    } else if (state.selectedObjectId) {
      const found = state.objects.find((o) => o.id === state.selectedObjectId);
      if (found) targets = [found];
    }
    if (targets.length === 0) return;
    state.pushUndo();

    const fps = new Map(targets.map((o) => [o.id, footprint(o)]));
    const shift = new Map<string, { dx: number; dy: number }>();

    if (targets.length === 1 || type === 'center-paper') {
      // Một ảnh: căn theo lề giấy. 'center-paper': đưa cả nhóm vào giữa giấy.
      const all = [...fps.values()];
      const minX = Math.min(...all.map((f) => f.x));
      const minY = Math.min(...all.map((f) => f.y));
      const maxX = Math.max(...all.map((f) => f.x + f.w));
      const maxY = Math.max(...all.map((f) => f.y + f.h));
      const bw = maxX - minX, bh = maxY - minY;
      let dx = 0, dy = 0;
      if (type === 'left') dx = margin - minX;
      if (type === 'center-h') dx = (paper.widthMm - bw) / 2 - minX;
      if (type === 'right') dx = paper.widthMm - margin - maxX;
      if (type === 'top') dy = margin - minY;
      if (type === 'center-v') dy = (paper.heightMm - bh) / 2 - minY;
      if (type === 'bottom') dy = paper.heightMm - margin - maxY;
      if (type === 'center-paper') {
        dx = (paper.widthMm - bw) / 2 - minX;
        dy = (paper.heightMm - bh) / 2 - minY;
      }
      targets.forEach((o) => shift.set(o.id, { dx, dy }));
    } else {
      const all = [...fps.values()];
      const minX = Math.min(...all.map((f) => f.x));
      const minY = Math.min(...all.map((f) => f.y));
      const maxX = Math.max(...all.map((f) => f.x + f.w));
      const maxY = Math.max(...all.map((f) => f.y + f.h));
      const cX = (minX + maxX) / 2, cY = (minY + maxY) / 2;
      targets.forEach((o) => {
        const f = fps.get(o.id)!;
        let dx = 0, dy = 0;
        if (type === 'left') dx = minX - f.x;
        if (type === 'right') dx = maxX - (f.x + f.w);
        if (type === 'center-h') dx = cX - (f.x + f.w / 2);
        if (type === 'top') dy = minY - f.y;
        if (type === 'bottom') dy = maxY - (f.y + f.h);
        if (type === 'center-v') dy = cY - (f.y + f.h / 2);
        shift.set(o.id, { dx, dy });
      });
    }

    set({
      objects: state.objects.map((o) => {
        const d = shift.get(o.id);
        return d ? { ...o, xMm: round2(o.xMm + d.dx), yMm: round2(o.yMm + d.dy) } : o;
      }),
    });
  },

  distributeObjects: (axis) => {
    const state = get();
    let targets = state.objects;
    if (state.selectedObjectIds && state.selectedObjectIds.length > 0) {
      const selectedSet = new Set(state.selectedObjectIds);
      targets = state.objects.filter((o) => selectedSet.has(o.id));
    }
    if (targets.length < 2) return;
    state.pushUndo();

    const horiz = axis === 'horizontal';
    const items = targets
      .map((o) => ({ o, f: footprint(o) }))
      .sort((a, b) => (horiz ? a.f.x - b.f.x : a.f.y - b.f.y));
    const pos = (f: { x: number; y: number }) => (horiz ? f.x : f.y);
    const len = (f: { w: number; h: number }) => (horiz ? f.w : f.h);

    // 2 ảnh: đặt ảnh sau cách ảnh trước đúng "khoảng cách" đã chọn.
    // >2 ảnh: giữ ảnh đầu/cuối, chia đều khoảng trống ở giữa.
    let gap = state.spacingMm;
    if (items.length > 2) {
      const first = items[0].f, last = items[items.length - 1].f;
      const span = pos(last) + len(last) - pos(first);
      const total = items.reduce((sum, it) => sum + len(it.f), 0);
      gap = Math.max(0, (span - total) / (items.length - 1));
    }

    const shift = new Map<string, number>();
    let cursor = pos(items[0].f) + len(items[0].f) + gap;
    for (let i = 1; i < items.length; i++) {
      const it = items[i];
      shift.set(it.o.id, cursor - pos(it.f));
      cursor += len(it.f) + gap;
    }

    set({
      objects: state.objects.map((o) => {
        const d = shift.get(o.id);
        if (d === undefined) return o;
        return horiz ? { ...o, xMm: round2(o.xMm + d) } : { ...o, yMm: round2(o.yMm + d) };
      }),
    });
  },

  // ---- Snap ----
  snapEnabled: localStorage.getItem('photoprint_snap') !== 'false',
  setSnapEnabled: (enabled) => {
    localStorage.setItem('photoprint_snap', String(enabled));
    set({ snapEnabled: enabled });
  },

  // ---- Unit ----
  unit: (localStorage.getItem('photoprint_unit') as UnitType) || 'mm',
  setUnit: (unit) => {
    localStorage.setItem('photoprint_unit', unit);
    set({ unit });
  },

  // ---- Zoom ----
  zoom: 0.7,
  setZoom: (zoom) => set({ zoom: Math.max(0.2, Math.min(3, zoom)) }),

  // ---- Last used size ----
  lastUsedSize: (() => {
    const saved = localStorage.getItem('photoprint_lastSize');
    if (saved) {
      try { return JSON.parse(saved); } catch { return null; }
    }
    return null;
  })(),
  setLastUsedSize: (size) => {
    localStorage.setItem('photoprint_lastSize', JSON.stringify(size));
    set({ lastUsedSize: size });
  },

  // ---- Undo / Redo ----
  undoStack: [],
  redoStack: [],

  pushUndo: () => {
    const { objects, paperSize } = get();
    set((s) => ({
      // Ảnh trong store là bất biến (luôn tạo object mới khi sửa) nên chỉ cần sao chép mảng.
      // Bản cũ JSON.stringify toàn bộ ảnh base64 mỗi lần => giật/lag, tốn hàng GB RAM.
      undoStack: [...s.undoStack.slice(-50), { objects: [...objects], paperSize }],
      redoStack: [],
    }));
  },

  undo: () => {
    const { undoStack, objects, paperSize } = get();
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    set({
      undoStack: undoStack.slice(0, -1),
      redoStack: [...get().redoStack, { objects: [...objects], paperSize }],
      objects: prev.objects,
      paperSize: prev.paperSize,
      ...keepValidSelection(get(), prev.objects),
    });
  },

  redo: () => {
    const { redoStack, objects, paperSize } = get();
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    set({
      redoStack: redoStack.slice(0, -1),
      undoStack: [...get().undoStack, { objects: [...objects], paperSize }],
      objects: next.objects,
      paperSize: next.paperSize,
      ...keepValidSelection(get(), next.objects),
    });
  },

  canUndo: () => get().undoStack.length > 0,
  canRedo: () => get().redoStack.length > 0,

  // ---- Size Picker Dialog ----
  showSizePicker: false,
  pendingImages: [],
  openSizePicker: (images) => set({ showSizePicker: true, pendingImages: images }),
  closeSizePicker: () => set({ showSizePicker: false, pendingImages: [] }),

  // ---- Crop Editor ----
  showCropEditor: false,
  cropTargetId: null,
  cropTargetRatio: null,
  openCropEditor: (objectId, targetRatio) =>
    set({ showCropEditor: true, cropTargetId: objectId, cropTargetRatio: targetRatio }),
  closeCropEditor: () =>
    set({ showCropEditor: false, cropTargetId: null, cropTargetRatio: null }),

  // ---- Print Preview ----
  showPreview: false,
  setShowPreview: (show) => set({ showPreview: show }),

  // ---- Settings Dialog & Defaults ----
  showSettings: false,
  openSettings: () => set({ showSettings: true }),
  closeSettings: () => set({ showSettings: false }),

  saveAllSettingsAsDefault: (customSettings) => {
    const state = get();
    const paperSize = customSettings?.paperSize ?? state.paperSize;
    const unit = customSettings?.unit ?? state.unit;
    const borderEnabled = customSettings?.borderEnabled ?? state.borderEnabled;
    const borderWidthMm = customSettings?.borderWidthMm ?? state.borderWidthMm;
    const borderColor = customSettings?.borderColor ?? state.borderColor;
    const marginEnabled = customSettings?.marginEnabled ?? state.marginEnabled;
    const marginMm = customSettings?.marginMm ?? state.marginMm;
    const spacingMm = customSettings?.spacingMm ?? state.spacingMm;
    const lockRatio = customSettings?.lockRatio ?? state.lockRatio;

    localStorage.setItem('photoprint_paperSize', paperSize);
    localStorage.setItem('photoprint_unit', unit);
    localStorage.setItem('photoprint_borderEnabled', String(borderEnabled));
    localStorage.setItem('photoprint_borderWidthMm', String(borderWidthMm));
    localStorage.setItem('photoprint_borderColor', borderColor);
    localStorage.setItem('photoprint_marginEnabled', String(marginEnabled));
    localStorage.setItem('photoprint_marginMm', String(marginMm));
    localStorage.setItem('photoprint_spacing', String(spacingMm));
    localStorage.setItem('photoprint_lockRatio', String(lockRatio));

    set({
      paperSize,
      unit,
      borderEnabled,
      borderWidthMm,
      borderColor,
      marginEnabled,
      marginMm,
      spacingMm,
      lockRatio,
    });

    state.showToast('✓ Đã lưu tất cả cài đặt làm mặc định khi mở ứng dụng!');
  },

  resetDefaultSettings: () => {
    localStorage.removeItem('photoprint_paperSize');
    localStorage.removeItem('photoprint_unit');
    localStorage.removeItem('photoprint_borderEnabled');
    localStorage.removeItem('photoprint_borderWidthMm');
    localStorage.removeItem('photoprint_borderColor');
    localStorage.removeItem('photoprint_marginEnabled');
    localStorage.removeItem('photoprint_marginMm');
    localStorage.removeItem('photoprint_spacing');
    localStorage.removeItem('photoprint_lockRatio');

    set({
      paperSize: 'A4',
      unit: 'mm',
      borderEnabled: true,
      borderWidthMm: 0.25,
      borderColor: '#000000',
      marginEnabled: true,
      marginMm: 5,
      spacingMm: 2,
      lockRatio: true,
    });

    get().showToast('✓ Đã khôi phục cài đặt gốc của ứng dụng');
  },

  // ---- Project Save / Open ----
  exportProject: () => {
    const state = get();
    if (state.objects.length === 0) {
      state.showToast('Không có ảnh nào để lưu');
      return;
    }
    const data = {
      app: 'PhotoPrint Local',
      version: '1.0.0',
      timestamp: new Date().toISOString(),
      paperSize: state.paperSize,
      marginEnabled: state.marginEnabled,
      marginMm: state.marginMm,
      borderEnabled: state.borderEnabled,
      borderWidthMm: state.borderWidthMm,
      borderColor: state.borderColor,
      spacingMm: state.spacingMm,
      objects: state.objects,
    };
    const jsonStr = JSON.stringify(data, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `photoprint_${state.paperSize}_${new Date().toISOString().slice(0, 10)}.photoprint`;
    a.click();
    URL.revokeObjectURL(url);
    state.showToast('✓ Đã tải về file dự án (.photoprint)');
  },

  importProject: (jsonData: string) => {
    try {
      const data = JSON.parse(jsonData);
      if (!Array.isArray(data.objects)) {
        throw new Error('Định dạng file không hợp lệ');
      }
      get().pushUndo();
      set({
        paperSize: data.paperSize || 'A4',
        marginEnabled: data.marginEnabled ?? true,
        marginMm: data.marginMm ?? 5,
        borderEnabled: data.borderEnabled ?? true,
        borderWidthMm: data.borderWidthMm ?? 0.25,
        borderColor: data.borderColor ?? '#000000',
        spacingMm: data.spacingMm ?? 2,
        objects: data.objects.filter((o: PrintObject) => o && o.sourceImageDataUrl && o.widthMm > 0 && o.heightMm > 0)
          .map((o: PrintObject) => ({ ...o, id: o.id || uuidv4(), crop: o.crop || { x: 0, y: 0, width: 1, height: 1 }, rotation: o.rotation || 0 })),
        selectedObjectId: null,
        selectedObjectIds: [],
      });
      get().showToast(`✓ Đã mở dự án thành công (${data.objects.length} ảnh)`);
    } catch (e: any) {
      alert('Không thể mở file dự án: ' + (e?.message || 'File lỗi'));
    }
  },

  // ---- Toast Feedback ----
  toastMessage: null,
  showToast: (message: string) => {
    set({ toastMessage: message });
    if (_toastTimer) clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => {
      set({ toastMessage: null });
    }, 2200);
  },
}));
