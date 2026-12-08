'use client';

import { useRouter } from 'next/navigation';
import { ArrowRight, ChevronRight } from 'lucide-react';
import { useTenant } from '../../data/TenantProvider';
import { Badge, Button, Card, DemoBadge, PageHeader } from '../../components/ui';
import { WHY_AX } from '@/config/whyAx';
import { FactoryLineArt, LabArt } from '../../visuals';
import { useAxHref } from '../common';

function StoryVisual({ phase }: { phase: 'current' | 'improved' | 'growth' }) {
  const label = { current: '현재 — 정보가 끊기는 지점', improved: '개선 — 한 번 입력, 자동 연결', growth: '확장 — 데이터가 자산이 됨' }[phase];
  return (
    <div className="relative overflow-hidden rounded-2xl border border-line bg-raised p-4">
      <Badge tone={phase === 'current' ? 'warning' : phase === 'improved' ? 'primary' : 'success'}>{label}</Badge>
      <svg viewBox="0 0 320 120" className="mt-3 w-full" role="img" aria-label={label}>
        {phase === 'current' && [0, 1, 2, 3].map((i) => (
          <g key={i}>
            <rect x={10 + i * 78} y={40} width={60} height={40} rx={10} fill="rgb(var(--soft))" stroke="rgb(var(--line))" />
            {i < 3 && <path d={`M${72 + i * 78} 60 h14`} stroke="rgb(var(--warning))" strokeWidth="3" strokeDasharray="3 5" />}
          </g>
        ))}
        {phase === 'improved' && (
          <>
            <rect x={10} y={50} width={300} height={20} rx={10} fill="rgb(var(--primary))" opacity=".15" />
            {[0, 1, 2, 3, 4].map((i) => <circle key={i} cx={30 + i * 65} cy={60} r={14} fill="rgb(var(--primary))" />)}
          </>
        )}
        {phase === 'growth' && [0, 1, 2, 3, 4, 5].map((i) => <rect key={i} x={20 + i * 48} y={100 - (i + 1) * 14} width={30} height={(i + 1) * 14} rx={6} fill="rgb(var(--accent))" opacity={0.4 + i * 0.1} />)}
      </svg>
      <span className="absolute bottom-2 right-3 text-[0.62rem] text-muted">시연용 일러스트</span>
    </div>
  );
}

export function WhyAxScreen() {
  const { profile } = useTenant();
  const router = useRouter();
  const href = useAxHref();
  const sections = WHY_AX[profile.slug] ?? [];
  return (
    <div className="mx-auto max-w-[1100px]">
      <PageHeader eyebrow="기획의도 · Why AX" title={`${profile.companyName} — 왜 이 AX를 만들었나요?`} badge={<DemoBadge label="제안·시연 샘플" />} desc="회사 현재 → 문제 → 바뀌는 방식 → 성장 구조 → 확장 순서로 설명합니다. 이 페이지의 내용은 제안 의도이며 달성된 성과가 아닙니다." />
      <div className="mb-8 grid gap-4 md:grid-cols-3">
        <StoryVisual phase="current" />
        <StoryVisual phase="improved" />
        <StoryVisual phase="growth" />
      </div>
      <div className="mb-8 overflow-hidden rounded-3xl border border-line bg-raised p-4">{profile.type === 'materials_rnd' ? <LabArt className="mx-auto max-h-64 w-full" /> : <FactoryLineArt className="w-full" steps={['입고', '계량', '배합', '충진', '검사', '포장', '출하']} />}</div>
      {/* a long story page: jump straight to a step (phones scroll ~8 screens otherwise) */}
      <nav aria-label="이 페이지의 순서" className="scrollbar-thin relative -mx-1 mb-5 flex gap-1.5 overflow-x-auto px-1 pb-1 md:flex-wrap md:overflow-visible" data-testid="why-toc">
        {sections.map((s) => (
          <a key={s.no} href={`#why-${s.no}`} className="press inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-raised px-3 text-[0.82rem] font-medium text-ink-2 hover:bg-soft">
            <span className="num text-[0.74rem] font-bold text-muted">{String(s.no).padStart(2, '0')}</span>{s.title}
          </a>
        ))}
      </nav>
      <ol className="space-y-5">
        {sections.map((s) => (
          <li key={s.no} id={`why-${s.no}`} className="scroll-mt-28">
            <Card className="p-5 md:p-6">
              <div className="flex items-start gap-4">
                <span className="num flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-shell text-[0.86rem] font-bold text-wordmark">{String(s.no).padStart(2, '0')}</span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-[1.15rem] font-bold">{s.title}</h2>
                  <p className="mt-1.5 text-[0.92rem] leading-relaxed text-ink-2">{s.body}</p>
                  {s.kind === 'flow' && s.items && (
                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      {s.items.map((x, i) => (
                        <span key={x} className="inline-flex items-center gap-1.5">
                          <span className="rounded-full bg-soft px-3 py-1 text-[0.82rem] font-medium">{x}</span>
                          {i < s.items!.length - 1 && <ChevronRight className="h-4 w-4 text-muted" />}
                        </span>
                      ))}
                    </div>
                  )}
                  {s.kind === 'cards' && s.items && <div className="mt-3 grid gap-2 sm:grid-cols-2">{s.items.map((x) => <div key={x} className="rounded-xl bg-canvas px-3 py-2.5 text-[0.86rem]">{x}</div>)}</div>}
                  {s.kind === 'timeline' && s.items && <ol className="mt-3 space-y-1.5">{s.items.map((x, i) => <li key={x} className="flex gap-2 text-[0.86rem]"><span className="num flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-soft text-[0.7rem] font-bold text-ink-2">{i + 1}</span>{x}</li>)}</ol>}
                  {s.kind === 'beforeAfter' && (
                    <div className="mt-3 grid gap-3 md:grid-cols-2">
                      <div className="rounded-xl border border-warning/30 bg-warning/5 p-3"><div className="mb-1 text-[0.8rem] font-bold text-warning">도입 전</div><ul className="list-disc space-y-0.5 pl-5 text-[0.86rem]">{s.before?.map((x) => <li key={x}>{x}</li>)}</ul></div>
                      <div className="rounded-xl border border-success/30 bg-success/5 p-3"><div className="mb-1 text-[0.8rem] font-bold text-success">AX 도입 후</div><ul className="list-disc space-y-0.5 pl-5 text-[0.86rem]">{s.after?.map((x) => <li key={x}>{x}</li>)}</ul></div>
                    </div>
                  )}
                  {s.company && <div className="mt-3 rounded-xl border border-ink/[0.14] bg-soft/60 px-3 py-2.5 text-[0.86rem]"><b>이 회사라면</b> · {s.company}</div>}
                </div>
              </div>
            </Card>
          </li>
        ))}
      </ol>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <Button size="lg" onClick={() => router.push(href(''))}>대시보드로 돌아가기 <ArrowRight className="h-4 w-4" /></Button>
        <Button size="lg" variant="secondary" onClick={() => router.push(href('guide'))}>시연 코스 보기</Button>
      </div>
    </div>
  );
}
