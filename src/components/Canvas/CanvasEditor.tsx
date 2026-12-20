// ============================================================
// Canvas Editor — Main Fabric.js Canvas
// ============================================================

import { useEffect, useRef, useCallback } from 'react';
import { Canvas, FabricImage, ActiveSelection, Point, util } from 'fabric';
import type { FabricObject } from 'fabric';
import type { PrintObject } from '../../types';
import { cropForAspect } from '../../utils/crop';
import { useProjectStore } from '../../store/useProjectStore';
import { PAPER_SIZES, ACCEPTED_EXTENSIONS } from '../../constants/paper';
import { mmToPx, pxToMm } from '../../utils/units';
import { colorDataToCSSFilter, isDefaultColor } from '../../utils/color';
import { loadImageFiles } from '../../utils/image';
import { Ruler } from './Ruler';
import { FloatingToolbar } from './FloatingToolbar';
import './Canvas.css';

// Mỗi ảnh nguồn chỉ giải mã 1 lần, dùng chung cho mọi bản sao trên giấy.
// Bản cũ tạo 1 ảnh giải mã riêng cho mỗi bản sao (xếp kín 36 ảnh thẻ = 36 lần giải mã) => tốn RAM, chậm.
const elementCache = new Map<string, Promise<HTMLImageElement>>();
function loadElement(src: string): Promise<HTMLImageElement> {
  let p = elementCache.get(src);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => {
        elementCache.delete(src);
        reject(new Error('Không tải được ảnh'));
      };
      img.src = src;
    });
    elementCache.set(src, p);
    // Giới hạn bộ đệm để không giữ mãi ảnh đã xoá
    if (elementCache.size > 200) elementCache.delete(elementCache.keys().next().value as string);
  }
  return p;
}

