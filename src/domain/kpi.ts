import type { DataSet, KpiBaseline, LocalDate, RecordSource, TenantType } from './types';
import { addDays, diffDays, toLocalDate } from './calendar';
import { roundHalfUp } from './money';
import { costOfPoorQuality, firstPassYield } from './engines/quality';
import { formulationCostPerKg } from './engines/costing';
import { quoteChains } from './engines/crm';
import { kpiEligibleSources } from './evidence';

/**
 * Money KPI contracts (3 per company type: COST / REVENUE / SCALE) + supporting indicators.
 * Rules (v5.0): baseline unknown ⇒ no improvement %; 0 = measured zero, null = not measured;
 * sample size, period and coverage are always reported; demo data is labelled as such.
 */

export interface KpiContract {
  key: string;
  type: TenantType;
  category: 'COST' | 'REVENUE' | 'SCALE' | 'SUPPORT';
  name: string;
  unit: string;
  formula: string;
  numerator: string;
  denominator: string;
  period: string;
  comparison: string;
  minSample: number;
  sampleUnit: string;
  source: string;
  missing: string;
  confounders: string;
  owner: string;
  /** true when a lower value is better */
  lowerIsBetter: boolean;
}

export const KPI_CONTRACTS: KpiContract[] = [
  // ------------------------------------------------ TYPE B (general SME)
  {
    key: 'b_copq', type: 'general_mfg', category: 'COST', name: '불량·재작업·폐기 손실비용', unit: '원/30일',
    formula: 'Σ(재작업 수량 × 재작업 단가) + Σ(폐기·공정불량 수량 × 표준 단위원가)',
    numerator: '재작업·폐기 비용 합계', denominator: '— (30일 합계)', period: '최근 30일(롤링)',
    comparison: '도입 전 30일(기준값 확정) vs 도입 후 같은 길이 기간, 제품 구성 비율 병기',
    minSample: 10, sampleUnit: '작업지시', source: '공정 실적·품질검사 처리 기록(실제 입력)',
    missing: '공정 실적이 없는 작업지시는 제외하고 커버리지(%)를 표시',
    confounders: '제품 구성 변화, 신규 작업자, 원료 LOT 변경, 설비 정비', owner: '공장장', lowerIsBetter: true,
  },
  {
    key: 'b_quote_conversion', type: 'general_mfg', category: 'REVENUE', name: '견적 → 수주 전환율', unit: '%',
    formula: '협상(개정 체인) 단위: 수락된 체인 수 ÷ (수락 + 거절 + 만료 체인 수) — 거절 후 개정 중이어도 수락 전까지 거절로 셈', numerator: '수락(발주 전환) 체인', denominator: '결론이 난 체인(진행 중 제외, 거절은 개정 중에도 포함)',
    period: '최근 90일 결론 기준', comparison: '도입 전 90일 vs 도입 후 90일, 평균 견적 응답시간 병기',
    minSample: 20, sampleUnit: '결론 난 견적', source: '견적 상태 이력', missing: '결론이 나지 않은 견적은 분모에서 제외',
    confounders: '가격 정책 변경, 계절성, 신규 대형 거래처', owner: '영업 책임자', lowerIsBetter: false,
  },
  {
    key: 'b_otd', type: 'general_mfg', category: 'SCALE', name: '납기 준수율', unit: '%',
    formula: '약속 납기 이내 출하 주문 수 ÷ 출하 주문 수', numerator: '납기 이내 출하', denominator: '기간 내 출하 주문',
    period: '최근 30일 출하 기준', comparison: '같은 인력 기준 출하 건수와 함께 비교', minSample: 20, sampleUnit: '출하 주문',
    source: '주문 약속일·출하 기록', missing: '출하일이 없는 주문 제외', confounders: '주문량 급증, 원재료 공급 지연, 설비 고장', owner: '생산 책임자', lowerIsBetter: false,
  },
  {
    key: 'b_quote_response', type: 'general_mfg', category: 'SUPPORT', name: '견적 응답시간(중앙값)', unit: '시간',
    formula: '견적 발송 시각 − 고객 요청 접수 시각의 중앙값', numerator: '—', denominator: '—', period: '최근 90일 발송 견적',
    comparison: '도입 전 수기 견적 처리시간 실측(기준값)', minSample: 10, sampleUnit: '발송 견적', source: '요청·견적 이력',
    missing: '고객 요청 없이 작성된 견적 제외', confounders: '견적 난이도, 담당자 부재', owner: '영업 책임자', lowerIsBetter: true,
  },
  // ------------------------------------------------ TYPE A (materials R&D)
  {
    key: 'a_material_cost', type: 'materials_rnd', category: 'COST', name: 'kg당 배합 재료원가(동일 단가 기준)', unit: '원/kg',
    formula: 'Σ(생산 kg × 사용 배합의 kg당 재료원가) ÷ Σ생산 kg — 비교 시 두 기간 모두 같은 단가표 적용',
    numerator: '생산량 가중 재료원가', denominator: '생산 kg', period: '최근 90일 생산',
    comparison: '단가 변동 효과를 제거하기 위해 기준 배합과 현재 배합을 동일 단가표로 재계산', minSample: 10, sampleUnit: '작업지시',
    source: '승인 배합·작업지시 생산 기록', missing: '배합이 연결되지 않은 생산은 제외', confounders: '제품 구성 변화, 원료 단가 변동(정규화로 제거)', owner: '연구소장', lowerIsBetter: true,
  },
  {
    key: 'a_dev_lead_time', type: 'materials_rnd', category: 'REVENUE', name: '맞춤 개발 리드타임(중앙값)', unit: '일',
    formula: '개발 요청 접수 → 배합 승인(양산 가능)까지 일수의 중앙값', numerator: '—', denominator: '—', period: '최근 180일 승인 과제',
    comparison: '도입 전 과제 리드타임(실측 기록 확보 시)', minSample: 5, sampleUnit: '승인 과제', source: '개발 과제·배합 승인 이력',
    missing: '진행 중 과제는 제외하고 별도 표시', confounders: '과제 난이도, 고객 회신 지연, 외부 시험기관 일정', owner: '연구소장', lowerIsBetter: true,
  },
  {
    key: 'a_experiments_per_approval', type: 'materials_rnd', category: 'SCALE', name: '승인 배합 1건당 실험 횟수', unit: '회',
    formula: '승인된 배합들에 대한 실험(재실험 포함) 수 ÷ 승인 배합 수', numerator: '실험 수', denominator: '승인 배합 수', period: '최근 180일 승인',
    comparison: '같은 연구 인력 기준 월 승인 건수와 함께 비교', minSample: 5, sampleUnit: '승인 배합', source: '실험·배합 승인 이력',
    missing: '취소 실험 제외', confounders: '과제 난이도, 신규 원료 비중', owner: '연구소장', lowerIsBetter: true,
  },
  {
    key: 'a_fpy', type: 'materials_rnd', category: 'SUPPORT', name: '출하검사 1회 합격률', unit: '%',
    formula: '작업지시별 첫 검사가 합격인 수 ÷ 첫 검사 판정 수 (재작업 후 재검사·특채는 합격으로 세지 않음)', numerator: '첫 검사 합격', denominator: '첫 검사 판정', period: '최근 90일',
    comparison: '제품군별 비교', minSample: 20, sampleUnit: '검사', source: '품질검사 기록', missing: '대기 중 검사 제외', confounders: '신규 배합 비중, 원료 LOT', owner: '품질팀장', lowerIsBetter: false,
  },
];

