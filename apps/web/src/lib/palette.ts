import { useEffect, useState } from 'react';
import { proxyImageUrl } from './api';

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface CoverPalette {
  primary: RgbColor;
  secondary: RgbColor;
  mesh: [RgbColor, RgbColor, RgbColor, RgbColor];
  baseDark: RgbColor;
}

const paletteCache = new Map<string, CoverPalette>();
const MAX_CACHE_SIZE = 100;

function rgbToHue(r: number, g: number, b: number): number {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  if (d === 0) return 0;
  let h = 0;
  if (max === rn) {
    h = ((gn - bn) / d) % 6;
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  const deg = h * 60;
  return deg < 0 ? deg + 360 : deg;
}

function rgbToHsl(
  r: number,
  g: number,
  b: number,
): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  return { h: rgbToHue(r, g, b), s, l };
}

function hueDistance(h1: number, h2: number): number {
  const diff = Math.abs(h1 - h2);
  return Math.min(diff, 360 - diff);
}

function hslToRgb(h: number, s: number, l: number): RgbColor {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (h < 60) {
    rn = c;
    gn = x;
  } else if (h < 120) {
    rn = x;
    gn = c;
  } else if (h < 180) {
    gn = c;
    bn = x;
  } else if (h < 240) {
    gn = x;
    bn = c;
  } else if (h < 300) {
    rn = x;
    bn = c;
  } else {
    rn = c;
    bn = x;
  }
  return {
    r: Math.round((rn + m) * 255),
    g: Math.round((gn + m) * 255),
    b: Math.round((bn + m) * 255),
  };
}

function normalizeAmbientRgb(color: RgbColor): RgbColor {
  const max = Math.max(color.r, color.g, color.b);
  if (max === 0) return { r: 79, g: 92, b: 148 };
  // Boost very dim colors gently so atmospheric radial gradients stay legible
  if (max < 84) {
    const boost = 84 / max;
    return {
      r: Math.min(255, Math.round(color.r * boost)),
      g: Math.min(255, Math.round(color.g * boost)),
      b: Math.min(255, Math.round(color.b * boost)),
    };
  }
  return color;
}

function clampAmbientVivid(color: RgbColor): RgbColor {
  const { h, s, l } = rgbToHsl(color.r, color.g, color.b);
  const clampedL = Math.min(0.56, Math.max(0.3, l));
  if (s < 0.08) {
    return hslToRgb(220, 0.14, clampedL);
  }
  const clampedS = Math.min(0.88, Math.max(0.42, s));
  return hslToRgb(h, clampedS, clampedL);
}

function computeBaseDark(color: RgbColor): RgbColor {
  const { h, s } = rgbToHsl(color.r, color.g, color.b);
  return hslToRgb(s < 0.08 ? 220 : h, Math.min(s, 0.52), 0.085);
}

