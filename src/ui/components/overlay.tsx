'use client';

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { cx, ErrorBox } from './ui';

/**
 * Modal / Drawer / Bottom sheet with a strict lifecycle: ESC + X + backdrop close, focus trap,
 * focus restore, body scroll lock released on close/unmount (no ghost overlays).
 * z-index scale: drawer 40, backdrop 50, modal 60, tour 70-90, toast 100.
 */

function useLockAndFocus(open: boolean, onClose: () => void, panel: React.RefObject<HTMLDivElement | null>) {
  // (6회차 회귀 발견) screens pass a new onClose on every render; if the effect depended on it, every keystroke in a
  // field re-ran it — focus went back to where it was before and then to the first field, so typed text was lost.
  // The latest handler is read from a ref; the effect runs only when the overlay opens or closes.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const t = setTimeout(() => {
      const el = panel.current?.querySelector<HTMLElement>('[data-autofocus], input, select, textarea, button:not([data-close])');
      (el ?? panel.current)?.focus();
    }, 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
      }
      if (e.key === 'Tab' && panel.current) {
        const f = panel.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])');
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      prevFocus?.focus?.();
    };
  }, [open, panel]);
}

/**
 * Command failures are broadcast (see useCommand) so an open modal/drawer shows the error INSIDE
 * itself — otherwise the message would render behind the overlay and the user sees "nothing".
 */
function useOverlayError(open: boolean) {
  const [err, setErr] = useState<{ code: string; message: string; details?: Record<string, unknown> } | null>(null);
  useEffect(() => {
    setErr(null);
    if (!open) return;
    const on = (e: Event) => setErr((e as CustomEvent).detail ?? null);
    const clear = () => setErr(null);
    window.addEventListener('gmx:command-error', on);
    window.addEventListener('gmx:command-ok', clear);
    return () => {
      window.removeEventListener('gmx:command-error', on);
      window.removeEventListener('gmx:command-ok', clear);
    };
  }, [open]);
  return { err, clear: () => setErr(null) };
}

