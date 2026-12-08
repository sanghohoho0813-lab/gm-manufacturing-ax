'use client';

import type { ReactNode } from 'react';
import { cx } from '../components/ui';

/** Lightweight SVG charts. Every chart has a text alternative (aria-label) and visible labels. */

export interface BarDatum {
  label: string;
  value: number;
  tone?: 'primary' | 'accent' | 'warning' | 'danger' | 'success' | 'muted';
  note?: string;
}

const fill: Record<NonNullable<BarDatum['tone']>, string> = {
  primary: 'fill-primary',
  accent: 'fill-accent',
  warning: 'fill-warning',
  danger: 'fill-danger',
  success: 'fill-success',
  muted: 'fill-line',
};

export function BarChart({ data, height = 180, format = (v: number) => v.toLocaleString('ko-KR'), ariaLabel }: { data: BarDatum[]; height?: number; format?: (v: number) => string; ariaLabel: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const w = 100 / Math.max(1, data.length);
  return (
    <figure aria-label={ariaLabel} className="w-full">
      <svg viewBox={`0 0 100 ${height / 3}`} preserveAspectRatio="none" className="h-[var(--h)] w-full overflow-visible" style={{ ['--h' as string]: `${height}px` }} role="img" aria-label={ariaLabel}>
        {data.map((d, i) => {
          const h = (d.value / max) * (height / 3 - 8);
          return (
            <g key={d.label} className="origin-bottom animate-grow" style={{ transformBox: 'fill-box', animationDelay: `${Math.min(i, 6) * 50}ms` }}>
              <rect x={i * w + w * 0.18} y={height / 3 - h} width={w * 0.64} height={Math.max(0.6, h)} rx={1.2} className={fill[d.tone ?? 'primary']} />
            </g>
          );
        })}
      </svg>
      <div className="mt-2 grid" style={{ gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))` }}>
        {data.map((d) => (
          <div key={d.label} className="px-0.5 text-center">
            <div className="num text-[0.74rem] font-bold text-ink">{format(d.value)}</div>
            <div className="truncate text-[0.7rem] text-muted" title={d.label}>{d.label}</div>
          </div>
        ))}
      </div>
    </figure>
  );
}

export function HBar({ items, format = (v: number) => v.toLocaleString('ko-KR'), max: maxIn }: { items: { label: ReactNode; value: number; tone?: BarDatum['tone']; right?: ReactNode }[]; format?: (v: number) => string; max?: number }) {
  const max = maxIn ?? Math.max(1, ...items.map((i) => i.value));
  const bg: Record<NonNullable<BarDatum['tone']>, string> = { primary: 'bg-primary', accent: 'bg-accent', warning: 'bg-warning', danger: 'bg-danger', success: 'bg-success', muted: 'bg-line' };
  return (
    <ul className="flex flex-col gap-2.5">
      {items.map((it, i) => (
        <li key={i}>
          {/* when the name and the value do not fit on one line (phones), the value wraps under the name
              instead of cutting the name to a few letters */}
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[0.82rem]">
            <span className="min-w-0 max-w-full truncate text-ink-2">{it.label}</span>
            <span className="num ml-auto shrink-0 font-medium text-ink">{it.right ?? format(it.value)}</span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-line/60">
            <div className={cx('h-full origin-left animate-growx rounded-full', bg[it.tone ?? 'primary'])} style={{ width: `${Math.max(1.5, (it.value / max) * 100)}%`, animationDelay: `${Math.min(i, 6) * 50}ms` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Sparkline({ values, className, tone = 'primary', ariaLabel }: { values: number[]; className?: string; tone?: 'primary' | 'accent' | 'warning'; ariaLabel: string }) {
  if (values.length < 2) return <div className={cx('h-10', className)} aria-label={ariaLabel} />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${30 - ((v - min) / Math.max(1e-9, max - min)) * 26 - 2}`).join(' ');
  const stroke = { primary: 'stroke-primary', accent: 'stroke-accent', warning: 'stroke-warning' }[tone];
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className={cx('h-10 w-full', className)} role="img" aria-label={ariaLabel}>
      <polyline points={pts} fill="none" strokeWidth={1.6} vectorEffect="non-scaling-stroke" className={stroke} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function StackedBar({ parts, ariaLabel }: { parts: { label: string; value: number; className: string }[]; ariaLabel: string }) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  return (
    <div aria-label={ariaLabel} role="img">
      <div className="flex h-3.5 w-full overflow-hidden rounded-full bg-line/60">
        {parts.map((p) => (
          <div key={p.label} className={cx('h-full origin-left animate-growx', p.className)} style={{ width: `${(p.value / total) * 100}%` }} title={`${p.label} ${Math.round((p.value / total) * 100)}%`} />
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        {parts.map((p) => (
          <span key={p.label} className="inline-flex items-center gap-1.5 text-[0.76rem] text-ink-2">
            <span className={cx('h-2.5 w-2.5 rounded-sm', p.className)} />
            {p.label} <span className="num text-muted">{Math.round((p.value / total) * 100)}%</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function Ring({ value, size = 64, label }: { value: number; size?: number; label: string }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value));
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={`${label} ${Math.round(v)}%`}>
      <circle cx="32" cy="32" r={r} className="stroke-line" strokeWidth="7" fill="none" />
      <circle cx="32" cy="32" r={r} className="stroke-primary transition-all duration-700" strokeWidth="7" fill="none" strokeDasharray={`${(v / 100) * c} ${c}`} strokeLinecap="round" transform="rotate(-90 32 32)" />
      <text x="32" y="36" textAnchor="middle" className="fill-ink text-[13px] font-bold">{Math.round(v)}%</text>
    </svg>
  );
}