export async function extractCoverPalette(
  coverUrl?: string,
): Promise<CoverPalette | null> {
  const resolved = proxyImageUrl(coverUrl);
  if (!resolved) return null;

  const cached = paletteCache.get(resolved);
  if (cached) return cached;

  return new Promise<CoverPalette | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => {
      try {
        const size = 32;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        let bestPrimary: RgbColor | null = null;
        let bestPrimaryScore = -1;
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let sumW = 0;

        const qStats = Array.from({ length: 4 }, () => ({
          sumR: 0,
          sumG: 0,
          sumB: 0,
          sumW: 0,
          peakScore: -1,
          peakColor: null as RgbColor | null,
        }));

        const candidates: Array<{
          r: number;
          g: number;
          b: number;
          score: number;
          hue: number;
        }> = [];

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 200) continue;

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          if (max < 28 || min > 235) continue;

          const sat = max === 0 ? 0 : (max - min) / max;
          const brightness = max / 255;
          const score = sat * 1.4 + brightness * 0.6;
          const weight = 0.25 + score;

          sumR += r * weight;
          sumG += g * weight;
          sumB += b * weight;
          sumW += weight;

          const pixelIdx = i / 4;
          const px = pixelIdx % size;
          const py = Math.floor(pixelIdx / size);
          const qIdx = (py >= 16 ? 2 : 0) + (px >= 16 ? 1 : 0);
          const qs = qStats[qIdx];
          qs.sumR += r * weight;
          qs.sumG += g * weight;
          qs.sumB += b * weight;
          qs.sumW += weight;
          if (score > qs.peakScore) {
            qs.peakScore = score;
            qs.peakColor = { r, g, b };
          }

          const hue = rgbToHue(r, g, b);
          candidates.push({ r, g, b, score, hue });

          if (score > bestPrimaryScore) {
            bestPrimaryScore = score;
            bestPrimary = { r, g, b };
          }
        }

        if (!bestPrimary) {
          resolve(null);
          return;
        }

        // Blend vivid peak with weighted average for smooth, rich ambient tint
        const avg =
          sumW > 0
            ? {
                r: Math.round(sumR / sumW),
                g: Math.round(sumG / sumW),
                b: Math.round(sumB / sumW),
              }
            : bestPrimary;

        const primaryRaw: RgbColor = {
          r: Math.round(bestPrimary.r * 0.72 + avg.r * 0.28),
          g: Math.round(bestPrimary.g * 0.72 + avg.g * 0.28),
          b: Math.round(bestPrimary.b * 0.72 + avg.b * 0.28),
        };
        const primary = normalizeAmbientRgb(primaryRaw);
        const primaryHue = rgbToHue(primary.r, primary.g, primary.b);

        let bestSecondary: RgbColor | null = null;
        let bestSecondaryScore = -1;
        for (const c of candidates) {
          if (hueDistance(c.hue, primaryHue) < 35) continue;
          if (c.score > bestSecondaryScore) {
            bestSecondaryScore = c.score;
            bestSecondary = { r: c.r, g: c.g, b: c.b };
          }
        }

        const secondary = bestSecondary
          ? normalizeAmbientRgb(bestSecondary)
          : hslToRgb((primaryHue + 42) % 360, 0.58, 0.52);

        const quadrantFallbackOffsets = [0, 42, -36, 155];
        const meshColors = qStats.map((qs, idx) => {
          if (qs.peakColor && qs.sumW > 0) {
            const qAvg = {
              r: Math.round(qs.sumR / qs.sumW),
              g: Math.round(qs.sumG / qs.sumW),
              b: Math.round(qs.sumB / qs.sumW),
            };
            const blended: RgbColor = {
              r: Math.round(qs.peakColor.r * 0.65 + qAvg.r * 0.35),
              g: Math.round(qs.peakColor.g * 0.65 + qAvg.g * 0.35),
              b: Math.round(qs.peakColor.b * 0.65 + qAvg.b * 0.35),
            };
            return clampAmbientVivid(blended);
          }
          const fallbackHue =
            (primaryHue + quadrantFallbackOffsets[idx] + 360) % 360;
          return clampAmbientVivid(hslToRgb(fallbackHue, 0.62, 0.42));
        }) as [RgbColor, RgbColor, RgbColor, RgbColor];

        const result: CoverPalette = {
          primary,
          secondary,
          mesh: meshColors,
          baseDark: computeBaseDark(primary),
        };
        if (paletteCache.size >= MAX_CACHE_SIZE) {
          const oldestKey = paletteCache.keys().next().value;
          if (oldestKey !== undefined) paletteCache.delete(oldestKey);
        }
        paletteCache.set(resolved, result);
        resolve(result);
      } catch {
        resolve(null);
      }
    };

    img.onerror = () => resolve(null);
    img.src = resolved;
  });
}

export function useCoverPalette(coverUrl?: string): CoverPalette | null {
  const [palette, setPalette] = useState<CoverPalette | null>(null);

  useEffect(() => {
    if (!coverUrl) {
      setPalette(null);
      return;
    }

    const resolved = proxyImageUrl(coverUrl);
    if (resolved) {
      const hit = paletteCache.get(resolved);
      if (hit) {
        setPalette(hit);
        return;
      }
    }

    let cancelled = false;
    void extractCoverPalette(coverUrl).then((next) => {
      if (!cancelled) {
        setPalette(next);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [coverUrl]);

  return palette;
}
