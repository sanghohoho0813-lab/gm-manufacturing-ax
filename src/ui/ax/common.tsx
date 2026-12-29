'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Calculator, ChevronDown, Info } from 'lucide-react';
import { useTenant } from '../data/TenantProvider';
import { statusLabel, type MachineName } from '@/domain/stateMachines';
import { Badge, cx, StatusPill, type Tone } from '../components/ui';
import { formatGrams } from '@/domain/money';

export function useNames() {
  const { ds } = useTenant();
  return {
    customer: (id: string | null | undefined) => (id && ds.customers[id]?.name) || '—',
    product: (id: string | null | undefined) => (id && ds.products[id]?.name) || '—',
    productCode: (id: string | null | undefined) => (id && ds.products[id]?.code) || '—',
    material: (id: string | null | undefined) => (id && ds.materials[id]?.name) || '—',
    member: (id: string | null | undefined) => (id && ds.members[id]?.name) || '—',
    formulation: (id: string | null | undefined) => (id && ds.formulations[id]?.code) || '—',
  };
}

const TONES: Record<string, Tone> = {
  submitted: 'warning', received: 'info', in_progress: 'info', answered: 'success', closed: 'neutral', rejected: 'danger', cancelled: 'neutral',
  draft: 'neutral', pending_approval: 'warning', approved: 'success', sent: 'info', accepted: 'success', declined: 'danger', expired: 'neutral', superseded: 'neutral',
  placed: 'warning', confirmed: 'info', in_production: 'primary', ready_to_ship: 'accent', partially_shipped: 'warning', shipped: 'info', delivered: 'success',
  planned: 'neutral', released: 'info', qc_hold: 'warning', completed: 'success',
  pending: 'warning', passed: 'success', failed: 'danger', dispositioned: 'neutral',
  prepared: 'warning', requested: 'warning', preparing: 'info', feedback_received: 'success', ordered: 'info',
  testing: 'warning', retired: 'neutral', result_entered: 'warning', reviewed: 'success',
  intake: 'warning', design: 'info', transferred: 'success', dropped: 'neutral',
  open: 'warning', done: 'success', exposed: 'info', adopted: 'primary', executed: 'success', result_recorded: 'success', dismissed: 'neutral', deferred: 'neutral',
};

export function Status({ machine, status }: { machine: MachineName; status: string }) {
  return <StatusPill tone={TONES[status] ?? 'neutral'} label={statusLabel(machine, status)} />;
}

export function AxLink({ to, children, className, testId }: { to: string; children: ReactNode; className?: string; testId?: string }) {
  const { base } = useTenant();
  return (
    <Link href={`${base}/ax${to.startsWith('/') ? to : `/${to}`}`} className={cx('text-primary hover:underline', className)} data-testid={testId}>
      {children}
    </Link>
  );
}

export function useAxHref() {
  const { base } = useTenant();
  // targets may be stored as "/ax/quality" (recommendations, also persisted in LIVE) or "quality" — never double "/ax"
  return (to: string) => {
    const path = to.replace(/^\/?ax(?=\/|\?|$)/, '').replace(/^\/?/, '/');
    return `${base}/ax${path === '/' ? '' : path}`;
  };
}

/** "계산 근거" — inputs, method and reasons for every recommendation / computed value. */
export function Explain({ title = '계산 근거', method, inputs, reasons, children, defaultOpen = false }: { title?: string; method?: 'RULE' | 'OPTIMIZATION' | 'STATISTICAL' | 'ARITHMETIC'; inputs?: Record<string, ReactNode>; reasons?: string[]; children?: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const methodLabel = { RULE: '규칙 기반 판단', OPTIMIZATION: '일정·부하 최적화 계산', STATISTICAL: '통계(표본 수 병기)', ARITHMETIC: '산술 계산' } as const;
  return (
    <div className="rounded-xl border border-line bg-canvas/60">
      <button className="press flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-[0.82rem] font-medium text-ink-2" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="inline-flex items-center gap-1.5">
          <Calculator className="h-4 w-4 text-primary" /> {title}
          {method && <Badge tone="neutral" className="ml-1">{methodLabel[method]}</Badge>}
        </span>
        <ChevronDown className={cx('h-4 w-4 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="animate-fade-up border-t border-line px-3.5 py-3 text-[0.8rem] text-ink-2">
          {inputs && (
            <dl className="mb-2 grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-x-4 gap-y-1">
              {Object.entries(inputs).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-2 border-b border-line/70 py-1">
                  <dt className="text-muted">{k}</dt>
                  <dd className="num font-medium text-ink">{v}</dd>
                </div>
              ))}
            </dl>
          )}
          {reasons && (
            <ul className="list-disc space-y-0.5 pl-5">
              {reasons.map((r, i) => <li key={i}>{r}</li>)}
            </ul>
          )}
          {children}
        </div>
      )}
    </div>
  );
}


export function DemoNote({ children }: { children: ReactNode }) {
  const { mode } = useTenant();
  if (mode === 'LIVE') return null;
  return (
    <p className="flex items-start gap-1.5 text-[0.74rem] text-muted">
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" /> <span>{children}</span>
    </p>
  );
}

export function qtyText(qty: number, unit: 'kg' | 'ea'): string {
  return unit === 'kg' ? formatGrams(qty) : `${qty.toLocaleString('ko-KR')}개`;
}
