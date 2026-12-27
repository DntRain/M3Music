import { tr } from '../lib/i18n';
import { useEffect, useRef, useState } from 'react';

function RollingText({
  value,
  className = '',
}: {
  value: string;
  className?: string;
}) {
  return (
    <span className={`relative block overflow-hidden ${className}`}>
      <span
        key={value}
        className="m3-clock-line-enter block will-change-transform"
      >
        {value}
      </span>
    </span>
  );
}

function RollingTimeChars({ value }: { value: string }) {
  return (
    <span className="inline-flex items-baseline whitespace-nowrap">
      {value.split('').map((ch, idx) =>
        ch === ' ' ? (
          <span key={`sp-${idx}`} className="inline-block w-[0.25em]" />
        ) : ch === ':' ? (
          <span
            key={`col-${idx}`}
            aria-hidden="true"
            className="m3-clock-colon inline-block mx-[0.015em]"
          >
            :
          </span>
        ) : (
          <span
            key={`slot-${idx}`}
            className="relative inline-block overflow-hidden align-baseline"
          >
            <span
              key={`${idx}-${ch}`}
              className="m3-clock-digit-enter inline-block will-change-transform"
            >
              {ch}
            </span>
          </span>
        ),
      )}
    </span>
  );
}

function formatHarkRailParts(date: Date, use24Hour: boolean) {
  let weekday = '';
  let monthDay = '';
  let time = '';

  try {
    weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(
      date,
    );
    monthDay = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
    }).format(date);
    time = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: !use24Hour,
    }).format(date);
  } catch {
    weekday = date.toDateString().slice(0, 3);
    monthDay = date.toDateString().slice(4, 10);
    const h = date.getHours();
    const m = String(date.getMinutes()).padStart(2, '0');
    time = use24Hour
      ? `${String(h).padStart(2, '0')}:${m}`
      : `${h % 12 || 12}:${m} ${h >= 12 ? 'PM' : 'AM'}`;
  }

  return { weekday, monthDay, time };
}

/**
 * Faithful Hark left-margin clock (`._5tom1z0` inside `.jb6aoa9` + `.jpeo2s5` gutter):
 * - Only show the clock when it fits beside the current content column.
 * - Uses Hark's exact blur-reveal transition (200ms delay / 500ms in, 150ms blur out)
 *   and fluid typography (`clamp(32px, 3.2vw, 48px)`, line-height 1, -0.02em).
 */
