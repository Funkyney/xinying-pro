export interface ImageViewSize { width: number; height: number }
export interface ImageViewTransform { scale: number; x: number; y: number }

export function imageFitScale(image: ImageViewSize, viewport: ImageViewSize): number {
  if (!(image.width > 0 && image.height > 0 && viewport.width > 0 && viewport.height > 0)) return 1;
  return Math.min(1, viewport.width / image.width, viewport.height / image.height);
}

export function boundImageView(view: ImageViewTransform, image: ImageViewSize, viewport: ImageViewSize): ImageViewTransform {
  const fit = imageFitScale(image, viewport);
  const scale = Math.max(fit / 4, Math.min(8, Number.isFinite(view.scale) ? view.scale : fit));
  const extent = (dimension: number, available: number) => Math.max(0, (dimension * scale - available) / 2);
  const x = extent(image.width, viewport.width), y = extent(image.height, viewport.height);
  return { scale, x: x ? Math.max(-x, Math.min(x, Number.isFinite(view.x) ? view.x : 0)) : 0, y: y ? Math.max(-y, Math.min(y, Number.isFinite(view.y) ? view.y : 0)) : 0 };
}

/** Anchor is relative to the viewport centre, not the image's top-left. */
export function zoomImageView(view: ImageViewTransform, scale: number, anchor: { x: number; y: number }, image: ImageViewSize, viewport: ImageViewSize): ImageViewTransform {
  const bounded = boundImageView({ ...view, scale }, image, viewport), ratio = bounded.scale / view.scale;
  return boundImageView({ scale: bounded.scale, x: anchor.x - (anchor.x - view.x) * ratio, y: anchor.y - (anchor.y - view.y) * ratio }, image, viewport);
}