/** Đọc vị trí/kích thước THẬT của ảnh trên giấy (đúng cả khi đang chọn nhiều ảnh cùng lúc). */
function readGeometry(fo: FabricObject) {
  const m = fo.calcTransformMatrix();
  const d = util.qrDecompose(m);
  const corner = util.transformPoint(new Point(-(fo.width || 0) / 2, -(fo.height || 0) / 2), m);
  return {
    xMm: pxToMm(corner.x),
    yMm: pxToMm(corner.y),
    widthMm: pxToMm((fo.width || 0) * Math.abs(d.scaleX)),
    heightMm: pxToMm((fo.height || 0) * Math.abs(d.scaleY)),
    rotation: ((d.angle % 360) + 360) % 360,
  };
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export function CanvasEditor() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fabricRef = useRef<Canvas | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isSyncingRef = useRef(false);
  /** Ảnh đang tải lên canvas (tránh tạo trùng khi store đổi liên tục lúc ảnh chưa tải xong). */
  const pendingRef = useRef(new Set<string>());

  const paperSize = useProjectStore((s) => s.paperSize);
  const objects = useProjectStore((s) => s.objects);
  const selectedObjectId = useProjectStore((s) => s.selectedObjectId);
  const selectedObjectIds = useProjectStore((s) => s.selectedObjectIds);
  const selectObjects = useProjectStore((s) => s.selectObjects);
  const updateObject = useProjectStore((s) => s.updateObject);
  const pushUndo = useProjectStore((s) => s.pushUndo);
  const zoom = useProjectStore((s) => s.zoom);
  const setZoom = useProjectStore((s) => s.setZoom);
  const openSizePicker = useProjectStore((s) => s.openSizePicker);

  // Border & Aspect ratio lock settings
  const borderEnabled = useProjectStore((s) => s.borderEnabled);
  const borderWidthMm = useProjectStore((s) => s.borderWidthMm);
  const borderColor = useProjectStore((s) => s.borderColor);
  const lockRatio = useProjectStore((s) => s.lockRatio);

  const paper = PAPER_SIZES[paperSize];
  const canvasWidthPx = mmToPx(paper.widthMm);
  const canvasHeightPx = mmToPx(paper.heightMm);

  const singleSelectedObj =
    (selectedObjectIds.length === 1
      ? objects.find((o) => o.id === selectedObjectIds[0])
      : selectedObjectIds.length === 0 && selectedObjectId
      ? objects.find((o) => o.id === selectedObjectId)
      : null) || null;

  // Helper to extract objectId safely
  const getObjId = (target: unknown): string | null => {
    return (target as { data?: { objectId?: string } })?.data?.objectId || null;
  };

  // Initialize Fabric canvas
  useEffect(() => {
    if (!canvasRef.current) return;

    // Zoom bằng viewport của Fabric (không dùng CSS scale): lớp bắt chuột của Fabric
    // chỉ chép style 1 lần lúc tạo, nên CSS scale làm lệch tay nắm góc khi đổi zoom.
    const z0 = useProjectStore.getState().zoom || 1;
    const canvas = new Canvas(canvasRef.current, {
      width: canvasWidthPx * z0,
      height: canvasHeightPx * z0,
      backgroundColor: '#ffffff',
      selection: true,
      preserveObjectStacking: true,
    });

    canvas.setZoom(z0);
    fabricRef.current = canvas;
    pendingRef.current.clear();

    // Selection events
    const syncSelection = () => {
      if (isSyncingRef.current) return;
      const activeObjs = canvas.getActiveObjects();
      const ids: string[] = [];
      activeObjs.forEach((o) => {
        const id = getObjId(o);
        if (id) ids.push(id);
      });
      selectObjects(ids);
    };

    canvas.on('selection:created', syncSelection);
    canvas.on('selection:updated', syncSelection);
    canvas.on('selection:cleared', () => {
      if (isSyncingRef.current) return;
      selectObjects([]);
    });

    // Object modified (move, resize, rotate)
    canvas.on('object:modified', (e) => {
      if (isSyncingRef.current) return;
      if (!e.target) return;

      const state = useProjectStore.getState();
      const byId = new Map(state.objects.map((o) => [o.id, o]));
      const updates: Array<[string, Partial<PrintObject>]> = [];

      canvas.getActiveObjects().forEach((child) => {
        const id = getObjId(child);
        const obj = id ? byId.get(id) : undefined;
        if (!id || !obj) return;
        const g = readGeometry(child);
        const next: Partial<PrintObject> = {
          xMm: r2(g.xMm),
          yMm: r2(g.yMm),
          widthMm: r2(g.widthMm),
          heightMm: r2(g.heightMm),
          rotation: r2(g.rotation),
        };
        // Kéo cạnh làm đổi tỉ lệ khung => cắt lại ảnh cho khớp thay vì kéo méo ảnh
        const oldAspect = obj.widthMm / (obj.heightMm || 1);
        const newAspect = g.widthMm / (g.heightMm || 1);
        if (Math.abs(newAspect - oldAspect) / oldAspect > 0.005) {
          next.crop = cropForAspect(obj, g.widthMm, g.heightMm);
        }
        updates.push([id, next]);
      });

      if (updates.length === 0) return;
      pushUndo();
      updates.forEach(([id, u]) => updateObject(id, u));
    });

    return () => {
      canvas.dispose();
      fabricRef.current = null;
    };
  }, [paperSize]); // Re-init when paper size changes

  // Đổi zoom: co giãn kích thước canvas + viewport, toạ độ ảnh (px theo mm) giữ nguyên
  useEffect(() => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    canvas.setDimensions({ width: canvasWidthPx * zoom, height: canvasHeightPx * zoom });
    canvas.setZoom(zoom);
    canvas.getObjects().forEach((o) => o.setCoords());
    canvas.getActiveObject()?.setCoords();
    canvas.requestRenderAll();
  }, [zoom, canvasWidthPx, canvasHeightPx]);

  // Sync objects, sizes, crops, borders, and controls to Fabric canvas
  useEffect(() => {
    const canvas = fabricRef.current;
    if (!canvas) return;

    isSyncingRef.current = true;

    // CRITICAL FIX FOR MULTI-SELECTION ALIGNMENT JUMPING:
    // In Fabric.js, objects inside an ActiveSelection group have local coordinates relative to the group center.
    // We MUST discard active selection before updating object coordinates, then restore selection afterwards.
    const previouslySelectedIds = canvas
      .getActiveObjects()
      .map((o) => getObjId(o))
      .filter(Boolean) as string[];

    const activeObj = canvas.getActiveObject();
    const isMultiSelection = activeObj instanceof ActiveSelection;

    // Only discard if multiple objects are grouped into an ActiveSelection
    // For single object selection, we keep it active so slider dragging doesn't flicker
    if (isMultiSelection) {
      canvas.discardActiveObject();
    }

    // Get current fabric objects
    const fabricObjects = canvas.getObjects();
    const storeIds = new Set(objects.map((o) => o.id));

    // Remove fabric objects that no longer exist in store
    fabricObjects.forEach((fo) => {
      const id = getObjId(fo);
      if (id && !storeIds.has(id)) {
        canvas.remove(fo);
      }
    });

    // Add or update objects
    const promises = objects.map(async (storeObj) => {
      let obj = storeObj;
      const existing = fabricObjects.find((fo) => getObjId(fo) === storeObj.id);

      const applyImageCropAndSize = (targetImg: FabricImage) => {
        const el = targetImg.getElement();
        const origW =
          (el as HTMLImageElement)?.naturalWidth ||
          targetImg.getOriginalSize().width ||
          targetImg.width ||
          1;
        const origH =
          (el as HTMLImageElement)?.naturalHeight ||
          targetImg.getOriginalSize().height ||
          targetImg.height ||
          1;

        const cropX = Math.round((obj.crop.x || 0) * origW);
        const cropY = Math.round((obj.crop.y || 0) * origH);
        const cropW = Math.max(1, Math.round((obj.crop.width || 1) * origW));
        const cropH = Math.max(1, Math.round((obj.crop.height || 1) * origH));

        const targetWidth = mmToPx(obj.widthMm);
        const targetHeight = mmToPx(obj.heightMm);

        targetImg.set({
          cropX,
          cropY,
          width: cropW,
          height: cropH,
          scaleX: targetWidth / cropW,
          scaleY: targetHeight / cropH,
          left: mmToPx(obj.xMm),
          top: mmToPx(obj.yMm),
          angle: obj.rotation,
          clipPath: undefined,
          // Photoshop-style control handles
          lockUniScaling: lockRatio,
          cornerColor: '#2563eb',
          cornerStrokeColor: '#ffffff',
          cornerSize: 12,
          touchCornerSize: 28,
          cornerStyle: 'rect',
          transparentCorners: false,
          borderColor: '#2563eb',
          borderScaleFactor: 1.5,
          hasControls: true,
          hasBorders: true,
          padding: 1,
        });

        // Control handle visibility:
        // When lockRatio = true: only corner handles are active (keeps aspect ratio).
        // When lockRatio = false: edge handles (ml, mr, mt, mb) appear to stretch / squish freely.
        targetImg.setControlsVisibility({
          tl: true,
          tr: true,
          bl: true,
          br: true,
          ml: !lockRatio,
          mr: !lockRatio,
          mt: !lockRatio,
          mb: !lockRatio,
          mtr: true,
        });

        // Viền cắt: vẽ NẰM TRONG mép ảnh giống hệt bản in (CSS border-box).
        // Bản cũ dùng stroke của Fabric => viền nằm giữa mép, làm khung to hơn và lệch vị trí so với bản in.
        targetImg.set({ stroke: undefined, strokeWidth: 0 });
        (targetImg as any)._borderPx = borderEnabled && borderWidthMm > 0 ? mmToPx(borderWidthMm) : 0;
        (targetImg as any)._borderColor = borderColor;

        // Real-time live color filters on canvas
        const filterStr = !isDefaultColor(obj.color) ? colorDataToCSSFilter(obj.color) : 'none';
        (targetImg as any)._cssFilter = filterStr;
        targetImg.objectCaching = false;
        (targetImg as any).dirty = true;

        if (!(targetImg as any)._hasFilterHook) {
          (targetImg as any)._hasFilterHook = true;
          const origRenderFill = (targetImg as any)._renderFill.bind(targetImg);
          (targetImg as any)._renderFill = function (ctx: CanvasRenderingContext2D) {
            const filter = (this as any)._cssFilter;
            const hasFilter = filter && filter !== 'none';
            if (hasFilter) {
              const prevFilter = ctx.filter;
              ctx.filter = filter;
              origRenderFill(ctx);
              ctx.filter = prevFilter || 'none';
            } else {
              origRenderFill(ctx);
            }
            const bpx = (this as any)._borderPx as number;
            if (bpx > 0) {
              const w = this.width, h = this.height;
              const bx = bpx / Math.abs(this.scaleX || 1); // đổi về đơn vị pixel ảnh
              const by = bpx / Math.abs(this.scaleY || 1);
              ctx.save();
              ctx.filter = 'none';
              ctx.fillStyle = (this as any)._borderColor || '#000';
              ctx.fillRect(-w / 2, -h / 2, w, by);
              ctx.fillRect(-w / 2, h / 2 - by, w, by);
              ctx.fillRect(-w / 2, -h / 2, bx, h);
              ctx.fillRect(w / 2 - bx, -h / 2, bx, h);
              ctx.restore();
            }
          };
        }

        targetImg.setCoords();
      };

      if (existing) {
        if (existing instanceof FabricImage) {
          applyImageCropAndSize(existing);
        } else {
          existing.set({
            left: mmToPx(obj.xMm),
            top: mmToPx(obj.yMm),
            angle: obj.rotation,
          });
          existing.setCoords();
        }
      } else if (!pendingRef.current.has(obj.id)) {
        // Create new fabric image (dùng chung ảnh đã giải mã)
        pendingRef.current.add(obj.id);
        try {
          const el = await loadElement(obj.sourceImageDataUrl);
          // Trong lúc tải, ảnh có thể đã bị xoá/đổi cỡ/đổi canvas => luôn lấy bản mới nhất
          const latest = useProjectStore.getState().objects.find((o) => o.id === obj.id);
          if (!latest || fabricRef.current !== canvas) return;
          if (canvas.getObjects().some((fo) => getObjId(fo) === obj.id)) return;

          const img = new FabricImage(el);
          img.set({ data: { objectId: obj.id } } as Record<string, unknown>);
          obj = latest;
          applyImageCropAndSize(img);
          // Giữ đúng thứ tự lớp theo store
          const order = useProjectStore.getState().objects.findIndex((o) => o.id === obj.id);
          canvas.insertAt(Math.min(order, canvas.getObjects().length), img);
        } catch (err) {
          console.error('Failed to load image to canvas:', err);
        } finally {
          pendingRef.current.delete(obj.id);
        }
      }
    });

    Promise.all(promises).then(() => {
      // Re-apply selection to objects after coordinates and dimensions have been cleanly applied
      const targetIds =
        previouslySelectedIds.length > 0
          ? previouslySelectedIds
          : selectedObjectIds.length > 0
          ? selectedObjectIds
          : selectedObjectId
          ? [selectedObjectId]
          : [];

      if (targetIds.length > 1) {
        const toSelect = canvas.getObjects().filter((fo) => {
          const id = getObjId(fo);
          return id && targetIds.includes(id);
        });
        if (toSelect.length > 1) {
          const newSel = new ActiveSelection(toSelect, { canvas });
          canvas.setActiveObject(newSel);
        }
      } else if (targetIds.length === 1 && !canvas.getActiveObject()) {
        const toSelect = canvas.getObjects().find((fo) => getObjId(fo) === targetIds[0]);
        if (toSelect) {
          canvas.setActiveObject(toSelect);
        }
      }

      canvas.requestRenderAll();
      isSyncingRef.current = false;
    });
  }, [objects, borderEnabled, borderWidthMm, borderColor, lockRatio, paperSize]); // paperSize: canvas được tạo lại khi đổi khổ

  // Sync selection highlight when selected IDs change from store
  useEffect(() => {
    const canvas = fabricRef.current;
    if (!canvas || isSyncingRef.current) return;

    if (selectedObjectIds && selectedObjectIds.length > 1) {
      const targets = canvas.getObjects().filter((fo) => {
        const id = getObjId(fo);
        return id && selectedObjectIds.includes(id);
      });

      if (targets.length > 1) {
        const currentActive = canvas.getActiveObjects();
        const isSame =
          currentActive.length === targets.length &&
          targets.every((t) => currentActive.includes(t));

        if (!isSame) {
          const sel = new ActiveSelection(targets, { canvas });
          canvas.setActiveObject(sel);
          canvas.requestRenderAll();
        }
        return;
      }
    }

    const singleId = selectedObjectId || (selectedObjectIds && selectedObjectIds[0]);
    if (singleId) {
      const target = canvas.getObjects().find((fo) => getObjId(fo) === singleId);
      if (target && canvas.getActiveObject() !== target) {
        canvas.setActiveObject(target);
        canvas.requestRenderAll();
      }
    } else {
      if (canvas.getActiveObject()) {
        canvas.discardActiveObject();
        canvas.requestRenderAll();
      }
    }
  }, [selectedObjectId, selectedObjectIds]);

  // Handle zoom with mouse wheel
  const handleWheel = useCallback(
    (e: React.WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const delta = e.deltaY > 0 ? -0.05 : 0.05;
        setZoom(zoom + delta);
      }
    },
    [zoom, setZoom]
  );

  // Handle drag & drop on canvas
  const handleDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer.files.length > 0) {
        const { loaded, failed } = await loadImageFiles(Array.from(e.dataTransfer.files));
        if (failed.length > 0) useProjectStore.getState().showToast(`⚠️ Bỏ qua ${failed.length} file không mở được (chỉ nhận JPG, PNG, WEBP)`);
        if (loaded.length === 0) return;
        openSizePicker(loaded);
      }
    },
    [openSizePicker]
  );

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  // Handle direct file input on canvas
  const handleFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      const input = e.target;
      const { loaded, failed } = await loadImageFiles(Array.from(input.files!));
      input.value = '';
      if (failed.length > 0) useProjectStore.getState().showToast(`⚠️ Bỏ qua ${failed.length} file không mở được (chỉ nhận JPG, PNG, WEBP)`);
      if (loaded.length === 0) return;
      openSizePicker(loaded);
    }
  };

  // Find currently selected object for ruler highlights
  const selectedObj = objects.find((o) => o.id === selectedObjectId);
  const horizontalHighlight = selectedObj
    ? { startMm: selectedObj.xMm, lengthMm: selectedObj.widthMm }
    : null;
  const verticalHighlight = selectedObj
    ? { startMm: selectedObj.yMm, lengthMm: selectedObj.heightMm }
    : null;

  const marginEnabled = useProjectStore((s) => s.marginEnabled);
  const marginMm = useProjectStore((s) => s.marginMm);

  return (
    <div className="canvas-wrapper" ref={containerRef}>
      {/* Hidden file input for click-to-upload */}
      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPTED_EXTENSIONS}
        multiple
        onChange={handleFileInput}
        style={{ display: 'none' }}
      />

      <div
        className="canvas-scroll-area"
        onWheel={handleWheel}
        onDrop={handleDrop}
        onDragOver={handleDragOver}
      >
        <div className="canvas-paper-board">
          {/* Top-left corner */}
          <div className="ruler-corner" title="Đơn vị: centimet (cm)">
            <span>cm</span>
          </div>

          {/* Horizontal Ruler on top of paper */}
          <Ruler
            orientation="horizontal"
            lengthMm={paper.widthMm}
            zoom={zoom}
            highlightRange={horizontalHighlight}
          />

          {/* Vertical Ruler on left of paper */}
          <Ruler
            orientation="vertical"
            lengthMm={paper.heightMm}
            zoom={zoom}
            highlightRange={verticalHighlight}
          />

          {/* Paper sheet */}
          <div
            className="canvas-paper"
            style={{
              width: canvasWidthPx * zoom,
              height: canvasHeightPx * zoom,
            }}
          >
            <canvas ref={canvasRef} />

            {/* Safe Margin Guide Line */}
            {marginEnabled && marginMm > 0 && (
              <div
                className="canvas-safe-margin-guide"
                style={{
                  position: 'absolute',
                  left: mmToPx(marginMm) * zoom,
                  top: mmToPx(marginMm) * zoom,
                  width: (canvasWidthPx - mmToPx(marginMm * 2)) * zoom,
                  height: (canvasHeightPx - mmToPx(marginMm * 2)) * zoom,
                  border: '1.5px dashed #3b82f6',
                  pointerEvents: 'none',
                  boxSizing: 'border-box',
                  zIndex: 2,
                }}
              >
                <span
                  style={{
                    position: 'absolute',
                    top: 4,
                    left: 6,
                    fontSize: '10px',
                    color: '#2563eb',
                    background: 'rgba(255, 255, 255, 0.85)',
                    padding: '1px 4px',
                    borderRadius: '2px',
                    userSelect: 'none',
                  }}
                >
                  Lề an toàn: {(marginMm / 10).toFixed(1)} cm
                </span>
              </div>
            )}

            {/* Floating Toolbar on Selected Photo */}
            {singleSelectedObj && (
              <FloatingToolbar
                selectedObj={singleSelectedObj}
                zoom={zoom}
                canvasWidthPx={canvasWidthPx}
              />
            )}
          </div>
        </div>
      </div>

      {/* Empty State Overlay: Click directly to pick photos! */}
      {objects.length === 0 && (
        <div
          className={`canvas-empty-overlay ${paperSize === 'A5' ? 'is-a5' : ''}`}
          onClick={() => fileInputRef.current?.click()}
          title="Bấm vào đây để chọn ảnh từ máy tính"
        >
          <div className={`canvas-empty-content ${paperSize === 'A5' ? 'is-a5' : ''}`}>
            <span className="canvas-empty-icon">{paperSize === 'A5' ? '📄' : '📷'}</span>
            <span className="canvas-empty-text">
              {paperSize === 'A5' ? 'Thêm ảnh vào giấy A5' : 'Bấm vào đây để chọn ảnh từ máy tính'}
            </span>
            <span className="canvas-empty-hint">
              {paperSize === 'A5'
                ? `Khổ A5 (${paper.widthMm / 10} × ${paper.heightMm / 10} cm) • Bấm để mở ảnh`
                : `hoặc kéo thả ảnh trực tiếp vào tờ giấy này • Khổ ${paperSize} (${paper.widthMm / 10} × ${paper.heightMm / 10} cm)`}
            </span>
            <button
              type="button"
              className={`btn btn-primary ${paperSize === 'A5' ? 'btn-sm' : 'btn-md'}`}
              style={{ marginTop: paperSize === 'A5' ? '4px' : '8px', pointerEvents: 'none' }}
            >
              📂 Mở ảnh ngay
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