export interface KpiValue {
  contract: KpiContract;
  value: number | null;
  n: number;
  sufficient: boolean;
  periodLabel: string;
  dataNature: 'demo' | 'live' | 'none';
  baseline: KpiBaseline;
  improvementBp: number | null;
  note: string;
}

const NO_BASELINE: KpiBaseline = { status: 'UNKNOWN', value: null, lockedAt: null, sampleSize: null, method: '' };

function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function eligible(ds: DataSet, source: RecordSource): boolean {
  return kpiEligibleSources(ds.meta.mode).includes(source);
}

function window(ds: DataSet, nowIso: string, days: number): { from: LocalDate; to: LocalDate } {
  const to = toLocalDate(nowIso, ds.settings.timezone);
  return { from: addDays(to, -days + 1), to };
}

function within(ds: DataSet, iso: string | null, w: { from: LocalDate; to: LocalDate }): boolean {
  if (!iso) return false;
  const d = toLocalDate(iso, ds.settings.timezone);
  return d >= w.from && d <= w.to;
}

export function computeKpi(ds: DataSet, key: string, nowIso: string): KpiValue {
  const contract = KPI_CONTRACTS.find((k) => k.key === key);
  if (!contract) throw new Error(`Unknown KPI ${key}`);
  const baseline = ds.settings.baselines[key] ?? NO_BASELINE;
  let value: number | null = null;
  let n = 0;
  let periodLabel = contract.period;
  let note = '';
  switch (key) {
    case 'b_copq': {
      const w = window(ds, nowIso, 30);
      // B-07: one pass over step records (was every record per work order — 4.4s at 50k records)
      const active = new Set(Object.values(ds.stepRecords).filter((r) => within(ds, r.finishedAt, w)).map((r) => r.workOrderId));
      const wos = Object.values(ds.workOrders).filter((wo) => eligible(ds, wo.source) && active.has(wo.id));
      n = wos.length;
      value = n ? costOfPoorQuality(ds, w.from, w.to).total : null;
      periodLabel = `${w.from} ~ ${w.to}`;
      break;
    }
    case 'b_quote_conversion': {
      const w = window(ds, nowIso, 90);
      // counted per negotiation (revision chain) so revising a declined quote cannot hide the loss
      const decided = quoteChains(ds, nowIso).filter((c) => eligible(ds, c.source) && c.outcome !== null && within(ds, c.decidedAt, w));
      n = decided.length;
      value = n ? roundHalfUp((decided.filter((c) => c.outcome === 'accepted').length / n) * 10000) / 100 : null;
      periodLabel = `${w.from} ~ ${w.to}`;
      break;
    }
    case 'b_otd': {
      const w = window(ds, nowIso, 30);
      // (re-review R1) an order whose remainder the customer agreed to cancel BEFORE the due date is not judged
      // (it was neither late nor fully delivered on time); a closure after the due date stays late
      const shipped = Object.values(ds.orders).filter((o) => eligible(ds, o.source) && o.shippedAt && within(ds, o.shippedAt, w) && !(o.remainderClosed && toLocalDate(o.shippedAt, ds.settings.timezone) <= o.promisedDate));
      n = shipped.length;
      const onTime = shipped.filter((o) => toLocalDate(o.shippedAt!, ds.settings.timezone) <= o.promisedDate).length;
      value = n ? roundHalfUp((onTime / n) * 10000) / 100 : null;
      periodLabel = `${w.from} ~ ${w.to}`;
      break;
    }
    case 'b_quote_response': {
      const w = window(ds, nowIso, 90);
      const hours: number[] = [];
      for (const q of Object.values(ds.quotes)) {
        if (!eligible(ds, q.source) || !q.sentAt || !q.requestId || !within(ds, q.sentAt, w)) continue;
        const r = ds.requests[q.requestId];
        if (!r) continue;
        hours.push((new Date(q.sentAt).getTime() - new Date(r.createdAt).getTime()) / 3_600_000);
      }
      n = hours.length;
      const m = median(hours);
      value = m === null ? null : Math.round(m * 10) / 10;
      break;
    }
    case 'a_material_cost': {
      const w = window(ds, nowIso, 90);
      let hidden = false;
      let kg = 0;
      let cost = 0;
      for (const wo of Object.values(ds.workOrders)) {
        if (wo.status !== 'completed' || !eligible(ds, wo.source) || !within(ds, wo.completedAt, w)) continue;
        const f = ds.formulations[wo.formulationId];
        const p = ds.products[wo.productId];
        if (!f || !p) continue;
        if (!f.lines.length) {
          // LIVE roles without recipes get formulations with no lines (D-20): not calculated here, never a 0
          hidden = true;
          break;
        }
        const woKg = (wo.qty * p.fillWeightG) / 1000;
        kg += woKg;
        cost += woKg * formulationCostPerKg(ds, f);
        n++;
      }
      value = !hidden && kg > 0 ? roundHalfUp(cost / kg) : null;
      if (hidden) n = 0;
      note = hidden ? '배합을 보는 역할의 화면에서 계산됩니다.' : '현재 단가표 기준으로 계산했습니다(단가 변동 효과 정규화).';
      break;
    }
    case 'a_dev_lead_time': {
      const w = window(ds, nowIso, 180);
      const days: number[] = [];
      for (const p of Object.values(ds.projects)) {
        if (!eligible(ds, p.source) || !['approved', 'transferred'].includes(p.status)) continue;
        const approved = Object.values(ds.formulations).filter((f) => f.projectId === p.id && f.status === 'approved' && f.approvedAt).map((f) => f.approvedAt!).sort()[0];
        if (!approved || !within(ds, approved, w)) continue;
        const start = p.requestId && ds.requests[p.requestId] ? ds.requests[p.requestId].createdAt : p.createdAt;
        days.push(diffDays(toLocalDate(approved, ds.settings.timezone), toLocalDate(start, ds.settings.timezone)));
      }
      n = days.length;
      value = median(days);
      const open = Object.values(ds.projects).filter((p) => ['intake', 'design', 'testing'].includes(p.status)).length;
      note = `진행 중 과제 ${open}건은 제외`;
      break;
    }
    case 'a_experiments_per_approval': {
      const w = window(ds, nowIso, 180);
      const approved = Object.values(ds.formulations).filter((f) => eligible(ds, f.source) && f.status === 'approved' && f.projectId && within(ds, f.approvedAt, w));
      n = approved.length;
      const exps = approved.reduce((s, f) => s + Object.values(ds.experiments).filter((e) => e.formulationId === f.id && e.status !== 'cancelled').length, 0);
      value = n ? Math.round((exps / n) * 10) / 10 : null;
      break;
    }
    case 'a_fpy': {
      const w = window(ds, nowIso, 90);
      const r = firstPassYield(ds, w.from, w.to);
      n = r.n;
      value = r.rateBp === null ? null : r.rateBp / 100;
      break;
    }
  }
  const sufficient = n >= contract.minSample;
  const dataNature: KpiValue['dataNature'] = n === 0 ? 'none' : ds.meta.mode === 'DEMO' ? 'demo' : 'live';
  let improvementBp: number | null = null;
  if (baseline.status === 'LOCKED' && baseline.value !== null && baseline.value !== 0 && value !== null && sufficient && dataNature === 'live') {
    const change = (value - baseline.value) / Math.abs(baseline.value);
    improvementBp = roundHalfUp((contract.lowerIsBetter ? -change : change) * 10000);
  }
  if (!sufficient && n > 0) note = `${note ? `${note} · ` : ''}표본 ${n}${contract.sampleUnit === '작업지시' ? '건' : '건'} — 최소 ${contract.minSample}건 필요(참고값)`;
  return { contract, value, n, sufficient, periodLabel, dataNature, baseline, improvementBp, note };
}

export function moneyKpis(ds: DataSet, nowIso: string): KpiValue[] {
  return KPI_CONTRACTS.filter((k) => k.type === ds.meta.type).map((k) => computeKpi(ds, k.key, nowIso));
}
