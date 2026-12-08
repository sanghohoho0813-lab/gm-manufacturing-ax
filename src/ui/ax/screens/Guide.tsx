'use client';

import { useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { CheckCircle2, Circle, Play, Presentation, RotateCcw } from 'lucide-react';
import { useTenant } from '../../data/TenantProvider';
import { Badge, Button, Card, CardHeader, DecimalInput, Field, Notice, PageHeader, Section, Tabs } from '../../components/ui';
import { Modal, useToast } from '../../components/overlay';
import { COURSES } from '@/config/demoCourse';
import { BEFORE_AFTER, METHOD_MATRIX, STAKEHOLDER } from '@/config/salesContent';
import { DEFAULT_ROI_ASSUMPTIONS, DEFAULT_ROI_INPUTS, simulateRoi, type RoiAssumptions, type RoiInputs } from '@/domain/roi';
import { formatKRWCompact } from '@/domain/money';
import { startCourse } from '../../guide/CourseRunner';
import { startTour } from '../../guide/Tour';
import { useAxHref } from '../common';
import { useFollowUrlTab } from '../../shell/hooks';

const TAB_KEYS = ['course', 'loop', 'beforeafter', 'principles', 'roi', 'value', 'reset'] as const;
type TabKey = (typeof TAB_KEYS)[number];

const INPUT_LABEL: Record<keyof RoiInputs, [string, string]> = {
  annualRevenue: ['연매출', '원'],
  materialCostRatioPct: ['원재료비 비중', '%'],
  defectRatePct: ['불량·재작업률', '%'],
  inventoryValue: ['평균 재고금액', '원'],
  holdingCostPct: ['연 재고 보유비용률', '%'],
  monthlyQuotes: ['월 견적 건수', '건'],
  avgQuoteValue: ['평균 견적 금액', '원'],
  quoteWinRatePct: ['현재 견적 수주율', '%'],
  quoteHours: ['견적 1건 작성 시간', '시간'],
  hourlyCost: ['시간당 인건비', '원'],
  grossMarginPct: ['매출총이익률', '%'],
};
const ASSUME_LABEL: Record<keyof RoiAssumptions, string> = {
  materialSavingPct: '원재료비 절감률(%)',
  defectReductionPct: '불량 손실 감소율(%)',
  inventoryReductionPct: '재고 감축률(%)',
  winRateGainPctPoint: '수주율 증가(%p)',
  quoteTimeReductionPct: '견적 시간 단축률(%)',
};

export function GuideScreen() {
  const { ds, profile, reset, base, mode } = useTenant();
  const sp = useSearchParams();
  const router = useRouter();
  const href = useAxHref();
  const toast = useToast();
  const [tab, setTab] = useState<TabKey>(() => { const t = sp.get('tab'); return t && (TAB_KEYS as readonly string[]).includes(t) ? (t as TabKey) : 'course'; });
  useFollowUrlTab<TabKey>(sp.get('tab'), TAB_KEYS, 'course', tab, setTab);
  const [inputs, setInputs] = useState<RoiInputs>(profile.type === 'materials_rnd' ? { ...DEFAULT_ROI_INPUTS, annualRevenue: 25_000_000_000, inventoryValue: 6_000_000_000, monthlyQuotes: 60, avgQuoteValue: 30_000_000, materialCostRatioPct: 60 } : DEFAULT_ROI_INPUTS);
  const [assume, setAssume] = useState<RoiAssumptions>(DEFAULT_ROI_ASSUMPTIONS);
  const [confirmReset, setConfirmReset] = useState(false);
  const roi = useMemo(() => simulateRoi(inputs, assume), [inputs, assume]);
  const course = COURSES[profile.slug] ?? [];
  const actions = ds.proofEvents.filter((e) => e.source === 'demo_action');
  const has = (t: string) => actions.some((e) => e.eventType === t);
  const loop = [
    { t: 'request.submitted', label: '고객 포털에서 견적 요청', to: `${base}/portal/request/quote` },
    { t: 'request.received', label: 'AX 요청함에서 담당 접수', to: href('requests') },
    { t: 'quote.created', label: '견적 작성(원가·납기 자동 계산)', to: href('requests') },
    { t: 'quote.sent', label: '승인 후 고객에게 발송', to: href('requests?tab=quotes') },
    { t: 'quote.accepted', label: '고객이 포털에서 수락(발주)', to: `${base}/portal/my` },
    { t: 'order.confirmed', label: '주문 확정', to: href('requests?tab=orders') },
    { t: 'workOrder.released', label: '작업지시 생성·자재 확보', to: href('planning') },
    { t: 'workOrder.stepRecorded', label: '공정 실적 입력(모바일)', to: href('planning?tab=workorders') },
    { t: 'inspection.passed', label: '품질검사 합격·성적서 발행', to: href('quality') },
    { t: 'shipment.shipped', label: '출하·송장 등록', to: href('requests?tab=orders') },
    { t: 'shipment.delivered', label: '고객 수령 확인', to: `${base}/portal/my` },
    { t: 'order.closed', label: '주문 마감 → 실제원가 확인', to: href('costs') },
  ];
  return (
    <div>
      <PageHeader title="시연·도입 가이드" desc="경영컨설턴트가 제조기업 대표와 미팅할 때 3~5분 안에 핵심 가치를 보여주기 위한 도구입니다. 모든 시연은 실제 화면과 실제 계산으로 진행합니다." actions={<Button size="sm" variant="secondary" onClick={() => router.push(href('why'))}>기획의도(Why AX)</Button>} />
      <Tabs
        value={tab}
        onChange={(v) => { setTab(v); router.replace(href(`guide?tab=${v}`)); }}
        tabs={[
          { value: 'course', label: '시연 코스(3~5분)' },
          { value: 'loop', label: '전체 업무 체험' },
          { value: 'beforeafter', label: '도입 전·후' },
          { value: 'principles', label: '판단 원리' },
          { value: 'roi', label: '경제효과(가정)' },
          { value: 'value', label: '역할별 가치' },
          { value: 'reset', label: '투어·초기화' },
        ]}
      />
      {tab === 'course' && (
        <div className="grid gap-5 lg:grid-cols-3">
          <Card className="p-5">
            <Presentation className="h-8 w-8 text-primary" />
            <div className="mt-2 text-[1.1rem] font-bold">컨설턴트 시연 코스</div>
            <p className="mt-1 text-[0.86rem] text-ink-2">{course.length}단계 · 약 {Math.round(course.reduce((s, c) => s + c.seconds, 0) / 60)}분. 실제 화면을 자동으로 이동하며 화면마다 설명 문구(토크 트랙)를 보여줍니다.</p>
            <Button className="mt-4 w-full" size="lg" icon={<Play className="h-4 w-4" />} onClick={() => startCourse(profile.slug, (p) => router.push(p))} data-testid="start-course">시연 시작</Button>
          </Card>
          <div className="space-y-3 lg:col-span-2">
            {course.map((c, i) => (
              <Card key={c.path + i} className="p-4">
                <div className="flex items-start gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-[0.8rem] font-bold text-on-primary">{i + 1}</span>
                  <div className="min-w-0">
                    <div className="font-bold">{c.title} <span className="text-[0.74rem] font-normal text-muted">약 {c.seconds}초</span></div>
                    <p className="mt-0.5 text-[0.84rem] text-ink-2">{c.talk}</p>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}
      {tab === 'loop' && (
        <Section desc="고객 화면과 직원 화면을 오가며 한 건의 업무를 끝까지 처리해 보세요. 진행 표시는 실제 증거 기록이 생겼는지로 판단합니다.">
          <ol className="grid gap-2 md:grid-cols-2" data-testid="loop-steps">
            {loop.map((s, i) => (
              <li key={s.t}>
                <button onClick={() => router.push(s.to)} className="hover-lift press flex w-full items-center gap-3 rounded-xl border border-line bg-raised p-3.5 text-left">
                  {has(s.t) ? <CheckCircle2 className="h-5 w-5 shrink-0 text-success" /> : <Circle className="h-5 w-5 shrink-0 text-line" />}
                  <span className="text-[0.76rem] font-bold text-muted">{i + 1}</span>
                  <span className="text-[0.9rem] font-medium">{s.label}</span>
                  <Badge className="ml-auto" tone={s.to.includes('/portal') ? 'accent' : 'primary'}>{s.to.includes('/portal') ? '고객' : 'AX'}</Badge>
                </button>
              </li>
            ))}
          </ol>
        </Section>
      )}
      {tab === 'beforeafter' && (
        <div className="relative overflow-x-auto rounded-2xl border border-line bg-raised">
          <table className="w-full min-w-[760px] text-[0.86rem]">
            <thead className="bg-canvas/80 text-left text-[0.78rem] text-muted"><tr><th className="px-4 py-3">업무</th><th className="px-4">도입 전</th><th className="px-4">AX 도입 후</th><th className="px-4">담당</th></tr></thead>
            <tbody>
              {BEFORE_AFTER[profile.slug].map((r) => (
                <tr key={r.task} className="row-hover border-t border-line align-top">
                  <td className="px-4 py-3 font-bold">{r.task}</td>
                  <td className="px-4 py-3 text-ink-2">{r.before}</td>
                  <td className="px-4 py-3">{r.after}</td>
                  <td className="px-4 py-3"><Badge>{r.who}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {tab === 'principles' && (
        <Section desc="LLM(생성형 AI)을 억지로 쓰지 않고, 문제에 맞는 계산 방식을 선택했습니다. 모든 추천은 입력값·계산 근거와 함께 표시되고, 중요한 결정은 사람이 승인합니다.">
          <div className="relative overflow-x-auto rounded-2xl border border-line bg-raised">
            <table className="w-full min-w-[980px] text-[0.82rem]">
              <thead className="bg-canvas/80 text-left text-[0.76rem] text-muted"><tr>{['기능', '업무 질문', '입력', '방법', '출력', '왜 이 방법', '오류 비용', '승인'].map((h) => <th key={h} className="px-3 py-2.5">{h}</th>)}</tr></thead>
              <tbody>
                {[...METHOD_MATRIX.common, ...(profile.type === 'materials_rnd' ? METHOD_MATRIX.gm : [])].map((m) => (
                  <tr key={m.feature} className="border-t border-line align-top">
                    <td className="px-3 py-2.5 font-bold">{m.feature}</td><td className="px-3 py-2.5">{m.question}</td><td className="px-3 py-2.5 text-ink-2">{m.input}</td>
                    <td className="px-3 py-2.5"><Badge tone="primary">{{ RULE: '규칙', OPTIMIZATION: '최적화', STATISTICAL: '통계', HUMAN: '사람' }[m.method]}</Badge></td>
                    <td className="px-3 py-2.5">{m.output}</td><td className="px-3 py-2.5 text-ink-2">{m.why}</td>
                    <td className="px-3 py-2.5"><Badge tone={m.errorCost === 'HIGH' ? 'danger' : m.errorCost === 'MID' ? 'warning' : 'neutral'}>{m.errorCost}</Badge></td><td className="px-3 py-2.5">{m.approval}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[0.78rem] text-muted">보라색 AI 버튼은 AI가 맡을 역할이 정해진 위치입니다. 지금은 규칙 기반 엔진이 실제 데이터로 브리핑·초안을 만들고, 승인 후 같은 버튼에 서버 전용 LLM을 연결합니다(외부 AI API는 아직 연결하지 않음).</p>
        </Section>
      )}
      {tab === 'roi' && (
        <div className="grid gap-5 xl:grid-cols-3" data-testid="roi">
          <Card className="p-5">
            <div className="font-bold">회사 정보 입력</div>
            <p className="mb-3 text-[0.76rem] text-muted">대표님과 함께 실제 숫자를 넣어 보세요. 저장되지 않습니다.</p>
            <div className="space-y-2.5">
              {(Object.keys(INPUT_LABEL) as (keyof RoiInputs)[]).map((k) => (
                <Field key={k} label={`${INPUT_LABEL[k][0]} (${INPUT_LABEL[k][1]})`} htmlFor={`roi-${k}`}>
                  <DecimalInput id={`roi-${k}`} className="h-10 num text-[0.88rem]" value={inputs[k]} onValue={(n) => setInputs((s) => ({ ...s, [k]: n ?? 0 }))} data-testid={`roi-${k}`} />
                </Field>
              ))}
            </div>
          </Card>
          <Card className="p-5">
            <div className="font-bold">개선 가정(예시값 — 회사와 함께 조정)</div>
            <p className="mb-3 text-[0.76rem] text-muted">도입 효과가 아니라 ‘가정’입니다. 실증 후 실제 값으로 바꿉니다.</p>
            <div className="space-y-2.5">
              {(Object.keys(ASSUME_LABEL) as (keyof RoiAssumptions)[]).map((k) => (
                <Field key={k} label={ASSUME_LABEL[k]} htmlFor={`as-${k}`}>
                  <DecimalInput id={`as-${k}`} className="h-10 num text-[0.88rem]" value={assume[k]} onValue={(n) => setAssume((s) => ({ ...s, [k]: n ?? 0 }))} />
                </Field>
              ))}
            </div>
            {roi.warnings.map((w) => <p key={w} className="mt-2 text-[0.76rem] text-warning">{w}</p>)}
          </Card>
          <Card className="p-5">
            <Badge tone="warning">가정 기반 추정 · 실적 아님</Badge>
            <div className="mt-2 text-[0.84rem] text-muted">연간 예상 효과 범위(원가·이익 효과)</div>
            <div className="num text-[1.8rem] font-bold" data-testid="roi-total">{formatKRWCompact(roi.low)} ~ {formatKRWCompact(roi.high)}</div>
            <div className="mt-1 text-[0.8rem] text-ink-2">별도: 견적 작성 시간 약 {roi.hoursSaved.toLocaleString('ko-KR')}시간/년 절감(인건비 환산 {formatKRWCompact(roi.timeValue)} — 현금 절감이 아니라 다른 업무에 쓸 수 있는 시간)</div>
            <ul className="mt-4 space-y-3">
              {roi.levers.map((l) => (
                <li key={l.key} className="rounded-xl bg-canvas p-3">
                  <div className="flex items-baseline justify-between gap-2"><span className="text-[0.86rem] font-bold">{l.label}</span><span className="num text-[0.9rem] font-bold">{l.key === 'quotetime' ? `${formatKRWCompact(l.annualEffect)} (시간 환산)` : formatKRWCompact(l.annualEffect)}</span></div>
                  <div className="text-[0.74rem] text-muted">{l.formula}</div>
                  <div className="text-[0.74rem] text-ink-2">{l.basis}</div>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[0.74rem] text-muted">하한은 가정 효과의 50%만 실현되는 경우입니다. 실제 효과는 12주 실증에서 도입 전 기준값과 같은 공식으로 측정합니다.</p>
          </Card>
        </div>
      )}
      {tab === 'value' && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {STAKEHOLDER[profile.slug].map((s) => (
            <Card key={s.role} className="p-5">
              <div className="text-[1.05rem] font-bold">{s.role}</div>
              <ul className="mt-3 space-y-2">{s.value.map((v) => <li key={v} className="flex gap-2 text-[0.86rem]"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />{v}</li>)}</ul>
            </Card>
          ))}
        </div>
      )}
      {tab === 'reset' && (
        <div className="grid gap-5 md:grid-cols-2">
          <Card className="p-5">
            <CardHeader title="화면 안내(가이드 투어)" sub="실제 화면 위에서 4단계로 핵심 위치를 알려줍니다" />
            <Button className="mt-4" onClick={() => { router.push(href('')); setTimeout(startTour, 350); }} data-testid="guide-tour">가이드 투어 시작</Button>
          </Card>
          <Card className="p-5">
            <CardHeader title="시연 데이터 초기화" sub={`${profile.companyName} 시연 데이터만 처음 상태로 되돌립니다. 다른 기업 유형 데이터는 바뀌지 않습니다.`} />
            {mode === 'DEMO' && <Button className="mt-4" variant="danger" icon={<RotateCcw className="h-4 w-4" />} onClick={() => setConfirmReset(true)} data-testid="demo-reset">시연 데이터 초기화</Button>}
          </Card>
        </div>
      )}
      <Modal open={confirmReset} onClose={() => setConfirmReset(false)} title="시연 데이터 초기화" size="sm" footer={<><Button variant="secondary" onClick={() => setConfirmReset(false)}>취소</Button><Button variant="danger" onClick={() => { reset(); setConfirmReset(false); toast('시연 데이터를 초기화했습니다.'); }} data-testid="demo-reset-confirm">초기화</Button></>}>
        <Notice tone="warning" title="이 기업 유형의 시연 중 입력한 요청·견적·주문·실적이 모두 지워집니다">운영(LIVE) 데이터에는 이 기능이 없습니다.</Notice>
      </Modal>
    </div>
  );
}
