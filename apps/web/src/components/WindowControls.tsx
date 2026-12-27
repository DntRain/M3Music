import { tr } from '../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { Copy, Minus, Power, Square } from 'lucide-react';

export function WindowControls({
  maximized,
  closeToTray,
}: {
  maximized: boolean;
  closeToTray: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  if (!window.m3Desktop?.customWindowControls) {
    return null;
  }

  return (
    <div
      ref={rootRef}
      className="fixed top-0 right-[var(--workspace-edge)] z-[60] h-[var(--workspace-topbar-height)] flex items-center no-drag select-none"
    >
      <button
        type="button"
        onClick={() => setMenuOpen((v) => !v)}
        title={tr('窗口控制')}
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        className={`h-11 w-11 rounded-full flex items-center justify-center cursor-pointer ${
          menuOpen
            ? 'm3-hark-orb-btn m3-hark-orb-btn-active'
            : 'm3-hark-orb-btn'
        }`}
      >
        <Power size={15.5} strokeWidth={1.9} />
      </button>

      {menuOpen && (
        <div
          role="menu"
          className="absolute top-[calc(var(--workspace-topbar-height)-4px)] right-0 w-36 rounded-[20px] m3-popover p-1.5 space-y-0.5 z-50 m3-hark-msg-enter"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              void window.m3Desktop?.windowControl?.('minimize');
            }}
            className="w-full h-9 px-3 rounded-[14px] flex items-center gap-2.5 text-[13px] text-[var(--foreground)]/85 hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer transition-colors"
          >
            <Minus size={13.5} strokeWidth={1.9} />
            <span>{tr('最小化')}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              void window.m3Desktop?.windowControl?.('toggle-maximize');
            }}
            className="w-full h-9 px-3 rounded-[14px] flex items-center gap-2.5 text-[13px] text-[var(--foreground)]/85 hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer transition-colors"
          >
            {maximized ? (
              <Copy size={12.5} strokeWidth={1.9} />
            ) : (
              <Square size={12.5} strokeWidth={1.9} />
            )}
            <span>{maximized ? tr('还原窗口') : tr('最大化')}</span>
          </button>

          <div className="my-1 border-t border-[var(--border)]" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              void window.m3Desktop?.windowControl?.('close');
            }}
            className="w-full h-9 px-3 rounded-[14px] flex items-center gap-2.5 text-[13px] text-rose-500 hover:bg-rose-500/12 cursor-pointer transition-colors"
          >
            <Power size={13.5} strokeWidth={1.9} />
            <span>{closeToTray ? tr('收起至托盘') : tr('关闭窗口')}</span>
          </button>
        </div>
      )}
    </div>
  );
}
