'use client';

import { forwardRef, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { APP_MODE } from '@/config/mode';
import { AlertTriangle, CheckCircle2, ChevronRight, HelpCircle, Info, Loader2, Sparkles, X, XCircle } from 'lucide-react';

export function cx(...c: (string | false | null | undefined)[]): string {
  return c.filter(Boolean).join(' ');
}

// ---------------------------------------------------------------- Button
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  icon?: ReactNode;
}
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant = 'primary', size = 'md', loading, icon, className, children, disabled, ...rest }, ref) {
  const v: Record<Variant, string> = {
    primary: 'bg-primary text-on-primary hover:brightness-110 shadow-card',
    secondary: 'bg-raised text-ink border border-line hover:border-primary/40 hover:bg-soft/40',
    ghost: 'text-ink-2 hover:bg-soft/60',
    subtle: 'bg-soft/70 text-ink hover:bg-soft',
    danger: 'bg-danger text-white hover:brightness-110',
  };
  const s = { sm: 'h-9 px-3 text-[0.82rem] gap-1.5 rounded-lg', md: 'h-11 px-4 text-[0.9rem] gap-2 rounded-xl', lg: 'h-12 px-5 text-[0.95rem] gap-2 rounded-xl' }[size];
  return (
    <button ref={ref} className={cx('press inline-flex items-center justify-center whitespace-nowrap font-medium disabled:opacity-50 disabled:pointer-events-none', v[variant], s, className)} disabled={disabled || loading} {...rest}>
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

// ---------------------------------------------------------------- Card
export function Card({ className, children, interactive, as: Tag = 'div', ...rest }: { className?: string; children: ReactNode; interactive?: boolean; as?: 'div' | 'section' | 'article' } & Record<string, unknown>) {
  return (
    <Tag className={cx('rounded-2xl border border-line bg-raised shadow-card', interactive && 'hover-lift cursor-pointer', className)} {...rest}>
      {children}
    </Tag>
  );
}

export function CardHeader({ title, sub, action, icon }: { title: ReactNode; sub?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 px-5 pt-5">
      <div className="flex min-w-0 items-start gap-3">
        {icon}
        <div className="min-w-0">
          <h3 className="text-[1.02rem] font-semibold leading-snug text-ink">{title}</h3>
          {sub && <p className="mt-0.5 text-[0.82rem] text-muted">{sub}</p>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- Badge / status
export type Tone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'accent';
export function Badge({ tone = 'neutral', children, className, icon }: { tone?: Tone; children: ReactNode; className?: string; icon?: ReactNode }) {
  const t: Record<Tone, string> = {
    neutral: 'bg-canvas text-ink-2 border-line',
    primary: 'bg-primary/10 text-primary border-primary/20',
    accent: 'bg-accent/10 text-ink border-accent/30',
    success: 'bg-success/10 text-success border-success/25',
    warning: 'bg-warning/10 text-warning border-warning/25',
    danger: 'bg-danger/10 text-danger border-danger/25',
    info: 'bg-info/10 text-info border-info/25',
  };
  return <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[0.75rem] font-medium', t[tone], className)}>{icon}{children}</span>;
}

/** Status pill: color + icon + text (never color alone). */
export function StatusPill({ tone, label }: { tone: Tone; label: string }) {
  const icon = tone === 'success' ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> : tone === 'danger' ? <XCircle className="h-3.5 w-3.5" aria-hidden /> : tone === 'warning' ? <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> : <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />;
  return <Badge tone={tone} icon={icon}>{label}</Badge>;
}

export function DemoBadge({ label = 'DEMO DATA', className }: { label?: string; className?: string }) {
  // a LIVE build never shows demo marks (its data comes from the server DB)
  if (APP_MODE === 'LIVE') return null;
  return <span className={cx('inline-flex items-center whitespace-nowrap rounded-md border border-warning/30 bg-warning/10 px-1.5 py-0.5 text-[0.68rem] font-bold tracking-wide text-warning', className)}>{label}</span>;
}

// ---------------------------------------------------------------- Page header & section
/**
 * `mobileBar`: on phones/tablets (< 1024px) the SAME action buttons sit in a bar fixed just above the
 * bottom menu (thumb reach, always visible while scrolling a long detail screen); on PC they stay in the
 * header. One set of buttons — only the position changes (no duplicate or missing function).
 */
/** Publishes the fixed action bar's real height as `--mobile-actions-h` (0 when it is not fixed), so the
 * page padding, toasts and the demo-course card sit above it instead of a guessed 6.5rem. */
function useMobileActionsHeight(ref: React.RefObject<HTMLDivElement | null>, on: boolean) {
  useEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    const root = document.documentElement;
    const set = () => {
      const cs = getComputedStyle(el);
      const h = cs.position === 'fixed' && cs.display !== 'none' ? Math.ceil(el.getBoundingClientRect().height) : 0;
      root.style.setProperty('--mobile-actions-h', `${h}px`);
    };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    window.addEventListener('resize', set);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', set);
      root.style.removeProperty('--mobile-actions-h');
    };
  }, [ref, on]);
}

export function PageHeader({ title, desc, actions, eyebrow, badge, mobileBar }: { title: ReactNode; desc?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode; badge?: ReactNode; mobileBar?: boolean }) {
  const barRef = useRef<HTMLDivElement>(null);
  useMobileActionsHeight(barRef, !!mobileBar && !!actions);
  return (
    <div className="mb-6 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1 text-[0.8rem] font-medium text-muted">{eyebrow}</div>}
        <h1 className="flex flex-wrap items-center gap-2 text-[1.6rem] font-bold leading-tight text-ink md:text-[1.75rem]">
          {title}
          {badge}
        </h1>
        {desc && <p className="page-desc mt-1.5 max-w-3xl text-[0.92rem] text-ink-2" title={typeof desc === 'string' ? desc : undefined}>{desc}</p>}
      </div>
      {actions && (
        <div
          ref={barRef}
          className={cx(
            'flex flex-wrap items-center gap-2',
            mobileBar && 'mobile-action-bar fixed inset-x-0 z-20 justify-end border-t border-line bg-raised/95 px-3 py-2.5 shadow-[0_-6px_18px_-10px_rgb(0_0_0/0.25)] backdrop-blur lg:static lg:z-auto lg:justify-start lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none lg:backdrop-blur-none',
          )}
          data-mobile-actions={mobileBar ? 'true' : undefined}
          data-testid={mobileBar ? 'page-actions' : undefined}
        >
          {actions}
        </div>
      )}
    </div>
  );
}

export function Section({ title, desc, action, children, className, id }: { title?: ReactNode; desc?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section className={cx('mb-8', className)} id={id}>
      {(title || action) && (
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            {title && <h2 className="text-[1.18rem] font-bold text-ink">{title}</h2>}
            {desc && <p className="mt-0.5 text-[0.84rem] text-muted">{desc}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

// ---------------------------------------------------------------- KPI
export function Kpi({ label, value, sub, tone = 'neutral', icon, onClick, testId, hint }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone; icon?: ReactNode; onClick?: () => void; testId?: string; hint?: ReactNode }) {
  // no one-sided colour bars (design decision): every KPI box has the same, slightly stronger full border;
  // status is carried by the icon and the text, not by the box edge
  void tone;
  const Comp = onClick ? 'button' : 'div';
  return (
    <Comp
      onClick={onClick}
      data-testid={testId}
      className={cx(
        'relative w-full overflow-hidden rounded-2xl border border-ink/[0.14] bg-raised p-4 text-left shadow-card',
        onClick && 'hover-lift press cursor-pointer',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[0.82rem] font-medium text-ink-2">{label}</span>
        {icon}
      </div>
      <div className="num mt-1.5 text-[1.75rem] font-bold leading-tight text-ink">{value}</div>
      {sub && <div className="mt-1 text-[0.78rem] text-muted">{sub}</div>}
      {hint && <div className="mt-2 text-[0.75rem] text-muted">{hint}</div>}
      {onClick && <ChevronRight className="absolute bottom-3 right-3 h-4 w-4 text-muted" aria-hidden />}
    </Comp>
  );
}

// ---------------------------------------------------------------- Form fields
export function Field({ label, hint, error, children, required, htmlFor }: { label: ReactNode; hint?: ReactNode; error?: string | null; children: ReactNode; required?: boolean; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-[0.86rem] font-medium text-ink">
        {label}
        {required && <span className="ml-0.5 text-danger" aria-hidden>*</span>}
      </label>
      {children}
      {hint && !error && <p className="text-[0.76rem] text-muted">{hint}</p>}
      {error && (
        <p className="flex items-center gap-1 text-[0.78rem] text-danger" role="alert">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> {error}
        </p>
      )}
    </div>
  );
}

const inputCls = 'h-12 w-full rounded-xl border border-line bg-raised px-3.5 text-[0.95rem] text-ink placeholder:text-muted/70 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:bg-canvas';
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  return <input ref={ref} className={cx(inputCls, className)} {...p} />;
});
/**
 * Numeric input that keeps what the user TYPES ("2.", "0.0", "-") as text and only reports a
 * parsed number when the text is a complete number. Prevents "2.5" turning into "25" while typing.
 */
export function DecimalInput({ value, onValue, min, max, allowNegative = false, className, ...p }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'min' | 'max'> & { value: number | undefined | null; onValue: (v: number | undefined) => void; min?: number; max?: number; allowNegative?: boolean }) {
  const [raw, setRaw] = useState(value === undefined || value === null ? '' : String(value));
  const lastSent = useRef<number | undefined>(value ?? undefined);
  useEffect(() => {
    // external reset / prefill (e.g. a draft restored) — only when it differs from what we sent
    const v = value ?? undefined;
    if (v !== lastSent.current) {
      lastSent.current = v;
      setRaw(v === undefined ? '' : String(v));
    }
  }, [value]);
  const pattern = allowNegative ? /^-?\d*(?:[.,]\d*)?$/ : /^\d*(?:[.,]\d*)?$/;
  const parsed = raw === '' || raw === '-' || raw === '.' ? undefined : Number(raw.replace(',', '.'));
  const outOfRange = parsed !== undefined && ((min !== undefined && parsed < min) || (max !== undefined && parsed > max));
  return (
    <span className="block">
      <input
        className={cx(inputCls, outOfRange && 'border-danger', className)}
        inputMode="decimal"
        aria-invalid={outOfRange || undefined}
        {...p}
        value={raw}
        onChange={(e) => {
          const t = e.target.value.trim();
          if (!pattern.test(t)) return; // ignore letters and symbols instead of storing nonsense
          setRaw(t);
          if (t === '') {
            lastSent.current = undefined;
            onValue(undefined);
            return;
          }
          if (t === '-' || t === '.' || /[.,]$/.test(t)) return; // still typing — keep the text, don't report yet
          const n = Number(t.replace(',', '.'));
          if (Number.isFinite(n)) {
            lastSent.current = n;
            onValue(n);
          }
        }}
      />
      {outOfRange && <span className="mt-0.5 block text-[0.72rem] text-danger">{min !== undefined && max !== undefined ? `${min}~${max} 범위로 입력해 주세요` : min !== undefined ? `${min} 이상으로 입력해 주세요` : `${max} 이하로 입력해 주세요`}</span>}
    </span>
  );
}

export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx(inputCls, 'pr-8', className)} {...p}>
      {children}
    </select>
  );
}
export function Textarea({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx(inputCls, 'h-auto min-h-[96px] py-3', className)} {...p} />;
}

/** Large +/- number stepper for field workers. */
export function NumberStepper({ value, onChange, min = 0, max = 10_000_000, step = 1, id, label }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; id?: string; label: string }) {
  return (
    <div className="flex items-stretch gap-2">
      <Button type="button" variant="secondary" size="lg" aria-label={`${label} 줄이기`} onClick={() => onChange(Math.max(min, value - step))} className="w-12 px-0 text-xl">−</Button>
      <Input id={id} inputMode="numeric" value={Number.isFinite(value) ? String(value) : ''} onChange={(e) => onChange(Math.min(max, Math.max(min, Number(e.target.value.replace(/[^0-9]/g, '')) || 0)))} className="num text-center text-[1.15rem] font-bold" aria-label={label} />
      <Button type="button" variant="secondary" size="lg" aria-label={`${label} 늘리기`} onClick={() => onChange(Math.min(max, value + step))} className="w-12 px-0 text-xl">+</Button>
    </div>
  );
}

// ---------------------------------------------------------------- Alerts / states
export function Notice({ tone = 'info', title, children, action }: { tone?: 'info' | 'warning' | 'danger' | 'success'; title?: ReactNode; children?: ReactNode; action?: ReactNode }) {
  const icon = { info: <Info className="h-5 w-5" />, warning: <AlertTriangle className="h-5 w-5" />, danger: <XCircle className="h-5 w-5" />, success: <CheckCircle2 className="h-5 w-5" /> }[tone];
  const cls = { info: 'border-info/25 bg-info/5 text-info', warning: 'border-warning/30 bg-warning/5 text-warning', danger: 'border-danger/30 bg-danger/5 text-danger', success: 'border-success/30 bg-success/5 text-success' }[tone];
  return (
    <div className={cx('flex gap-3 rounded-xl border p-3.5', cls)} role={tone === 'danger' ? 'alert' : 'status'}>
      <div className="mt-0.5 shrink-0">{icon}</div>
      <div className="min-w-0 flex-1 text-ink">
        {title && <div className="text-[0.9rem] font-bold">{title}</div>}
        {children && <div className="mt-0.5 text-[0.84rem] text-ink-2">{children}</div>}
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
    </div>
  );
}

export function EmptyState({ title, desc, action, icon }: { title: string; desc?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line bg-raised px-6 py-10 text-center">
      <div className="text-muted">{icon ?? <Sparkles className="h-7 w-7" />}</div>
      <div className="text-[0.98rem] font-bold text-ink">{title}</div>
      {desc && <p className="max-w-md text-[0.84rem] text-muted">{desc}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-xl bg-line/70', className)} />;
}

export function ErrorBox({ error, onRetry, onDismiss }: { error: { code: string; message: string; details?: Record<string, unknown> } | null; onRetry?: () => void; onDismiss?: () => void }) {
  if (!error) return null;
  return (
    <Notice
      tone={error.code === 'STALE_VERSION' || error.code === 'DUPLICATE_SUSPECTED' || error.code === 'DUE_CONFLICT' ? 'warning' : 'danger'}
      title={error.message}
      action={
        <div className="flex gap-2">
          {onRetry && <Button size="sm" variant="secondary" onClick={onRetry}>다시 시도</Button>}
          {onDismiss && <Button size="sm" variant="ghost" onClick={onDismiss} aria-label="닫기"><X className="h-4 w-4" /></Button>}
        </div>
      }
    >
      <ErrorDetails details={error.details} />
      <span className="text-[0.72rem] text-muted">오류 코드 {error.code} · 입력한 내용은 그대로 남아 있습니다.</span>
    </Notice>
  );
}

function ErrorDetails({ details }: { details?: Record<string, unknown> }) {
  if (!details) return null;
  const reasons = details.reasons as string[] | undefined;
  const shortages = details.shortages as { name: string; shortBy: number; unit: string }[] | undefined;
  const errors = details.errors as { row: number; message: string }[] | undefined;
  return (
    <>
      {reasons && <ul className="mb-1 list-disc pl-5">{reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      {shortages && <ul className="mb-1 list-disc pl-5">{shortages.map((s) => <li key={s.name}>{s.name}: {s.unit === 'kg' ? `${(s.shortBy / 1000).toLocaleString('ko-KR')}kg` : `${s.shortBy.toLocaleString('ko-KR')}개`} 부족</li>)}</ul>}
      {errors && <ul className="mb-1 max-h-32 list-disc overflow-auto pl-5">{errors.map((e) => <li key={e.row}>{e.row}행: {e.message}</li>)}</ul>}
      {details.shipDate ? <div className="mb-1">예상 출하일 {String(details.shipDate)}{details.expediteShipDate ? ` · 긴급 우선 생산 시 ${String(details.expediteShipDate)}` : ''}</div> : null}
    </>
  );
}

// ---------------------------------------------------------------- Term tooltip (plain-language explanations)
export function Term({ children, explain }: { children: ReactNode; explain: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className="relative inline-flex items-center gap-0.5">
      {children}
      <button type="button" aria-describedby={id} aria-label="용어 설명" className="text-muted hover:text-primary" onClick={() => setOpen((v) => !v)} onBlur={() => setOpen(false)} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
      {open && (
        <span id={id} role="tooltip" className="absolute left-0 top-full z-[100] mt-1 w-64 animate-fade-up rounded-xl border border-line bg-raised p-3 text-[0.78rem] font-normal leading-relaxed text-ink-2 shadow-lift">
          {explain}
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------- Progress
export function Progress({ value, tone = 'primary', label }: { value: number; tone?: 'primary' | 'success' | 'warning' | 'danger' | 'accent'; label?: string }) {
  const c = { primary: 'bg-primary', success: 'bg-success', warning: 'bg-warning', danger: 'bg-danger', accent: 'bg-accent' }[tone];
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-line/70" role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className={cx('h-full origin-left animate-growx rounded-full', c)} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

// ---------------------------------------------------------------- CountUp (first paint only, reduced-motion aware)
export function CountUp({ value, format = (v: number) => Math.round(v).toLocaleString('ko-KR'), duration = 650 }: { value: number; format?: (v: number) => string; duration?: number }) {
  const [v, setV] = useState(value);
  const first = useRef(true);
  useEffect(() => {
    if (!first.current) {
      setV(value);
      return;
    }
    first.current = false;
    const reduced = document.documentElement.dataset.motion === 'reduced' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !Number.isFinite(value)) {
      setV(value);
      return;
    }
    const start = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / duration);
      setV(value * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <span className="num">{format(v)}</span>;
}

// ---------------------------------------------------------------- Segmented control
export function Segmented<T extends string>({ value, onChange, options, size = 'md', testId }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; icon?: ReactNode; ariaLabel?: string }[]; size?: 'sm' | 'md'; testId?: string }) {
  return (
    <div className="inline-flex rounded-xl border border-line bg-canvas p-1" role="tablist" data-testid={testId}>
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          aria-label={o.ariaLabel}
          title={o.ariaLabel}
          onClick={() => onChange(o.value)}
          className={cx('press inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg font-medium', size === 'sm' ? 'h-8 px-2.5 text-[0.78rem]' : 'h-9 px-3 text-[0.84rem]', value === o.value ? 'bg-raised text-ink shadow-card' : 'text-muted hover:text-ink')}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: string; count?: number }[] }) {
  return (
    // phones: when the tabs are wider than the screen the row scrolls sideways; a soft fade on the right edge
    // says "more tabs →" instead of a tab being cut mid-word (v5.3)
    <div className="scrollbar-thin -mx-1 mb-4 flex gap-1 relative overflow-x-auto border-b border-line px-1 max-sm:pr-8 max-sm:[mask-image:linear-gradient(to_right,#000_calc(100%-28px),transparent)]" role="tablist">
      {tabs.map((t) => (
        // eslint-disable-next-line no-restricted-syntax -- structural: active tab underline (v5.1 §3.2 allowed)
        <button key={t.value} role="tab" aria-selected={value === t.value} onClick={() => onChange(t.value)} className={cx('press relative -mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-[0.88rem] font-medium', value === t.value ? 'border-primary text-ink' : 'border-transparent text-muted hover:text-ink')}>
          {t.label}
          {t.count !== undefined && <span className={cx('num ml-1.5 rounded-full px-1.5 text-[0.72rem]', value === t.value ? 'bg-primary/10 text-primary' : 'bg-canvas text-muted')}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function KeyValue({ items, cols = 2 }: { items: { k: ReactNode; v: ReactNode }[]; cols?: 1 | 2 }) {
  return (
    <dl className={cx('grid grid-cols-1 gap-x-6 gap-y-2.5', cols === 2 && 'sm:grid-cols-2')}>
      {items.map((it, i) => (
        <div key={i} className="flex items-baseline justify-between gap-3 border-b border-line/70 pb-2">
          <dt className="text-[0.82rem] text-muted">{it.k}</dt>
          <dd className="num text-right text-[0.9rem] font-medium text-ink">{it.v}</dd>
        </div>
      ))}
    </dl>
  );
}
