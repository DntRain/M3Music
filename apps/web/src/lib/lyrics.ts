import type { LyricBundle } from '@m3/shared';

export function currentLyricIndex(
  bundle: Pick<LyricBundle, 'lines' | 'synced'> | null | undefined,
  timeMs: number,
) {
  if (!bundle?.synced) return -1;
  return bundle.lines.findLastIndex(
    (line) => line.timeMs !== undefined && line.timeMs <= timeMs,
  );
}