export function HarkClock({
  visible,
  scrollContainerRef,
  messageCount = 0,
}: {
  visible: boolean;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  messageCount?: number;
}) {
  const [liveNow, setLiveNow] = useState(() => new Date());
  const [anchoredTs, setAnchoredTs] = useState<number | null>(null);
  const [use24Hour, setUse24Hour] = useState(false);
  const [driftY, setDriftY] = useState(0);
  const [hasRoom, setHasRoom] = useState(false);
  const isEmpty = messageCount === 0;
  const clockRef = useRef<HTMLElement>(null);
  const lastScrollTopRef = useRef(0);
  const settleTimerRef = useRef<number | null>(null);

  // Minute-boundary ticker
  useEffect(() => {
    let timer = 0;
    const schedule = () => {
      const current = new Date();
      setLiveNow(current);
      const delay =
        (60 - current.getSeconds()) * 1000 - current.getMilliseconds() + 30;
      timer = window.setTimeout(schedule, Math.max(250, delay));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, []);

  // Show the clock only when it fits in the current column's left gutter.
  useEffect(() => {
    const scroller = scrollContainerRef?.current;
    const content = scroller?.firstElementChild;
    const clock = clockRef.current;
    if (!visible || !scroller || !content || !clock) return;

    const checkWidth = () => {
      const padding = parseFloat(getComputedStyle(content).paddingLeft);
      const leftGutter = (scroller.clientWidth - content.clientWidth) / 2 + padding;
      setHasRoom(leftGutter >= clock.offsetWidth + 16);
    };

    checkWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(checkWidth);
    ro.observe(scroller);
    ro.observe(content);
    ro.observe(clock);
    return () => ro.disconnect();
  }, [scrollContainerRef, visible, isEmpty]);

  // Sync left-rail timestamp to the message aligned near viewport midpoint
  useEffect(() => {
    const scroller = scrollContainerRef?.current;
    if (!scroller) {
      setAnchoredTs(null);
      return;
    }

    let rafId = 0;
    lastScrollTopRef.current = scroller.scrollTop;

    const updateFromScroll = () => {
      rafId = 0;
      const maxScroll = scroller.scrollHeight - scroller.clientHeight;
      const distFromBottom = maxScroll - scroller.scrollTop;

      if (messageCount === 0 || maxScroll <= 8 || distFromBottom <= 36) {
        setAnchoredTs(null);
      } else {
        const rect = scroller.getBoundingClientRect();
        const midY = rect.top + rect.height * 0.5;
        const nodes = scroller.querySelectorAll<HTMLElement>('[data-chat-ts]');
        let bestTs: number | null = null;
        let bestDist = Number.POSITIVE_INFINITY;

        nodes.forEach((el) => {
          const ts = Number(el.dataset.chatTs);
          if (!Number.isFinite(ts) || ts <= 0) return;
          const r = el.getBoundingClientRect();
          const elMid = r.top + r.height * 0.5;
          const dist = Math.abs(elMid - midY);
          if (dist < bestDist) {
            bestDist = dist;
            bestTs = ts;
          }
        });

        setAnchoredTs(bestTs);
      }
    };

    const onScroll = () => {
      const delta = scroller.scrollTop - lastScrollTopRef.current;
      lastScrollTopRef.current = scroller.scrollTop;

      const clamped = Math.max(-8, Math.min(8, -delta * 0.12));
      if (Math.abs(clamped) > 0.35) {
        setDriftY(clamped);
        if (settleTimerRef.current !== null) {
          window.clearTimeout(settleTimerRef.current);
        }
        settleTimerRef.current = window.setTimeout(() => {
          setDriftY(0);
          settleTimerRef.current = null;
        }, 140);
      }

      if (!rafId) {
        rafId = window.requestAnimationFrame(updateFromScroll);
      }
    };

    updateFromScroll();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
    };
  }, [scrollContainerRef, messageCount]);

  const effectiveVisible = visible && hasRoom;
  const displayDate = anchoredTs !== null ? new Date(anchoredTs) : liveNow;
  const { weekday, monthDay, time } = formatHarkRailParts(
    displayDate,
    use24Hour,
  );

  return (
    <aside
      ref={clockRef}
      aria-hidden={!effectiveVisible}
      aria-label="Current date and time"
      className={`pointer-events-none absolute inset-y-0 left-0 z-20 flex flex-col justify-center items-start m3-hark-clock-pad select-none m3-hark-clock-surface ${
        effectiveVisible ? 'is-visible' : 'is-hidden'
      }`}
    >
      <button
        type="button"
        tabIndex={effectiveVisible ? 0 : -1}
        onClick={() => setUse24Hour((v) => !v)}
        title={use24Hour ? tr('点击切换 12 小时制') : tr('点击切换 24 小时制')}
        style={{
          transform: `translate3d(0, ${driftY.toFixed(2)}px, 0)`,
        }}
        className={`${
          effectiveVisible ? 'pointer-events-auto' : 'pointer-events-none'
        } text-left cursor-pointer m3-hark-clock-rail m3-hark-clock-type text-[var(--foreground)]/90 hover:text-[var(--foreground)]`}
      >
        <RollingText value={weekday} />
        <RollingText value={monthDay} />
        <span className="block">
          <RollingTimeChars value={time} />
        </span>
      </button>
    </aside>
  );
}
