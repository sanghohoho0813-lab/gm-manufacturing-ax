'use client';

import { seesQualityLoss } from '@/domain/permissions';
import { AiButton } from '../AiAssist';

import { formatRange } from '@/domain/engines/formulation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Search, ShieldCheck } from 'lucide-react';
import { useCommand, useTenant } from '../../data/TenantProvider';
import { Badge, Button, Card, CardHeader, ErrorBox, Field, Input, Notice, PageHeader, Select, Tabs, Textarea, cx } from '../../components/ui';
import { Modal, useToast } from '../../components/overlay';
import { BarChart, HBar } from '../../charts/charts';
import { AxLink, Explain, Status, useNames } from '../common';
import { conditionFocus, costOfPoorQuality, defectByProduct, defectByStep, defectPareto, firstPassYield, traceLot } from '@/domain/engines/quality';
import { executableSteps } from '@/domain/engines/scheduling';
import { addDays, toLocalDate } from '@/domain/calendar';
import { bpToPct, formatKRW } from '@/domain/money';
import type { Inspection } from '@/domain/types';
import { activeClaims } from '@/domain/claims';
import { ClaimsPanel } from '../ClaimsPanel';

export function QualityScreen() {
  const { ds, now, canRun, actor, engineDs: eds } = useTenant();
  const seesLoss = seesQualityLoss(actor.role);
  const names = useNames();
  const sp = useSearchParams();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const [tab, setTab] = useState<'inspect' | 'analysis' | 'trace' | 'claims'>(() => (sp.get('claim') || sp.get('tab') === 'claims' ? 'claims' : 'inspect'));
  const [active, setActive] = useState<Inspection | null>(null);
  const [measured, setMeasured] = useState<Record<string, string>>({});
  const [appearance, setAppearance] = useState(true);
  const [disp, setDisp] = useState<{ ins: Inspection; disposition: 'rework' | 'scrap' | 'concession'; qty: string; reason: string; step: string } | null>(null);
  const [lot, setLot] = useState('');
  const today = toLocalDate(now);
  const pending_ = Object.values(ds.inspections).filter((i) => i.status === 'pending' || i.status === 'failed').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const recent = Object.values(ds.inspections).filter((i) => i.inspectedAt).sort((a, b) => (b.inspectedAt ?? '').localeCompare(a.inspectedAt ?? '')).slice(0, 12);
  const mayRecord = canRun('inspection.record');
  const mayDispose = canRun('inspection.disposition');
  // the deep link opens its inspection ONCE per id — later data changes must not re-open a dialog for another LOT
  const handled = useRef<string | null>(null);
  useEffect(() => {
    const id = sp.get('inspection');
    if (!id || handled.current === id || !ds.inspections[id]) return;
    handled.current = id;
    if (ds.inspections[id]?.status === 'pending' && mayRecord) {
      setActive(ds.inspections[id]);
      setMeasured({});
    }
    // a failed inspection is opened on its disposition (재작업·폐기·특채) — the work order waits on it
    const f = id ? ds.inspections[id] : undefined;
    if (f?.status === 'failed' && mayDispose) setDisp((cur) => cur ?? { ins: f, disposition: 'rework', qty: String(ds.workOrders[f.workOrderId]?.qty ?? ''), reason: '', step: executableSteps(ds).filter((s) => s.kind === 'process').slice(-1)[0]?.id ?? '' });
  }, [sp, ds.inspections, mayRecord]); // eslint-disable-line react-hooks/exhaustive-deps
  const a = useMemo(() => ({
    byProduct: defectByProduct(eds, addDays(today, -89), today),
    byStep: defectByStep(eds, addDays(today, -89), today),
    pareto: defectPareto(eds, addDays(today, -89), today),
    // amounts only for roles that see every input (seesQualityLoss) — the same figure DEMO and LIVE
    copq: costOfPoorQuality(ds, addDays(today, -29), today),
    fpy: firstPassYield(eds, addDays(today, -89), today),
    focus: conditionFocus(eds),
  }), [eds, ds, today]);
  const cond = a.focus?.cv ?? null;
  const trace = lot ? traceLot(eds, lot.trim()) : null;
  const processSteps = executableSteps(ds).filter((s) => s.kind === 'process');

  return (
    <div>
      <PageHeader title={ds.meta.type === 'materials_rnd' ? '품질검사' : '품질관리'} desc="검사 결과는 제품 규격(최소·최대)과 자동 비교해 합격/불합격을 판정합니다. 불합격은 재작업·폐기·특채 중 하나로 처리해야 다음 공정으로 넘어갑니다."  actions={<AiButton spot="quality" request={{ spot: 'quality' }} />} />
      <ErrorBox error={error} onDismiss={clearError} />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'inspect', label: '검사 대기·처리', count: pending_.length }, { value: 'analysis', label: '불량·편차 분석' }, { value: 'trace', label: 'LOT 추적' }, { value: 'claims', label: '고객 클레임', count: activeClaims(ds).length }]} />
      {tab === 'claims' && <ClaimsPanel focusId={sp.get('claim')} />}
      {tab === 'inspect' && (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-3" data-testid="inspection-queue">
            {pending_.length === 0 && <Notice tone="success" title="대기 중인 검사가 없습니다." />}
            {pending_.map((i) => (
              <Card key={i.id} className="p-4">
                <div className="flex items-center justify-between gap-2">
                  <div><div className="font-bold">{i.lotNo}</div><div className="text-[0.78rem] text-muted">{names.product(i.productId)} · {i.code} · <AxLink to={`work-orders/${i.workOrderId}`}>{ds.workOrders[i.workOrderId]?.code}</AxLink></div></div>
                  <Status machine="inspection" status={i.status} />
                </div>
                <div className="mt-3 flex gap-2">
                  {i.status === 'pending' && canRun('inspection.record') && <Button size="sm" onClick={() => { setActive(i); setMeasured({}); setAppearance(true); }} data-testid={`inspect-${i.id}`}>검사 결과 입력</Button>}
                  {i.status === 'failed' && canRun('inspection.disposition') && <Button size="sm" variant="secondary" onClick={() => setDisp({ ins: i, disposition: 'rework', qty: String(ds.workOrders[i.workOrderId]?.qty ?? ''), reason: '', step: processSteps[processSteps.length - 1]?.id ?? '' })} data-testid={`dispose-${i.id}`}>불량 처리 결정</Button>}
                </div>
              </Card>
            ))}
          </div>
          <Card>
            <CardHeader title="최근 판정" icon={<ShieldCheck className="h-5 w-5 text-g-ax" />} />
            <ul className="divide-y divide-line px-5 pb-4 pt-2">
              {recent.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-2 py-2 text-[0.84rem]">
                  <span>{i.lotNo} <span className="text-muted">{names.productCode(i.productId)}</span></span>
                  <span className="flex items-center gap-1.5">{i.disposition && <Badge>{{ rework: '재작업', scrap: '폐기', concession: '특채' }[i.disposition]}</Badge>}<Status machine="inspection" status={i.status} /></span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
      {tab === 'analysis' && (
        <div className="grid gap-5 xl:grid-cols-2">
          <Card>
            <CardHeader title="제품별 불량률(90일)" sub="가공 공정 실적 기준 · 배치 수 병기" />
            <div className="px-5 pb-5 pt-3"><HBar items={a.byProduct.map((p) => ({ label: `${p.label} (배치 ${p.batches})`, value: (p.rateBp ?? 0) / 100, tone: (p.rateBp ?? 0) > 300 ? 'danger' : 'primary', right: bpToPct(p.rateBp) }))} /></div>
          </Card>
          <Card>
            <CardHeader title="불량 원인 파레토(90일)" />
            <div className="px-5 pb-5 pt-3"><HBar items={a.pareto.map((p) => ({ label: p.cause, value: p.qty, tone: 'warning', right: `${p.qty.toLocaleString('ko-KR')}개 · 누적 ${bpToPct(p.cumulativeBp, 0)}` }))} /></div>
          </Card>
          {cond && a.focus && (
            <Card className="xl:col-span-2" data-testid="condition-card">
              <CardHeader title={`${a.focus.stepName} ${a.focus.label} 구간별 불량률`} sub="표본(배치) 3건 미만 구간은 판단 보류 · 전체 평균의 1.5배 이상이면 점검 신호" />
              <div className="px-5 pb-5 pt-3">
                <BarChart ariaLabel={`${a.focus.label} 구간별 불량률`} data={cond.bins.map((b) => ({ label: `${b.label}${a.focus!.unit} · ${b.batches}배치`, value: (b.rateBp ?? 0) / 100, tone: b.flag === 'high' ? 'danger' : b.flag === 'insufficient' ? 'muted' : 'primary' }))} format={(v) => `${v.toFixed(1)}%`} height={150} />
                <Notice tone={cond.bins.some((b) => b.flag === 'high') ? 'warning' : 'info'} title={cond.finding}>전체 평균 불량률 {bpToPct(cond.overallRateBp)} · 원인 확정이 아니라 점검이 필요한 구간을 알려주는 통계 신호입니다.</Notice>
              </div>
            </Card>
          )}
          <Card>
            <CardHeader title="품질 비용(30일)" />
            <div className="px-5 pb-5 pt-3">
              {seesLoss ? <div className="num text-[1.6rem] font-bold">{formatKRW(a.copq.total)}</div> : <div className="text-[0.84rem] text-muted" data-testid="copq-no-amount">금액은 대표·관리자 화면에서 확인합니다(원료 단가·배합·공제액을 모두 보는 역할만 정확히 계산됨)</div>}
              <div className="mt-1 text-[0.82rem] text-ink-2">재작업 {a.copq.reworkUnits.toLocaleString('ko-KR')}개 · 폐기·공정불량 {a.copq.scrapUnits.toLocaleString('ko-KR')}개</div>
              {a.copq.claims > 0 && <div className="text-[0.82rem] text-ink-2" data-testid="copq-claims">고객 클레임 처리 {a.copq.claims}건{seesLoss ? ` · ${formatKRW(a.copq.claimCost)}(공제·반품 폐기·보류 LOT 폐기)` : ''}</div>}
              <div className="mt-3"><Explain method="ARITHMETIC" reasons={[`재작업 비용 = 재작업 수량 × 재작업 단가(${ds.settings.reworkCostPerUnit.toLocaleString('ko-KR')}원)`, '폐기·공정불량 비용 = 수량 × 제품 표준 단위원가']} /></div>
            </div>
          </Card>
          <Card>
            <CardHeader title="출하검사 1회 합격률(90일)" />
            <div className="px-5 pb-5 pt-3"><div className="num text-[1.6rem] font-bold">{bpToPct(a.fpy.rateBp)}</div><div className="text-[0.8rem] text-muted">판정 {a.fpy.n}건 기준</div>
              <div className="mt-3"><HBar items={a.byStep.map((s) => ({ label: s.label, value: (s.rateBp ?? 0) / 100, right: bpToPct(s.rateBp) }))} /></div>
            </div>
          </Card>
        </div>
      )}
      {tab === 'trace' && (
        <Card className="p-5">
          <div className="flex max-w-lg items-end gap-2">
            <Field label="제품 LOT 번호" htmlFor="lot"><Input id="lot" value={lot} onChange={(e) => setLot(e.target.value)} placeholder="예: NS-110-261128-01" data-testid="lot-input" /></Field>
            <Button variant="secondary" icon={<Search className="h-4 w-4" />}>조회</Button>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5 text-[0.76rem]">
            {Object.values(ds.workOrders).filter((w) => w.lotNo && w.status === 'completed').slice(-6).map((w) => <button key={w.id} className="rounded-full bg-canvas px-2.5 py-1 hover:bg-soft" onClick={() => setLot(w.lotNo)}>{w.lotNo}</button>)}
          </div>
          {lot && !trace && <p className="mt-4 text-[0.86rem] text-muted">해당 LOT를 찾을 수 없습니다.</p>}
          {trace && (
            <div className="mt-5 grid gap-4 md:grid-cols-3" data-testid="lot-trace">
              <div className="rounded-xl bg-canvas p-4"><div className="text-[0.8rem] font-bold">투입 원료 LOT (역추적)</div><ul className="mt-2 space-y-1 text-[0.8rem]">{trace.materials.map((m, i) => <li key={i}>{names.material(m.materialId)} · {m.lotNo}</li>)}{trace.materials.length === 0 && <li className="text-muted">권한 또는 기록 없음</li>}</ul></div>
              <div className="rounded-xl bg-canvas p-4"><div className="text-[0.8rem] font-bold">품질검사</div><ul className="mt-2 space-y-1 text-[0.8rem]">{trace.inspections.map((i) => <li key={i.id}>{i.code} · <Status machine="inspection" status={i.status} /></li>)}</ul></div>
              <div className="rounded-xl bg-canvas p-4"><div className="text-[0.8rem] font-bold">출하처 (정추적)</div><ul className="mt-2 space-y-1 text-[0.8rem]">{trace.shipments.map((s) => <li key={s.id}>{s.code} · {names.customer(s.customerId)} · {s.qty.toLocaleString('ko-KR')}개</li>)}{trace.shipments.length === 0 && <li className="text-muted">미출하</li>}</ul></div>
            </div>
          )}
        </Card>
      )}

      <Modal open={!!active} onClose={() => setActive(null)} title={active ? `검사 결과 입력 · ${active.lotNo}` : ''} footer={<><Button variant="secondary" onClick={() => setActive(null)}>취소</Button><Button loading={pending} onClick={async () => { if (!active) return; const r = await run<{ pass: boolean }>('inspection.record', { inspectionId: active.id, measured, appearanceOk: appearance }, { expectedVersions: { [active.id]: active.version } }); if (r.ok) { setActive(null); toast(r.result.pass ? '합격 — 시험성적서가 발행되고 포장 공정으로 넘어갑니다.' : '불합격 — 불량 처리 방법을 결정하세요.', r.result.pass ? 'success' : 'danger'); } }} data-testid="inspection-save">판정 저장</Button></>}>
        {active && (
          <div className="space-y-3">
            {active.items.filter((it) => it.key !== 'appearance').map((it) => {
              const v = measured[it.key];
              const n = v === undefined || v === '' ? null : Number(v);
              const ok = n === null ? null : (it.min === undefined || n >= it.min) && (it.max === undefined || n <= it.max);
              return (
                <Field key={it.key} label={it.label} htmlFor={`m-${it.key}`} hint={`규격 ${formatRange({ min: it.min, max: it.max })}`}>
                  <div className="flex items-center gap-2">
                    <Input id={`m-${it.key}`} inputMode="decimal" value={v ?? ''} onChange={(e) => setMeasured((s) => ({ ...s, [it.key]: e.target.value }))} className="num" data-testid={`measure-${it.key}`} />
                    {ok !== null && <Badge tone={ok ? 'success' : 'danger'}>{ok ? '적합' : '부적합'}</Badge>}
                  </div>
                </Field>
              );
            })}
            <div className="flex gap-2">
              {[true, false].map((b) => <button key={String(b)} onClick={() => setAppearance(b)} className={cx('press h-11 flex-1 rounded-xl border text-[0.86rem]', appearance === b ? 'border-primary bg-primary/10 font-bold text-primary' : 'border-line')}>외관 {b ? '양호' : '불량'}</button>)}
            </div>
          </div>
        )}
      </Modal>
      <Modal open={!!disp} onClose={() => setDisp(null)} title={disp ? `불량 처리 결정 · ${disp.ins.code}${disp.ins.lotNo ? ` · LOT ${disp.ins.lotNo}` : ''}` : '불량 처리 결정'} footer={<><Button variant="secondary" onClick={() => setDisp(null)}>취소</Button><Button loading={pending} disabled={!disp || disp.reason.trim().length < 2} onClick={async () => { if (!disp) return; const r = await run('inspection.disposition', { inspectionId: disp.ins.id, disposition: disp.disposition, qty: Number(disp.qty), reason: disp.reason, reworkStepId: disp.step }); if (r.ok) { setDisp(null); toast('처리 결과를 기록했습니다.'); } }} data-testid="disposition-save">처리 저장</Button></>}>
        {disp && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              {(['rework', 'scrap', 'concession'] as const).map((k) => <button key={k} onClick={() => setDisp({ ...disp, disposition: k })} className={cx('press h-12 rounded-xl border text-[0.86rem]', disp.disposition === k ? 'border-primary bg-primary/10 font-bold text-primary' : 'border-line')}>{{ rework: '재작업', scrap: '폐기', concession: '특채(대표·관리자)' }[k]}</button>)}
            </div>
            {disp.disposition !== 'concession' && <Field label="처리 수량"><Input inputMode="numeric" value={disp.qty} onChange={(e) => setDisp({ ...disp, qty: e.target.value.replace(/[^0-9]/g, '') })} className="num" /></Field>}
            {disp.disposition === 'rework' && <Field label="다시 할 공정"><Select value={disp.step} onChange={(e) => setDisp({ ...disp, step: e.target.value })}>{processSteps.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>}
            <Field label="사유" required><Textarea value={disp.reason} onChange={(e) => setDisp({ ...disp, reason: e.target.value })} /></Field>
          </div>
        )}
      </Modal>
    </div>
  );
}
