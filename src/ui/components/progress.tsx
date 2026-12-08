'use client';

import { Check, CheckCircle2, CircleDot } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from './ui';

export interface ProgressStep {
  key: string;
  label: string;
}

/**
 * One progress display for every width (v5.3 UX): PC/tablet show every step in a row that wraps
 * instead of being cut; phones get "단계 n/N · 지금: …" with a segmented bar and the full step list
 * as one wrapped line — same information, nothing hidden by the screen size.
 * Done / current / later are told apart by icon + text, not by colour alone.
 */
export function ProgressSteps({ steps, current, done, label, testId, terminal }: {
  steps: ProgressStep[];
  /** index of the step in progress (−1 = not started) */
  current: number;
  /** every step finished */
  done?: boolean;
  label: string;
  testId?: string;
  /** shown instead of the steps when the flow stopped (e.g. 취소) */
  terminal?: ReactNode;
}) {
  if (terminal) return <div className="mb-4 rounded-2xl border border-line bg-raised p-4 text-[0.9rem] text-ink-2" data-testid={testId}>{terminal}</div>;
  const n = steps.length;
  const pos = done ? n : Math.max(0, Math.min(current + 1, n));
  const nowLabel = done ? '모두 완료' : current < 0 ? '시작 전' : steps[current]?.label;
  return (
    <div className="mb-5 mt-2" data-testid={testId}>
      <div className="rounded-2xl border border-line bg-raised p-3.5 sm:hidden" data-testid={testId ? `${testId}-compact` : undefined}>
        <div className="flex items-baseline justify-between gap-2">
          <div className="text-[0.95rem] font-bold">{done ? '모두 완료' : `지금: ${nowLabel}`}</div>
          <div className="num shrink-0 text-[0.8rem] text-muted">{label} {pos}/{n}</div>
        </div>
        <div className="mt-2 flex gap-1" aria-hidden>
          {steps.map((s, i) => (
            <span key={s.key} className={cx('h-1.5 flex-1 rounded-full', done || i < current ? 'bg-success' : i === current ? 'bg-primary' : 'bg-line')} />
          ))}
        </div>
        <p className="mt-2 text-[0.76rem] leading-relaxed text-ink-2">
          {steps.map((s, i) => (
            <span key={s.key} className="whitespace-nowrap">
              {i > 0 && <span className="px-1 text-muted">→</span>}
              <span className={cx(i === current && !done && 'font-bold text-ink')}>{s.label}{done || i < current ? <Check className="ml-0.5 inline h-3.5 w-3.5 align-[-2px] text-success" aria-label="완료" /> : i === current ? ' (지금)' : ''}</span>
            </span>
          ))}
        </p>
      </div>
      <ol className="hidden flex-wrap gap-2 sm:flex" aria-label={label}>
        {steps.map((s, i) => {
          const isDone = done || i < current;
          const cur = i === current && !done;
          return (
            <li key={s.key} aria-current={cur ? 'step' : undefined} className={cx('flex min-w-[110px] flex-1 items-center gap-2 whitespace-nowrap rounded-xl border px-3 py-2.5 text-[0.84rem]', isDone ? 'border-success/30 bg-success/5' : cur ? 'border-primary bg-primary/5 font-bold' : 'border-line bg-raised text-muted')}>
              {isDone ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-label="완료" /> : cur ? <CircleDot className="h-4 w-4 shrink-0 text-primary" aria-label="진행 중" /> : <span className="h-4 w-4 shrink-0 rounded-full border border-line" aria-label="예정" />}
              {s.label}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** "다음 할 일" line under a header: what moves this record forward, and who does it. */
export function NextStep({ title, children, action, testId }: { title: string; children?: ReactNode; action?: ReactNode; testId?: string }) {
  return (
    <div className="mb-5 flex flex-col gap-2 rounded-2xl bg-primary/[0.06] p-4 ring-1 ring-primary/15 sm:flex-row sm:items-center sm:justify-between" data-testid={testId}>
      <div className="min-w-0">
        <div className="text-[0.74rem] font-bold text-primary">다음 할 일</div>
        <div className="text-[0.95rem] font-bold">{title}</div>
        {children && <div className="text-[0.8rem] text-ink-2">{children}</div>}
      </div>
      {action && <div className="flex shrink-0 flex-wrap gap-2">{action}</div>}
    </div>
  );
}
