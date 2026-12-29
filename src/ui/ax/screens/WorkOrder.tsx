'use client';

import { recordStep } from '@/domain/engines/quality';
import { CONDITION_META, conditionLabel } from '@/domain/conditions';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, ChevronDown, ShieldCheck } from 'lucide-react';
import { useSimple } from '../../shell/ViewMode';
import { useCommand, useTenant } from '../../data/TenantProvider';
import { Badge, Button, Card, CardHeader, ErrorBox, Field, Input, KeyValue, Notice, NumberStepper, PageHeader, Textarea, cx } from '../../components/ui';
import { Modal, useToast } from '../../components/overlay';
import { AxLink, Status, qtyText, useAxHref, useNames } from '../common';
import { executableSteps } from '@/domain/engines/scheduling';
import { formatDateTime, formatLocalDate } from '@/domain/calendar';
import { useDraft } from '../../hooks/useDraft';
import { ProgressSteps } from '../../components/progress';

const CAUSES = ['기포 혼입', '충진량 편차', '점도 이상', '이물 혼입', '외관 불량', '기타'];
const COND_LABEL: Record<string, string> = Object.fromEntries(Object.keys(CONDITION_META).map((k) => [k, conditionLabel(k)]));

export function WorkOrderScreen({ id }: { id: string }) {
  const { ds, canRun, can } = useTenant();
  const names = useNames();
  const router = useRouter();
  const href = useAxHref();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const wo = ds.workOrders[id];
  const steps = executableSteps(ds);
  const step = wo ? steps[wo.currentStepIndex] : undefined;
  const records = useMemo(() => Object.values(ds.stepRecords).filter((r) => r.workOrderId === id).sort((a, b) => a.finishedAt.localeCompare(b.finishedAt)), [ds.stepRecords, id]);
  const valid = records.filter((r) => !r.correctedById);
  const last = valid[valid.length - 1];
  const lostAtQc = Object.values(ds.inspections).filter((i) => i.workOrderId === id && i.disposition === 'scrap').reduce((s, i) => s + i.dispositionQty, 0);
  const inputQty = wo ? (last ? last.goodQty - (step?.kind === 'packing' ? lostAtQc : 0) : wo.qty) : 0;
  const draft = useDraft(`wo:${id}:${step?.id ?? 'none'}:${wo?.version ?? 0}`, { good: inputQty, defect: 0, cause: '', conditions: {} as Record<string, string>, note: '' });
  const [correct, setCorrect] = useState<{ id: string; good: number; reason: string } | null>(null);
  const [cancel, setCancel] = useState<string | null>(null);
  const simple = useSimple();
  const [showDetail, setShowDetail] = useState(false);
  if (!wo) return <Notice tone="warning" title="작업지시를 찾을 수 없습니다." />;
  const f = ds.formulations[wo.formulationId];
  const inspection = Object.values(ds.inspections).filter((i) => i.workOrderId === wo.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const v = draft.value;
  const good = Math.min(v.good, inputQty);
  const defect = inputQty - good;
  const ev = { [wo.id]: wo.version };

  async function submitStep() {
    if (!step) return;
    const conditions: Record<string, number> = {};
    for (const k of step.conditionKeys) if (v.conditions[k] !== undefined && v.conditions[k] !== '') conditions[k] = Number(v.conditions[k]);
    const r = await run('workOrder.recordStep', { workOrderId: wo.id, stepId: step.id, goodQty: good, defectQty: defect, defectCause: defect > 0 ? v.cause : null, conditions, note: v.note }, { expectedVersions: ev });
    if (r.ok) {
      draft.clear();
      toast(`${step.name} 실적을 저장했습니다.`);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow={<AxLink to="planning?tab=workorders">← 작업지시 목록</AxLink>}
        title={`${wo.code} · ${names.product(wo.productId)}`}
        badge={<Status machine="workOrder" status={wo.status} />}
        desc={`LOT ${wo.lotNo || '작업 시작 시 배정'} · ${wo.qty.toLocaleString('ko-KR')}개 · 착수 ${formatLocalDate(wo.plannedStart)}${wo.reworkCount ? ` · 재작업 ${wo.reworkCount}회` : ''}`}
        mobileBar
        actions={
          <>
            {wo.status === 'planned' && canRun('workOrder.release') && <Button size="lg" loading={pending} onClick={() => run('workOrder.release', { workOrderId: wo.id }, { expectedVersions: ev }).then((r) => r.ok && toast('원재료를 확보하고 작업을 시작했습니다.'))} data-testid="wo-release">작업 시작(자재 확보)</Button>}
          </>
        }
      />
      <ErrorBox error={error} onDismiss={clearError} />
      {error?.code === 'MATERIAL_SHORTAGE' && <div className="mt-2"><Button size="sm" variant="secondary" onClick={() => router.push(href('inventory'))}>원재료·발주 화면으로 이동</Button></div>}

      {/* stepper — 간편하게 보기: one clear line (current step / total) */}
      {simple && (
        <div className="mb-4 mt-2 rounded-2xl border border-line bg-raised p-4" data-testid="simple-progress">
          <div className="text-[0.86rem] text-ink-2">공정 진행 {wo.status === 'completed' ? steps.length : wo.status === 'planned' ? 0 : Math.min(wo.currentStepIndex + 1, steps.length)}/{steps.length}</div>
          <div className="mt-0.5 text-[1.25rem] font-bold">{wo.status === 'completed' ? '생산 완료' : wo.status === 'planned' ? '작업 시작 전' : wo.status === 'qc_hold' ? '품질검사 대기' : `지금: ${step?.name ?? '-'}`}</div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-line"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.round(((wo.status === 'completed' ? steps.length : wo.currentStepIndex) / Math.max(1, steps.length)) * 100)}%` }} /></div>
        </div>
      )}
      {!simple && (
        <ProgressSteps
          steps={
            // B-12: a work order finished under an earlier process layout keeps showing the steps it really went through
            wo.status === 'completed' && valid.some((r) => !steps.some((st) => st.id === r.stepId))
              ? [...new Map(valid.map((r) => [r.stepId, r.stepName])).entries()].map(([key, label]) => ({ key, label }))
              : steps.map((s) => ({ key: s.id, label: s.name }))
          }
          current={wo.status === 'planned' ? -1 : wo.currentStepIndex}
          done={wo.status === 'completed'}
          label="공정 진행"
          testId="wo-progress"
          terminal={wo.status === 'cancelled' ? <>취소된 작업지시입니다{wo.cancelReason ? ` — ${wo.cancelReason}` : ''}.</> : undefined}
        />
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2">
          {wo.status === 'qc_hold' ? (
            <Card className="p-5">
              <div className="flex items-start gap-3">
                <ShieldCheck className="h-6 w-6 text-g-ax" />
                <div className="flex-1">
                  <div className="text-[1.05rem] font-bold">품질검사 단계</div>
                  <p className="text-[0.86rem] text-ink-2">{inspection?.status === 'failed' ? '불합격 — 품질 담당이 재작업/폐기/특채를 결정해야 합니다.' : '검사 결과가 입력되면 포장 공정으로 넘어갑니다.'}</p>
                  {inspection && (canRun('inspection.record') || canRun('inspection.disposition') ? <Button className="mt-3" onClick={() => router.push(href(`quality?inspection=${inspection.id}`))} data-testid="wo-to-qc">품질검사 화면으로</Button> : <p className="mt-2 text-[0.8rem] text-muted">검사 판정은 품질 담당 권한입니다. 품질 담당자에게 업무가 전달되어 있습니다.</p>)}
                </div>
              </div>
            </Card>
          ) : ['released', 'in_progress'].includes(wo.status) && step && canRun('workOrder.recordStep') ? (
            <Card className="p-5" data-testid="step-form">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[0.78rem] font-bold text-primary">지금 공정</div>
                  <div className="text-[1.3rem] font-bold">{step.name}</div>
                </div>
                <div className="text-right">
                  <div className="text-[0.76rem] text-muted">투입 수량</div>
                  <div className="num text-[1.4rem] font-bold">{inputQty.toLocaleString('ko-KR')}개</div>
                </div>
              </div>
              {draft.restored && <p className="mt-2 rounded-lg bg-info/5 px-3 py-1.5 text-[0.78rem] text-info">임시 보관된 입력을 불러왔습니다.</p>}
              {step.kind === 'material_issue' && (
                <Notice tone="info" title="이 공정을 저장하면 원재료가 LOT 선입선출로 출고 처리됩니다.">예약된 수량이 실제 출고로 바뀌고, 사용한 원료 LOT가 제품 LOT에 연결됩니다.</Notice>
              )}
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <Field label="양품 수량" htmlFor="good"><NumberStepper id="good" label="양품 수량" value={good} onChange={(n) => draft.set((p) => ({ ...p, good: n }))} max={inputQty} step={Math.max(1, Math.round(inputQty / 100))} /></Field>
                <Field label="불량 수량(자동 계산)"><div className="num flex h-12 items-center rounded-xl border border-line bg-canvas px-3.5 text-[1.15rem] font-bold">{defect.toLocaleString('ko-KR')}개</div></Field>
              </div>
              {defect > 0 && (
                <div className="mt-4">
                  <div className="mb-1.5 text-[0.86rem] font-medium">불량 원인</div>
                  <div className="flex flex-wrap gap-2">
                    {CAUSES.map((c) => (
                      <button key={c} onClick={() => draft.set((p) => ({ ...p, cause: c }))} className={cx('press h-11 rounded-xl border px-3.5 text-[0.86rem]', v.cause === c ? 'border-primary bg-primary/10 font-bold text-primary' : 'border-line bg-raised')}>{c}</button>
                    ))}
                  </div>
                </div>
              )}
              {step.conditionKeys.length > 0 && (
                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  {step.conditionKeys.map((k) => {
                    const meta = CONDITION_META[k];
                    const raw = v.conditions[k] ?? '';
                    const n = raw === '' ? null : Number(raw);
                    const bad = raw !== '' && (!Number.isFinite(n) || (meta && (n! < meta.min || n! > meta.max)));
                    return (
                      <Field key={k} label={COND_LABEL[k] ?? k} htmlFor={`c-${k}`} hint={meta ? `${meta.min}~${meta.max}${meta.unit} · 품질 편차 분석에 쓰입니다` : '품질 편차 분석에 쓰입니다'}>
                        <Input id={`c-${k}`} inputMode="decimal" aria-invalid={bad || undefined} value={raw} onChange={(e) => { const t = e.target.value.replace(',', '.'); if (/^-?\d*(?:\.\d*)?$/.test(t)) draft.set((p) => ({ ...p, conditions: { ...p.conditions, [k]: t } })); }} className={cx('num', bad && 'border-danger')} data-testid={`cond-${k}`} />
                        {bad && <span className="mt-0.5 block text-[0.74rem] text-danger">{meta ? `${meta.min}~${meta.max}${meta.unit} 범위로 입력해 주세요` : '숫자를 입력해 주세요'}</span>}
                      </Field>
                    );
                  })}
                </div>
              )}
              <div className="mt-4"><Field label="메모" htmlFor="note"><Textarea id="note" value={v.note} onChange={(e) => draft.set((p) => ({ ...p, note: e.target.value }))} placeholder="특이사항(선택)" /></Field></div>
              {error && <div className="mt-4"><ErrorBox error={error} onDismiss={clearError} /></div>}
              {defect > 0 && !v.cause && <p className="mt-3 text-[0.82rem] text-warning" role="status">불량 {defect.toLocaleString('ko-KR')}개의 원인을 선택해 주세요(모르면 ‘기타’ 선택).</p>}
              <Button size="lg" className="mt-5 w-full" loading={pending} disabled={defect > 0 && !v.cause} onClick={submitStep} icon={<Check className="h-5 w-5" />} data-testid="step-submit">{step.name} 완료 저장</Button>
            </Card>
          ) : wo.status === 'completed' ? (
            <Notice tone="success" title={`생산 완료 · 양품 ${wo.goodQty.toLocaleString('ko-KR')}개`}>완제품 재고(LOT {wo.lotNo})로 입고되었습니다. 주문 화면에서 출하를 준비하세요.</Notice>
          ) : wo.status === 'planned' ? (
            <Notice tone="info" title="작업 시작 전입니다">‘작업 시작’을 누르면 필요한 원재료를 확보(예약)합니다. 부족하면 어떤 원료가 얼마나 부족한지 알려 드립니다.</Notice>
          ) : (
            <Notice tone="warning" title={wo.cancelReason ? `취소됨: ${wo.cancelReason}` : '이 역할로는 공정 실적을 입력할 수 없습니다.'} />
          )}

          {simple && (
            <button type="button" onClick={() => setShowDetail((v) => !v)} aria-expanded={showDetail} className="press mt-5 flex w-full items-center justify-between rounded-2xl border border-line bg-raised px-5 py-4 text-left text-[0.95rem] font-semibold" data-testid="simple-more">
              {showDetail ? '작업 상세 접기' : `작업 상세 보기 (실적 기록 ${records.length}건·주문·자재 추적)`}
              <ChevronDown className={cx('h-5 w-5 text-muted transition-transform', showDetail && 'rotate-180')} aria-hidden />
            </button>
          )}
          <Card className="mt-5" hidden={simple && !showDetail}>
            <CardHeader title="공정 실적 기록" sub="정정은 원본을 지우지 않고 대체 기록을 남깁니다" />
            <ul className="divide-y divide-line px-5 pb-4 pt-2">
              {records.length === 0 && <li className="py-2 text-[0.84rem] text-muted">아직 기록이 없습니다.</li>}
              {records.map((r) => (
                <li key={r.id} className={cx('flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between', r.correctedById && 'text-muted line-through')}>
                  <div className="text-[0.86rem]">
                    <b>{r.stepName}</b> {r.isRework && <Badge tone="warning">재작업</Badge>} {r.isCorrection && <Badge tone="info">정정 기록</Badge>}
                    <div className="text-[0.76rem] text-muted">{formatDateTime(r.finishedAt)} · {names.member(r.operatorId)} {Object.entries(r.conditions).map(([k, x]) => ` · ${COND_LABEL[k]?.split('(')[0] ?? k} ${x}`).join('')}</div>
                  </div>
                  <div className="flex items-center gap-2 text-[0.84rem]">
                    <span className="num">양품 {r.goodQty.toLocaleString('ko-KR')} / 불량 {r.defectQty.toLocaleString('ko-KR')}{r.defectCause && ` (${r.defectCause})`}</span>
                    {!r.correctedById && canRun('workOrder.correctStep') && recordStep(ds, r)?.kind === 'process' && <Button size="sm" variant="ghost" className="min-h-[44px]" onClick={() => setCorrect({ id: r.id, good: r.goodQty, reason: '' })}>정정</Button>}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <div className="space-y-5" hidden={simple && !showDetail}>
          <Card>
            <CardHeader title="주문 배정" />
            <ul className="px-5 pb-4 pt-2 text-[0.86rem]">
              {wo.allocations.map((a) => <li key={a.orderId} className="flex justify-between py-1"><AxLink to={`orders/${a.orderId}`}>{ds.orders[a.orderId]?.code}</AxLink><span className="num">{a.qty.toLocaleString('ko-KR')}개 · {names.customer(ds.orders[a.orderId]?.customerId)}</span></li>)}
            </ul>
          </Card>
          <Card>
            <CardHeader title="배합·자재 추적" sub="승인된 배합만 생산 가능" />
            <div className="px-5 pb-5 pt-3">
              <KeyValue cols={1} items={[{ k: '배합(구성표)', v: f ? `${f.code}` : '—' }, { k: '승인 상태', v: f ? <Status machine="formulation" status={f.status} /> : '—' }]} />
              {can('formulaLines.read') && wo.consumedLots.length > 0 && (
                <ul className="mt-3 max-h-60 space-y-1 overflow-auto text-[0.78rem]">
                  {wo.consumedLots.map((c, i) => {
                    const m = ds.materials[c.materialId];
                    return <li key={i} className="flex justify-between gap-2"><span className="truncate text-ink-2">{m?.name} · {c.lotNo}</span><span className="num">{m ? qtyText(c.qty, m.unit) : c.qty}</span></li>;
                  })}
                </ul>
              )}
            </div>
          </Card>
        </div>
      </div>
      {/* destructive action: at the end of the page (PC and phone alike), never the first button under the title */}
      {!['completed', 'cancelled'].includes(wo.status) && canRun('workOrder.cancel') && (
        <div className="mt-6 flex flex-col gap-2 rounded-2xl border border-dashed border-line p-4 sm:flex-row sm:items-center sm:justify-between" data-testid="wo-manage">
          <p className="text-[0.82rem] text-ink-2">작업을 멈춰야 하나요? 취소하면 예약된 원재료가 해제됩니다(사유 필수).</p>
          <Button size="sm" variant="ghost" onClick={() => setCancel('')} data-testid="wo-cancel">작업지시 취소</Button>
        </div>
      )}
      <Modal open={!!correct} onClose={() => setCorrect(null)} title="공정 실적 정정" size="sm" footer={<><Button variant="secondary" onClick={() => setCorrect(null)}>취소</Button><Button disabled={!correct || correct.reason.trim().length < 2} loading={pending} onClick={async () => { if (!correct) return; const r = await run('workOrder.correctStep', { stepRecordId: correct.id, goodQty: correct.good, reason: correct.reason }); if (r.ok) { setCorrect(null); toast('정정 기록을 남겼습니다.'); } }}>정정 저장</Button></>}>
        {correct && (
          <div className="space-y-3">
            <Field label="올바른 양품 수량"><NumberStepper label="양품" value={correct.good} onChange={(n) => setCorrect({ ...correct, good: n })} /></Field>
            <Field label="정정 사유" required><Textarea value={correct.reason} onChange={(e) => setCorrect({ ...correct, reason: e.target.value })} /></Field>
          </div>
        )}
      </Modal>
      <Modal open={cancel !== null} onClose={() => setCancel(null)} title="작업지시 취소" size="sm" footer={<><Button variant="secondary" onClick={() => setCancel(null)}>닫기</Button><Button variant="danger" disabled={(cancel ?? '').trim().length < 2} loading={pending} onClick={async () => { const r = await run('workOrder.cancel', { workOrderId: wo.id, reason: cancel }); if (r.ok) { setCancel(null); toast('작업지시를 취소하고 예약 원재료를 해제했습니다.'); } }}>취소 확정</Button></>}>
        <Field label="취소 사유" required><Textarea value={cancel ?? ''} onChange={(e) => setCancel(e.target.value)} /></Field>
      </Modal>
    </div>
  );
}
