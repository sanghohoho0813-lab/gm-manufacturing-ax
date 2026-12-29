'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ArrowRight, CheckCircle2, ClipboardCopy, Info, Loader2, Sparkles, Wand2 } from 'lucide-react';
import { Drawer, useToast } from '../components/overlay';
import { Button, cx } from '../components/ui';
import { aiSpot, type AiSpotId } from '@/config/aiSpots';
import { briefingAsText, type Briefing } from '@/domain/ai/briefings';
import { aiAllowed, runAiAction, type AiRequest } from '@/domain/ai/actions';
import { useTenant } from '../data/TenantProvider';
import { outcomeOf, recordDemoAiCall } from '../data/aiAuditStore';
import { aiCallKindOf } from '@/domain/aiAudit';
import { api } from '../live/session';
import { formatDateTime } from '@/domain/calendar';
import { useAxHref } from './common';

/** An AI draft never overwrites what the user already typed: it is added below it. */
export function appendDraft(current: string, draft: string): string {
  const cur = current.trimEnd();
  if (!cur) return draft;
  if (cur.includes(draft.trim())) return current; // inserting the same draft twice does not duplicate it
  return `${cur}\n\n${draft}`;
}

/**
 * The AI button. It only appears at a defined AI spot (src/config/aiSpots.ts). Clicking it builds a
 * briefing from the screen's real, calculated data. Today: deterministic engine. After approval, the
 * same button will send the same evidence to a server-side LLM — the spot and the UI stay the same.
 */
