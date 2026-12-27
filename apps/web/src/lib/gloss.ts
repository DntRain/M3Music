import type { PointerEvent } from 'react';

// The inner face ignores pointer events, so offsets stay relative to the fixed control.
export function trackGloss({ currentTarget, nativeEvent }: PointerEvent<HTMLElement>) {
  const { style, offsetWidth, offsetHeight } = currentTarget;
  style.setProperty('--tilt-x', String((2 * nativeEvent.offsetX) / offsetWidth - 1));
  style.setProperty('--tilt-y', String((2 * nativeEvent.offsetY) / offsetHeight - 1));
}
