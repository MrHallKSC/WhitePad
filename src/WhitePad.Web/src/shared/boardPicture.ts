import { useEffect, useState } from 'react';

/**
 * Board pictures: a picture the teacher puts behind every student's ink with
 * a question (a diagram to label, a graph to finish). The server keeps the
 * room's current one; devices load it by id.
 */

export function pictureUrl(pictureId: string): string {
  return `/api/pictures/${encodeURIComponent(pictureId)}`;
}

/**
 * Where the picture sits, as fractions of the board (like stroke points): as
 * large as fits on the board (of the given shape, width / height), centred,
 * never stretched. Each board has its own shape (shared/boardShape.ts) and the
 * teacher draws it at that shape, so a label a student writes next to part of
 * the picture stays next to it on every screen.
 */
export function pictureRect(imageWidth: number, imageHeight: number, boardAspect: number):
  { x: number; y: number; width: number; height: number } {
  if (imageWidth <= 0 || imageHeight <= 0 || !(boardAspect > 0)) return { x: 0, y: 0, width: 1, height: 1 };
  const imageAspect = imageWidth / imageHeight;
  if (imageAspect >= boardAspect) {
    const height = boardAspect / imageAspect;
    return { x: 0, y: (1 - height) / 2, width: 1, height };
  }
  const width = imageAspect / boardAspect;
  return { x: (1 - width) / 2, y: 0, width, height: 1 };
}

/**
 * Draws the picture on paper already drawn, multiplied in, so a white page
 * takes on the student's paper colour and the pattern shows through.
 */
export function drawPicture(ctx: CanvasRenderingContext2D, image: CanvasImageSource & { width: number; height: number },
  width: number, height: number): void {
  const naturalWidth = 'naturalWidth' in image ? (image as HTMLImageElement).naturalWidth : image.width;
  const naturalHeight = 'naturalHeight' in image ? (image as HTMLImageElement).naturalHeight : image.height;
  const rect = pictureRect(naturalWidth, naturalHeight, width / height);
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, rect.x * width, rect.y * height, rect.width * width, rect.height * height);
  ctx.restore();
}

// One image per picture for the whole page: every tile shares it.
// Bounded LRU so switching pictures over a long lesson doesn't hold decoded bitmaps forever.
const MAX_CACHED_PICTURES = 8;
const loaded = new Map<string, Promise<HTMLImageElement>>();

export function loadPicture(pictureId: string): Promise<HTMLImageElement> {
  let promise = loaded.get(pictureId);
  if (promise) {
    // Refresh recency in Map iteration order.
    loaded.delete(pictureId);
    loaded.set(pictureId, promise);
    return promise;
  }
  promise = new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not load the picture'));
    image.src = pictureUrl(pictureId);
  });
  // A failed load can be tried again later (e.g. after a dropped connection).
  // Only delete if this promise is still the current entry for pictureId.
  promise.catch(() => {
    if (loaded.get(pictureId) === promise) loaded.delete(pictureId);
  });
  loaded.set(pictureId, promise);
  while (loaded.size > MAX_CACHED_PICTURES) {
    const oldest = loaded.keys().next().value;
    if (oldest !== undefined) loaded.delete(oldest);
    else break;
  }
  return promise;
}

/** The loaded picture for this id, or null (none, or still loading). */
export function useBoardPicture(pictureId: string | null | undefined): HTMLImageElement | null {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    setImage(null);
    if (!pictureId) return;
    let current = true;
    loadPicture(pictureId)
      .then(img => { if (current) setImage(img); })
      .catch(err => console.warn('Board picture:', err));
    return () => { current = false; };
  }, [pictureId]);
  return image;
}

/** Longest side of a picture sent to the class: sharp on an iPad, a few hundred KB. */
export const PICTURE_MAX_SIDE = 1600;

/**
 * Makes a chosen or pasted picture ready to send: at most PICTURE_MAX_SIDE
 * pixels across, on white (so transparent parts take the paper colour), as JPEG.
 */
export async function preparePicture(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, PICTURE_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not prepare the picture');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Could not prepare the picture'))), 'image/jpeg', 0.88);
    });
  } finally {
    bitmap.close();
  }
}

/** Sends a prepared picture to the server for this room; answers its id. */
export async function uploadPicture(roomId: string, teacherToken: string, picture: Blob): Promise<string> {
  const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/pictures`, {
    method: 'POST',
    headers: { 'Content-Type': picture.type || 'image/jpeg', 'X-Teacher-Token': teacherToken },
    body: picture,
  });
  if (!response.ok) {
    throw new Error(response.status === 413 ? 'That picture is too big.' : "Couldn't send the picture. Try again.");
  }
  const body = await response.json() as { pictureId: string };
  return body.pictureId;
}
