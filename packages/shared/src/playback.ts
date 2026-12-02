export type PlayMode = 'order' | 'repeat-all' | 'repeat-one' | 'shuffle';

export const PLAY_MODE_ORDER: readonly PlayMode[] = [
  'order',
  'repeat-all',
  'repeat-one',
  'shuffle',
];

export function cyclePlayMode(current: PlayMode): PlayMode {
  const idx = PLAY_MODE_ORDER.indexOf(current);
  if (idx === -1) return 'order';
  return PLAY_MODE_ORDER[(idx + 1) % PLAY_MODE_ORDER.length];
}

function pickRandomOtherIndex(
  queueLength: number,
  currentIndex: number,
  random: () => number,
): number {
  if (queueLength <= 1) return 0;
  const raw = Math.min(
    queueLength - 2,
    Math.max(0, Math.floor(random() * (queueLength - 1))),
  );
  return currentIndex >= 0 && currentIndex < queueLength && raw >= currentIndex
    ? raw + 1
    : raw;
}

export function pickNextQueueIndex(
  queueLength: number,
  currentIndex: number,
  mode: PlayMode,
  opts: { isAutoAdvance?: boolean; random?: () => number } = {},
): number | null {
  if (queueLength <= 0) return null;
  const random = opts.random ?? Math.random;

  if (mode === 'repeat-one') {
    if (opts.isAutoAdvance) {
      return currentIndex >= 0 && currentIndex < queueLength ? currentIndex : 0;
    }
    return currentIndex < 0 ? 0 : (currentIndex + 1) % queueLength;
  }

  if (mode === 'shuffle') {
    return pickRandomOtherIndex(queueLength, currentIndex, random);
  }

  if (mode === 'repeat-all') {
    return currentIndex < 0 ? 0 : (currentIndex + 1) % queueLength;
  }

  // 'order'
  if (currentIndex < 0) return 0;
  if (opts.isAutoAdvance) {
    return currentIndex + 1 < queueLength ? currentIndex + 1 : null;
  }
  return currentIndex + 1 < queueLength ? currentIndex + 1 : 0;
}

export function pickPrevQueueIndex(
  queueLength: number,
  currentIndex: number,
  mode: PlayMode,
  opts: { random?: () => number } = {},
): number | null {
  if (queueLength <= 0) return null;
  if (mode === 'shuffle') {
    return pickRandomOtherIndex(
      queueLength,
      currentIndex,
      opts.random ?? Math.random,
    );
  }
  return currentIndex <= 0 ? queueLength - 1 : currentIndex - 1;
}

export function removeFromQueue<T>(
  queue: T[],
  currentIndex: number,
  removeIndex: number,
): { queue: T[]; nextIndex: number; removedActive: boolean } {
  if (removeIndex < 0 || removeIndex >= queue.length) {
    return { queue, nextIndex: currentIndex, removedActive: false };
  }

  const nextQueue = [...queue];
  nextQueue.splice(removeIndex, 1);

  if (nextQueue.length === 0) {
    return {
      queue: nextQueue,
      nextIndex: -1,
      removedActive: removeIndex === currentIndex,
    };
  }

  if (removeIndex === currentIndex) {
    return {
      queue: nextQueue,
      nextIndex: Math.min(removeIndex, nextQueue.length - 1),
      removedActive: true,
    };
  }

  const nextIndex =
    removeIndex < currentIndex ? currentIndex - 1 : currentIndex;
  return { queue: nextQueue, nextIndex, removedActive: false };
}

export function moveInQueue<T>(
  queue: T[],
  currentIndex: number,
  fromIndex: number,
  toIndex: number,
): { queue: T[]; nextIndex: number } {
  if (
    fromIndex < 0 ||
    fromIndex >= queue.length ||
    toIndex < 0 ||
    toIndex >= queue.length ||
    fromIndex === toIndex
  ) {
    return { queue, nextIndex: currentIndex };
  }

  const nextQueue = [...queue];
  const [moved] = nextQueue.splice(fromIndex, 1);
  nextQueue.splice(toIndex, 0, moved);

  let nextIndex = currentIndex;
  if (currentIndex === fromIndex) {
    nextIndex = toIndex;
  } else if (fromIndex < currentIndex && toIndex >= currentIndex) {
    nextIndex = currentIndex - 1;
  } else if (fromIndex > currentIndex && toIndex <= currentIndex) {
    nextIndex = currentIndex + 1;
  }

  return { queue: nextQueue, nextIndex };
}

export function insertPlayNext<T extends { canonicalId: string }>(
  queue: T[],
  currentIndex: number,
  track: T,
): { queue: T[]; nextIndex: number } {
  if (queue.length === 0 || currentIndex < 0 || currentIndex >= queue.length) {
    const existingIdx = queue.findIndex(
      (t) => t.canonicalId === track.canonicalId,
    );
    if (existingIdx >= 0) {
      return { queue, nextIndex: currentIndex };
    }
    return { queue: [...queue, track], nextIndex: currentIndex };
  }

  const activeTrack = queue[currentIndex];
  if (activeTrack?.canonicalId === track.canonicalId) {
    return { queue, nextIndex: currentIndex };
  }

  const nextQueue = [...queue];
  let nextIdx = currentIndex;
  const existingIdx = nextQueue.findIndex(
    (t) => t.canonicalId === track.canonicalId,
  );
  if (existingIdx >= 0) {
    nextQueue.splice(existingIdx, 1);
    if (existingIdx < nextIdx) {
      nextIdx -= 1;
    }
  }
  nextQueue.splice(nextIdx + 1, 0, track);
  return { queue: nextQueue, nextIndex: nextIdx };
}