export function Modal({ open, onClose, title, children, footer, size = 'md', testId }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl'; testId?: string }) {
  const panel = useRef<HTMLDivElement>(null);
  useLockAndFocus(open, onClose, panel);
  const { err, clear } = useOverlayError(open);
  if (!open || typeof document === 'undefined') return null;
  const w = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl' }[size];
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-6" data-testid={testId}>
      <div className="absolute inset-0 z-[50] animate-fade-up bg-ink/45" onClick={onClose} aria-hidden />
      <div ref={panel} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} tabIndex={-1} className={cx('relative z-[60] flex max-h-[92dvh] w-full animate-sheet-up flex-col overflow-hidden rounded-t-3xl bg-raised shadow-frame sm:animate-scale-in sm:rounded-3xl', w)}>
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
          <h2 className="text-[1.05rem] font-bold text-ink">{title}</h2>
          <button data-close onClick={onClose} className="press grid h-11 w-11 shrink-0 place-items-center rounded-lg text-muted hover:bg-canvas hover:text-ink" aria-label="닫기">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="scrollbar-thin flex-1 overflow-y-auto px-5 py-4">
          {err && <div className="mb-3" data-testid="overlay-error"><ErrorBox error={err} onDismiss={clear} /></div>}
          {children}
        </div>
        {footer && <div className="safe-bottom flex flex-wrap justify-end gap-2 border-t border-line bg-canvas/60 px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Side drawer on desktop, bottom sheet on mobile. */
export function Drawer({ open, onClose, title, children, footer, testId, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; testId?: string; wide?: boolean }) {
  const panel = useRef<HTMLDivElement>(null);
  useLockAndFocus(open, onClose, panel);
  const { err, clear } = useOverlayError(open);
  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[60]" data-testid={testId}>
      <div className="absolute inset-0 bg-ink/40" onClick={onClose} aria-hidden />
      <div ref={panel} role="dialog" aria-modal="true" tabIndex={-1} className={cx('absolute bottom-0 right-0 flex max-h-[92dvh] w-full animate-sheet-up flex-col rounded-t-3xl bg-raised shadow-frame md:top-0 md:max-h-none md:animate-drawer-in md:rounded-none md:rounded-l-3xl', wide ? 'md:w-[760px]' : 'md:w-[560px]')}>
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
          <h2 className="text-[1.05rem] font-bold text-ink">{title}</h2>
          <button data-close onClick={onClose} className="press grid h-11 w-11 shrink-0 place-items-center rounded-lg text-muted hover:bg-canvas hover:text-ink" aria-label="닫기">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="scrollbar-thin flex-1 overflow-y-auto px-5 py-4">
          {err && <div className="mb-3" data-testid="overlay-error"><ErrorBox error={err} onDismiss={clear} /></div>}
          {children}
        </div>
        {footer && <div className="safe-bottom flex flex-wrap justify-end gap-2 border-t border-line bg-canvas/60 px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/**
 * The browser Back button closes an overlay (v5.2): one history entry while it is open, removed again
 * when the overlay closes any other way. `closeThen(fn)` closes first and THEN runs `fn` (navigate,
 * open another panel) so no stray history entry is ever left behind.
 */
export function useBackToClose(open: boolean, onClose: () => void) {
  const id = useId();
  const pushed = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const pending = useRef<(() => void) | null>(null);
  const inFlight = useRef(false); // a Back is already on its way (double click on X must not go back twice)
  const ours = () => (window.history.state as { gmxOverlay?: string } | null)?.gmxOverlay === id;
  useEffect(() => {
    if (!open) return;
    try {
      window.history.pushState({ ...(window.history.state ?? {}), gmxOverlay: id }, '');
      pushed.current = true;
    } catch {
      pushed.current = false;
    }
    const onPop = () => {
      inFlight.current = false;
      if (!pushed.current) return;
      pushed.current = false;
      const then = pending.current;
      pending.current = null;
      closeRef.current();
      then?.();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      // closed by X / Esc / backdrop / code: take our entry off the history again
      if (pushed.current) {
        pushed.current = false;
        if (ours() && !inFlight.current) window.history.back();
      }
      inFlight.current = false;
    };
  }, [open, id]); // eslint-disable-line react-hooks/exhaustive-deps -- `ours` reads only refs/history
  return useCallback((then?: () => void) => {
    if (inFlight.current) {
      if (then) pending.current = then; // already closing: just remember what to do next
      return;
    }
    if (pushed.current && ours()) {
      pending.current = then ?? null;
      inFlight.current = true;
      window.history.back(); // onPop closes, then runs `then`
    } else {
      closeRef.current();
      then?.();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * v5.2 FULL MENU — always a LEFT side drawer on every surface and width (never a bottom sheet).
 * Closes on X, backdrop, Escape and the browser back button; restores focus; keeps scroll lock clean.
 * `navigate(href)` / `closeThen(fn)` close the drawer first, so one Back always returns to the previous page.
 */
export function NavigationDrawer({ open, onClose, title, children, footer, testId }: { open: boolean; onClose: () => void; title: ReactNode; children: (navigate: (href: string) => void, closeThen: (then?: () => void) => void) => ReactNode; footer?: ReactNode; testId?: string }) {
  const panel = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const closeThen = useBackToClose(open, onClose);
  const close = useCallback(() => closeThen(), [closeThen]);
  const navigate = useCallback((to: string) => closeThen(() => router.push(to)), [closeThen, router]);
  useLockAndFocus(open, close, panel);
  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[60]" data-testid={testId}>
      <div className="absolute inset-0 bg-ink/40" onClick={close} aria-hidden />
      <div ref={panel} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : '전체 메뉴'} tabIndex={-1} className="safe-top absolute inset-y-0 left-0 flex w-[min(88vw,340px)] animate-drawer-left flex-col rounded-r-3xl bg-raised shadow-frame" data-side="left">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="text-[1.02rem] font-bold text-ink">{title}</h2>
          <button data-close onClick={close} className="press flex h-11 w-11 items-center justify-center rounded-lg text-muted hover:bg-canvas hover:text-ink" aria-label="전체 메뉴 닫기" data-testid="nav-drawer-close">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="scrollbar-thin flex-1 overflow-y-auto overscroll-contain px-3 py-3">{children(navigate, closeThen)}</div>
        {footer && <div className="safe-bottom border-t border-line px-4 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------- Toasts
interface ToastItem {
  id: number;
  tone: 'success' | 'info' | 'danger';
  text: string;
}
const ToastCtx = createContext<(text: string, tone?: ToastItem['tone']) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((text: string, tone: ToastItem['tone'] = 'success') => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s.slice(-3), { id, tone, text }]);
    setTimeout(() => setItems((s) => s.filter((x) => x.id !== id)), 3800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-[var(--toast-offset,5rem)] z-[100] flex flex-col items-center gap-2 px-4 lg:bottom-6" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className="pointer-events-auto flex max-w-md animate-fade-up items-center gap-2 rounded-xl bg-ink px-4 py-3 text-[0.86rem] text-white shadow-lift">
            {t.tone === 'success' ? <CheckCircle2 className="h-4 w-4 text-[rgb(110,231,183)]" /> : t.tone === 'danger' ? <XCircle className="h-4 w-4 text-[rgb(252,165,165)]" /> : <Info className="h-4 w-4 text-[rgb(147,197,253)]" />}
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  return useContext(ToastCtx);
}
