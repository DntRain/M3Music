import type { LyricLine } from './types.js';

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeHtmlEntities(input: string): string {
  if (!input) return '';
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&([a-zA-Z]+);/g, (full, name: string) => {
      return NAMED_ENTITIES[name] ?? full;
    });
}

export interface ParsedLrc {
  synced: boolean;
  offsetMs: number;
  meta: Record<string, string>;
  lines: Array<{ timeMs?: number; text: string }>;
}

const TIMESTAMP_TAG_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const META_TAG_RE = /^\[(ti|ar|al|by|offset):(.*)\]$/i;

export function parseLrc(rawInput: string): ParsedLrc {
  const raw = decodeHtmlEntities(rawInput).replace(/\r\n?/g, '\n');
  const rawLines = raw.split('\n');
  let offsetMs = 0;
  const meta: Record<string, string> = {};
  const syncedLines: Array<{ timeMs: number; text: string }> = [];
  const plainLines: Array<{ text: string }> = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const metaMatch = trimmed.match(META_TAG_RE);
    if (metaMatch) {
      const key = metaMatch[1].toLowerCase();
      const val = metaMatch[2].trim();
      if (key === 'offset') {
        const parsed = Number.parseInt(val, 10);
        if (Number.isFinite(parsed)) offsetMs = parsed;
      } else if (val) {
        meta[key] = val;
      }
      continue;
    }

    const timestamps: number[] = [];
    TIMESTAMP_TAG_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TIMESTAMP_TAG_RE.exec(trimmed)) !== null) {
      const minutes = Number.parseInt(match[1], 10);
      const seconds = Number.parseInt(match[2], 10);
      const fracRaw = match[3] ?? '0';
      const millis =
        fracRaw.length === 1
          ? Number.parseInt(fracRaw, 10) * 100
          : fracRaw.length === 2
            ? Number.parseInt(fracRaw, 10) * 10
            : Number.parseInt(fracRaw.slice(0, 3), 10);
      timestamps.push(minutes * 60_000 + seconds * 1000 + millis);
    }

    const text = trimmed.replace(TIMESTAMP_TAG_RE, '').trim();
    if (timestamps.length > 0) {
      if (!text) continue;
      for (const ts of timestamps) {
        syncedLines.push({ timeMs: Math.max(0, ts + offsetMs), text });
      }
    } else if (!/^\[[a-zA-Z]+:.*\]$/.test(trimmed)) {
      plainLines.push({ text });
    }
  }

  if (syncedLines.length > 0) {
    syncedLines.sort((a, b) => a.timeMs - b.timeMs);
    return {
      synced: true,
      offsetMs,
      meta,
      lines: syncedLines,
    };
  }

  return {
    synced: false,
    offsetMs,
    meta,
    lines: plainLines,
  };
}

function findNearestTimestampedText(
  targetMs: number,
  candidates: Array<{ timeMs?: number; text: string }>,
  toleranceMs = 650,
): string | undefined {
  let bestDist = toleranceMs + 1;
  let bestText: string | undefined;
  for (const item of candidates) {
    if (item.timeMs === undefined) continue;
    const dist = Math.abs(item.timeMs - targetMs);
    if (dist <= toleranceMs && dist < bestDist) {
      bestDist = dist;
      bestText = item.text;
    }
  }
  return bestText;
}

export function mergeLyricLayers(
  originalRaw?: string,
  translationRaw?: string,
  romajiRaw?: string,
): {
  synced: boolean;
  offsetMs: number;
  lines: LyricLine[];
  hasTranslation: boolean;
  hasRomaji: boolean;
} {
  const orig = originalRaw ? parseLrc(originalRaw) : null;
  const trans = translationRaw ? parseLrc(translationRaw) : null;
  const roma = romajiRaw ? parseLrc(romajiRaw) : null;

  if (!orig || orig.lines.length === 0) {
    return {
      synced: false,
      offsetMs: 0,
      lines: [],
      hasTranslation: false,
      hasRomaji: false,
    };
  }

  let hasTranslation = false;
  let hasRomaji = false;

  const lines: LyricLine[] = orig.lines.map((line, index) => {
    let translation: string | undefined;
    let romaji: string | undefined;

    if (orig.synced && line.timeMs !== undefined) {
      if (trans?.synced) {
        translation = findNearestTimestampedText(line.timeMs, trans.lines);
      }
      if (roma?.synced) {
        romaji = findNearestTimestampedText(line.timeMs, roma.lines);
      }
    } else {
      if (trans && !trans.synced && trans.lines.length === orig.lines.length) {
        translation = trans.lines[index]?.text;
      }
      if (roma && !roma.synced && roma.lines.length === orig.lines.length) {
        romaji = roma.lines[index]?.text;
      }
    }

    if (translation) hasTranslation = true;
    if (romaji) hasRomaji = true;

    return {
      timeMs: line.timeMs,
      text: line.text,
      translation,
      romaji,
    };
  });

  return {
    synced: orig.synced,
    offsetMs: orig.offsetMs,
    lines,
    hasTranslation,
    hasRomaji,
  };
}

function formatLrcTime(timeMs: number): string {
  const clamped = Math.max(0, Math.round(timeMs));
  const minutes = Math.floor(clamped / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1000);
  const centis = Math.floor((clamped % 1000) / 10);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

export function exportLrc(lines: LyricLine[], includeTranslation = true): string {
  return lines
    .map((line) => {
      const prefix = line.timeMs !== undefined ? `[${formatLrcTime(line.timeMs)}]` : '';
      const base = `${prefix}${line.text}`;
      if (includeTranslation && line.translation) {
        return `${base}\n${prefix}${line.translation}`;
      }
      return base;
    })
    .join('\n');
}
