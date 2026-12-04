// ============================================================
// PhotoPrint Local — Image Utilities
// ============================================================

/** Cạnh dài tối đa khi nhập ảnh: đủ in A4 ở ~300 dpi, tránh giữ ảnh 24-50MP làm app ì/tràn RAM. */
const MAX_IMPORT_PX = 3600;

/**
 * Load an image file as a data URL (base64).
 * Ảnh quá lớn được thu nhỏ một lần khi nhập (giữ đúng hướng EXIF vì trình duyệt tự xoay khi vẽ).
 * Returns the data URL and the image's natural pixel dimensions.
 */
export function loadImageFile(
  file: File
): Promise<{ dataUrl: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const long = Math.max(w, h);
        if (long <= MAX_IMPORT_PX) {
          resolve({ dataUrl, width: w, height: h });
          return;
        }
        const k = MAX_IMPORT_PX / long;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(w * k);
        canvas.height = Math.round(h * k);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl, width: w, height: h });
          return;
        }
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const keepAlpha = file.type === 'image/png' || file.type === 'image/webp';
        resolve({
          dataUrl: canvas.toDataURL(keepAlpha ? 'image/png' : 'image/jpeg', 0.92),
          width: canvas.width,
          height: canvas.height,
        });
      };
      img.onerror = () => reject(new Error(`Failed to load image: ${file.name}`));
      img.src = dataUrl;
    };
    reader.onerror = () => reject(new Error(`Failed to read file: ${file.name}`));
    reader.readAsDataURL(file);
  });
}

/**
 * Đọc nhiều file ảnh; file lỗi/không hỗ trợ được bỏ qua và trả về tên để báo cho người dùng.
 */
export async function loadImageFiles(files: File[]): Promise<{
  loaded: Array<{ dataUrl: string; width: number; height: number; fileName: string }>;
  failed: string[];
}> {
  const failed: string[] = files.filter((f) => !isAcceptedImage(f)).map((f) => f.name);
  const accepted = files.filter(isAcceptedImage);
  const results = await Promise.allSettled(accepted.map((f) => loadImageFile(f)));
  const loaded: Array<{ dataUrl: string; width: number; height: number; fileName: string }> = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') loaded.push({ ...r.value, fileName: accepted[i].name });
    else failed.push(accepted[i].name);
  });
  return { loaded, failed };
}

/**
 * Check if a file is an accepted image type.
 */
export function isAcceptedImage(file: File): boolean {
  return (
    file.type === 'image/jpeg' ||
    file.type === 'image/png' ||
    file.type === 'image/webp'
  );
}

/**
 * Calculate the aspect ratio of an image.
 */
export function getAspectRatio(width: number, height: number): number {
  return width / height;
}

/**
 * Check if two aspect ratios are effectively the same (within tolerance).
 */
export function isSameAspectRatio(
  ratio1: number,
  ratio2: number,
  tolerance = 0.05
): boolean {
  return Math.abs(ratio1 - ratio2) < tolerance;
}
