import type { OpaqueHandleTable } from './handles.js';
import type { HostRectLike, RebasedRect } from './protocol.js';

export function clampFinite(x: number, lo: number, hi: number): number {
  if (!Number.isFinite(x)) return lo;
  const clamped = x < lo ? lo : x > hi ? hi : x;
  return clamped === 0 ? 0 : clamped;
}

/**
 * Rebases a host DOM bounding rect strictly relative to the captive `.genie-viewport` origin `(0, 0)`.
 * Parent page scroll offsets, outer margins, and screen coordinates are stripped cleanly.
 */
export function rebaseRect(elemRect: HostRectLike, viewportRect: HostRectLike): RebasedRect {
  const x = clampFinite(elemRect.left - viewportRect.left, -1000000, 1000000);
  const y = clampFinite(elemRect.top - viewportRect.top, -1000000, 1000000);
  const w = clampFinite(elemRect.width, 0, 1000000);
  const h = clampFinite(elemRect.height, 0, 1000000);
  return { x, y, w, h };
}

/** Rebases mouse/pointer event `clientX`/`clientY` into captive viewport space `[0..width] x [0..height]`. */
export function rebaseClientCoords(
  clientX: number,
  clientY: number,
  viewportRect: HostRectLike,
): { readonly clientX: number; readonly clientY: number } {
  const maxW = clampFinite(viewportRect.width, 0, 100000);
  const maxH = clampFinite(viewportRect.height, 0, 100000);
  return {
    clientX: clampFinite(clientX - viewportRect.left, 0, maxW),
    clientY: clampFinite(clientY - viewportRect.top, 0, maxH),
  };
}

/**
 * Fail-closed `elementFromPoint` / hit-test sanitizer: returns opaque captive handle ID ONLY when the
 * target node belongs to the captive Shadow DOM; returns `null` for parent/host elements.
 */
export function sanitizeElementFromPoint(node: unknown, handles: OpaqueHandleTable): number | null {
  return handles.resolveHandle(node);
}

/**
 * Fail-closed `event.composedPath()` sanitizer: filters out parent DOM nodes, the host container
 * element, `document`, and `window`, returning ONLY opaque handles inside the captive Shadow DOM.
 */
export function sanitizeComposedPath(rawPath: readonly unknown[], handles: OpaqueHandleTable): number[] {
  const out: number[] = [];
  for (const entry of rawPath) {
    const h = handles.resolveHandle(entry);
    if (h !== null) {
      out.push(h);
    }
  }
  return out;
}
