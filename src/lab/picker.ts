// Geometry and colour conversion for the Color tool picker. Pure functions, no VS Code imports. The
// webview embeds them with toString(), so they must not call imports: compiled code cannot resolve those in
// the page. Functions that need the colour maths live in color.ts.

import { rgbToHsl, rgbToHsv, hsvToRgb, hsvaToHex, hexToHsva } from "./color";

// Hue and saturation at a point of a wheel of the given size. Hue runs clockwise from the right.
// Points outside the circle are pulled to its edge, so a drag can leave the wheel.
export function wheelAt(x: number, y: number, size: number): { h: number; s: number } {
  const r = size / 2;
  const dx = x - r;
  const dy = y - r;
  return { h: ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360, s: Math.min(1, Math.hypot(dx, dy) / r) };
}

export function wheelPoint(h: number, s: number, size: number): { x: number; y: number } {
  const r = size / 2;
  const t = (h * Math.PI) / 180;
  return { x: r + Math.cos(t) * s * r, y: r + Math.sin(t) * s * r };
}

// Saturation and brightness at a point of the gradient square: white top left, black along the bottom.
export function squareAt(x: number, y: number, width: number, height: number): { s: number; v: number } {
  const unit = (n: number): number => Math.min(1, Math.max(0, n));
  return { s: unit(x / width), v: 1 - unit(y / height) };
}

// The pixel of an image under a point of the element that shows it.
export function pixelAt(
  x: number,
  y: number,
  shownWidth: number,
  shownHeight: number,
  width: number,
  height: number
): { x: number; y: number } {
  const clampTo = (n: number, max: number): number => Math.min(max - 1, Math.max(0, Math.floor(n)));
  return { x: clampTo((x / shownWidth) * width, width), y: clampTo((y / shownHeight) * height, height) };
}

export const PICKER_FUNCTIONS = [
  rgbToHsl,
  rgbToHsv,
  hsvToRgb,
  hsvaToHex,
  hexToHsva,
  wheelAt,
  wheelPoint,
  squareAt,
  pixelAt
];
