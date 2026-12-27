import { useEffect, useRef, useState } from 'react';
import { CAT_HEIGHT, CAT_WIDTH, createInteractiveCat, drawCat } from '../lib/catMotion';
import { tr } from '../lib/i18n';

export default function TrackCat({ playing }: { playing: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [cat] = useState(() => createInteractiveCat(playing));

  useEffect(() => {
    const canvas = canvasRef.current;
    const button = canvas?.parentElement;
    const rail = button?.parentElement;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !button || !rail || !ctx) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let last = 0;
    let scale = 0;
    let travel = 0;
    let holdTimer = 0;
    let smileTimer = 0;
    let stroked = false;

    const paint = (dt: number) => {
      const { pose, offset } = cat.advance(dt, travel, playing, reduced.matches);
      if (reduced.matches && smileTimer) {
        pose.eyes.happy = 1;
        pose.fx.hearts = 1;
        pose.fx.phase = 0.35;
      }
      button.style.transform = `translateX(${offset * scale}px)`;
      drawCat(ctx, pose);
    };

    const react = (name: Parameters<typeof cat.react>[0]) => {
      if (!reduced.matches) return cat.react(name);
      // Give a still acknowledgement without a spin or striking motion.
      clearTimeout(smileTimer);
      smileTimer = window.setTimeout(() => {
        smileTimer = 0;
        paint(0);
      }, 850);
      paint(0);
    };
    const leave = () => {
      clearTimeout(holdTimer);
      cat.leave();
    };
    const follow = (event: PointerEvent) => {
      if (!event.isPrimary || reduced.matches) return;
      const box = button.getBoundingClientRect();
      const axis = (v: number) => Math.max(-1, Math.min(1, 2 * v - 1));
      const x = axis((event.clientX - box.left) / box.width);
      const y = axis((event.clientY - box.top) / box.height);
      if (cat.look(x, y, event.timeStamp)) {
        clearTimeout(holdTimer);
        stroked = true;
      }
    };
    const press = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0) return;
      stroked = false;
      follow(event);
      holdTimer = window.setTimeout(() => {
        stroked = true;
        react('purr360');
      }, 520);
    };
    const release = (event: PointerEvent) => {
      clearTimeout(holdTimer);
      if (event.pointerType !== 'mouse') cat.leave();
    };
    const click = (event: MouseEvent) => {
      if (event.detail && stroked) return;
      if (event.detail !== 1) return react('pawBoth');
      const box = button.getBoundingClientRect();
      react(event.clientX < box.left + box.width / 2 ? 'pawLeft' : 'pawRight');
    };
    const tick = (now: number) => {
      const elapsed = now - last;
      if (elapsed >= 1000 / 60 - 1) {
        paint(Math.min(elapsed / 1000, 0.05));
        last = now;
      }
      frame = requestAnimationFrame(tick);
    };
    const refresh = () => {
      cancelAnimationFrame(frame);
      const height = rail.clientHeight;
      if (!height || !rail.clientWidth || document.hidden) return;
      // The rail reserves 100 rig units. Leave space around the ears and shadow.
      scale = height / 100;
      travel = Math.max(0, rail.clientWidth / scale - CAT_WIDTH);
      const resolution = scale * Math.max(2, window.devicePixelRatio);
      canvas.width = Math.round(CAT_WIDTH * resolution);
      canvas.height = Math.round(CAT_HEIGHT * resolution);
      ctx.setTransform(canvas.width / CAT_WIDTH, 0, 0, canvas.height / CAT_HEIGHT, 0, 0);
      paint(0);
      last = performance.now();
      if (!reduced.matches) frame = requestAnimationFrame(tick);
    };

    const observer = new ResizeObserver(refresh);
    observer.observe(rail);
    const events = new AbortController();
    const opts = { signal: events.signal };
    button.addEventListener('pointermove', follow, opts);
    button.addEventListener('pointerdown', press, opts);
    button.addEventListener('pointerup', release, opts);
    button.addEventListener('pointerleave', leave, opts);
    button.addEventListener('pointercancel', leave, opts);
    button.addEventListener('click', click, opts);
    window.addEventListener('blur', leave, opts);
    reduced.addEventListener('change', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      cancelAnimationFrame(frame);
      events.abort();
      leave();
      clearTimeout(smileTimer);
      observer.disconnect();
      reduced.removeEventListener('change', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [cat, playing]);

  const hint = tr('轻点小猫击掌，来回摸摸或长按让它转圈');
  return (
    <div className="m3-cat-rail">
      <button
        type="button"
        aria-label={hint}
        title={hint}
        onKeyDown={(event) => {
          if (event.code === 'Space') event.stopPropagation();
        }}
        onContextMenu={(event) => event.preventDefault()}
      >
        <canvas ref={canvasRef} aria-hidden="true" />
      </button>
    </div>
  );
}