export function AiButton({ spot, request, onInsert, insertLabel, size = 'md', className }: { spot: AiSpotId; request: AiRequest | (() => AiRequest); onInsert?: (text: string) => void; insertLabel?: string; size?: 'sm' | 'md'; className?: string }) {
  const def = aiSpot(spot);
  const { mode, engineDs, actor, ds } = useTenant();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [b, setB] = useState<Briefing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  // the button only exists where the registry allows this role (the dispatcher/server re-checks)
  if (!aiAllowed(spot, actor, ds)) return null;
  async function run() {
    const id = ++seq.current; // a newer click always wins: an older result never overwrites it
    setOpen(true);
    setBusy(true);
    setError(null);
    setB(null);
    const req = typeof request === 'function' ? request() : request;
    try {
      let result: Briefing;
      if (mode === 'LIVE') {
        // LIVE: computed on the server with full data; only the role-filtered briefing comes back
        const r = await api<{ briefing: Briefing }>('POST', 'ai', { tenant: ds.meta.slug, request: req });
        if (r.status !== 200 || !r.body.ok) throw new Error(r.body.error?.message ?? '브리핑을 만들지 못했습니다.');
        result = r.body.briefing;
      } else {
        // DEMO adapter: the same dispatcher over the browser's isolated demo data
        await new Promise((res) => setTimeout(res, 300));
        // B-16: the demo records each call like the server does (who, when, which function, quantity range)
        try {
          result = runAiAction(engineDs, actor, new Date().toISOString(), req);
        } catch (e) {
          recordDemoAiCall(actor, aiCallKindOf(req), req, outcomeOf(e));
          throw e;
        }
        recordDemoAiCall(actor, aiCallKindOf(req), req, 'ok');
      }
      if (id === seq.current) setB(result);
    } catch (e) {
      if (id === seq.current) setError(e instanceof Error && e.message ? e.message : '지금 데이터로 브리핑을 만들 수 없습니다. 화면을 새로고침한 뒤 다시 시도해 주세요.');
    } finally {
      if (id === seq.current) setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        onClick={run}
        className={cx(
          'press group inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-r from-ai to-ai-2 font-bold text-white shadow-[0_6px_18px_-6px_rgb(var(--ai)/0.65)] ring-1 ring-white/20 transition hover:brightness-110',
          size === 'sm' ? 'h-8 px-2.5 text-[0.76rem]' : 'h-10 px-3.5 text-[0.84rem]',
          className,
        )}
        data-testid={`ai-${spot}`}
        aria-label={`${def.label} 실행`}
      >
        <Sparkles className={cx('transition-transform group-hover:rotate-12', size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4')} />
        {def.label}
      </button>
      <Drawer open={open} onClose={() => setOpen(false)} title={<span className="inline-flex items-center gap-2"><span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-ai to-ai-2 text-white"><Sparkles className="h-4 w-4" /></span>{def.label}</span>} testId={`ai-panel-${spot}`}>
        <div className="space-y-4">
          {/* initial focus lands on the top of the panel (not the first action button), so the conclusion is in view on a phone */}
          <div data-autofocus tabIndex={-1} className="rounded-xl border border-ai/25 bg-ai/[0.06] p-3 text-[0.8rem] text-ink-2 outline-none">
            <div className="font-bold text-ai">AI의 역할 · {def.screen}</div>
            <p className="mt-0.5">{def.job}</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <span className="rounded-md bg-raised px-1.5 py-0.5 text-[0.7rem] font-bold text-ink-2 ring-1 ring-line">현재: 규칙 기반 엔진</span>
              <span className="rounded-md bg-raised px-1.5 py-0.5 text-[0.7rem] text-muted ring-1 ring-line">AI 연결 후: {def.next}</span>
            </div>
          </div>
          {busy && (
            <div className="flex items-center gap-2 py-8 text-[0.9rem] text-ai" role="status">
              <Loader2 className="h-5 w-5 animate-spin" /> 현재 데이터를 모아 정리하는 중…
            </div>
          )}
          {error && <p className="rounded-xl bg-danger/10 p-3 text-[0.86rem] text-danger">{error}</p>}
          {!busy && b && <BriefingView b={b} onInsert={onInsert} insertLabel={insertLabel} onClose={() => setOpen(false)} />}
          <p className="text-[0.72rem] text-muted">사람이 결정할 것: {def.humanDecides}. AI는 금액·계약·생산·안전에 관한 실행을 스스로 하지 않습니다. 호출은 누가·언제·어떤 기능으로 실행했는지 기록되어 대표·관리자가 볼 수 있습니다.</p>
        </div>
      </Drawer>
    </>
  );
}

function BriefingView({ b, onInsert, insertLabel, onClose }: { b: Briefing; onInsert?: (text: string) => void; insertLabel?: string; onClose: () => void }) {
  const router = useRouter();
  const href = useAxHref();
  const toast = useToast();
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('복사했습니다. 메신저·메일에 붙여 넣을 수 있습니다.');
    } catch {
      toast('복사할 수 없는 환경입니다. 내용을 직접 선택해 복사해 주세요.', 'danger');
    }
  };
  const icon = (t?: string) => (t === 'danger' || t === 'warning' ? <AlertTriangle className={cx('mt-0.5 h-4 w-4 shrink-0', t === 'danger' ? 'text-danger' : 'text-warning')} /> : t === 'success' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" /> : <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted" />);
  return (
    <div className="space-y-4" data-testid="ai-briefing">
      <div className="rounded-2xl bg-gradient-to-br from-ai/10 to-ai-2/5 p-4">
        <div className="text-[0.72rem] font-bold uppercase tracking-wide text-ai">결론</div>
        <p className="mt-1 text-[1.02rem] font-bold leading-snug text-ink" data-testid="ai-headline">{b.headline}</p>
      </div>
      <div>
        <div className="mb-1.5 text-[0.8rem] font-bold text-ink-2">근거</div>
        <ul className="space-y-2">{b.points.map((p, i) => <li key={i} className="flex gap-2 text-[0.86rem] leading-relaxed text-ink">{icon(p.tone)}<span>{p.text}</span></li>)}</ul>
      </div>
      {b.decisions.length > 0 && (
        <div>
          <div className="mb-1.5 text-[0.8rem] font-bold text-ink-2">담당자가 결정할 것</div>
          <ol className="space-y-1">{b.decisions.map((d, i) => <li key={d} className="flex gap-2 text-[0.86rem]"><span className="num flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-soft text-[0.7rem] font-bold">{i + 1}</span>{d}</li>)}</ol>
        </div>
      )}
      {b.draft && (
        <div className="rounded-xl border border-line bg-canvas p-3">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-[0.8rem] font-bold text-ink-2">{b.draft.label}<span className="text-[0.7rem] font-normal text-muted">수정 후 사용하세요</span></div>
          <pre className="whitespace-pre-wrap font-sans text-[0.84rem] leading-relaxed text-ink" data-testid="ai-draft">{b.draft.text}</pre>
          <div className="mt-2 flex flex-wrap gap-2">
            {onInsert && <Button size="sm" icon={<Wand2 className="h-4 w-4" />} onClick={() => { onInsert(b.draft!.text); toast('초안을 넣었습니다(이미 쓴 내용은 그대로 두고 아래에 추가). 확인한 뒤 저장·발송하세요.'); onClose(); }} data-testid="ai-insert">{insertLabel ?? '초안 넣기'}</Button>}
            <Button size="sm" variant="secondary" icon={<ClipboardCopy className="h-4 w-4" />} onClick={() => copy(b.draft!.text)}>초안 복사</Button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {b.actions.map((a) => <Button key={a.label + a.to} size="sm" variant="secondary" onClick={() => { onClose(); router.push(href(a.to)); }}>{a.label} <ArrowRight className="h-3.5 w-3.5" /></Button>)}
        <Button size="sm" variant="ghost" icon={<ClipboardCopy className="h-4 w-4" />} onClick={() => copy(briefingAsText(b))}>브리핑 복사</Button>
      </div>
      <details className="text-[0.76rem] text-muted">
        <summary className="cursor-pointer">사용한 데이터와 계산 방식</summary>
        <p className="mt-1">방식: {b.method}</p>
        <p>데이터: {b.basis.join(' · ')}</p>
        <p>생성: {formatDateTime(b.generatedAt)} (화면의 현재 데이터 기준, 저장되지 않음)</p>
      </details>
    </div>
  );
}
