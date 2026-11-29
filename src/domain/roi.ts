/**
 * Economic-effect simulator for consultant meetings. Pure arithmetic on USER-ENTERED assumptions.
 * Output is always labelled "가정 기반 추정 — 실적 아님". Nothing here reads tenant data.
 */

export interface RoiInputs {
  annualRevenue: number;
  materialCostRatioPct: number;
  defectRatePct: number;
  inventoryValue: number;
  holdingCostPct: number;
  monthlyQuotes: number;
  avgQuoteValue: number;
  quoteWinRatePct: number;
  quoteHours: number;
  hourlyCost: number;
  grossMarginPct: number;
}

export interface RoiAssumptions {
  materialSavingPct: number;
  defectReductionPct: number;
  inventoryReductionPct: number;
  winRateGainPctPoint: number;
  quoteTimeReductionPct: number;
}

export const DEFAULT_ROI_INPUTS: RoiInputs = {
  annualRevenue: 2_000_000_000,
  materialCostRatioPct: 55,
  defectRatePct: 3,
  inventoryValue: 400_000_000,
  holdingCostPct: 15,
  monthlyQuotes: 40,
  avgQuoteValue: 8_000_000,
  quoteWinRatePct: 30,
  quoteHours: 3,
  hourlyCost: 35_000,
  grossMarginPct: 25,
};

/** Conservative defaults; the consultant should adjust them with the customer. */
export const DEFAULT_ROI_ASSUMPTIONS: RoiAssumptions = {
  materialSavingPct: 1,
  defectReductionPct: 15,
  inventoryReductionPct: 10,
  winRateGainPctPoint: 2,
  quoteTimeReductionPct: 50,
};

export interface RoiLever {
  key: string;
  label: string;
  formula: string;
  annualEffect: number;
  basis: string;
}

export interface RoiResult {
  levers: RoiLever[];
  /** Cash-like effects (cost / margin). Time savings are reported separately — they are capacity, not cash. */
  total: number;
  timeValue: number;
  hoursSaved: number;
  low: number;
  high: number;
  warnings: string[];
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(v) ? v : min));
}

export function simulateRoi(rawIn: RoiInputs, rawA: RoiAssumptions): RoiResult {
  const i = {
    annualRevenue: clamp(rawIn.annualRevenue, 0, 1e13),
    materialCostRatioPct: clamp(rawIn.materialCostRatioPct, 0, 100),
    defectRatePct: clamp(rawIn.defectRatePct, 0, 100),
    inventoryValue: clamp(rawIn.inventoryValue, 0, 1e13),
    holdingCostPct: clamp(rawIn.holdingCostPct, 0, 100),
    monthlyQuotes: clamp(rawIn.monthlyQuotes, 0, 100000),
    avgQuoteValue: clamp(rawIn.avgQuoteValue, 0, 1e12),
    quoteWinRatePct: clamp(rawIn.quoteWinRatePct, 0, 100),
    quoteHours: clamp(rawIn.quoteHours, 0, 1000),
    hourlyCost: clamp(rawIn.hourlyCost, 0, 1e7),
    grossMarginPct: clamp(rawIn.grossMarginPct, 0, 100),
  };
  const a = {
    materialSavingPct: clamp(rawA.materialSavingPct, 0, 20),
    defectReductionPct: clamp(rawA.defectReductionPct, 0, 100),
    inventoryReductionPct: clamp(rawA.inventoryReductionPct, 0, 100),
    winRateGainPctPoint: clamp(rawA.winRateGainPctPoint, 0, 30),
    quoteTimeReductionPct: clamp(rawA.quoteTimeReductionPct, 0, 100),
  };
  const materialCost = (i.annualRevenue * i.materialCostRatioPct) / 100;
  const productionCost = i.annualRevenue * (1 - i.grossMarginPct / 100);
  const levers: RoiLever[] = [
    {
      key: 'material',
      label: '원재료비 절감(배합·구매 단가 관리)',
      formula: '연매출 × 원재료비 비중 × 절감률',
      annualEffect: Math.round((materialCost * a.materialSavingPct) / 100),
      basis: `원재료비 ${Math.round(materialCost / 1e8 * 10) / 10}억원 × ${a.materialSavingPct}%`,
    },
    {
      key: 'defect',
      label: '불량·재작업 손실 감소',
      formula: '제조원가 × 불량률 × 불량 감소율',
      annualEffect: Math.round((productionCost * (i.defectRatePct / 100) * a.defectReductionPct) / 100),
      basis: `불량 손실 ${Math.round((productionCost * i.defectRatePct) / 100 / 1e6).toLocaleString('ko-KR')}백만원 × ${a.defectReductionPct}%`,
    },
    {
      key: 'inventory',
      label: '재고 보유비용 감소',
      formula: '재고금액 × 재고 감축률 × 연 보유비용률',
      annualEffect: Math.round(i.inventoryValue * (a.inventoryReductionPct / 100) * (i.holdingCostPct / 100)),
      basis: `재고 ${Math.round(i.inventoryValue / 1e6).toLocaleString('ko-KR')}백만원 × ${a.inventoryReductionPct}% × ${i.holdingCostPct}%`,
    },
    {
      key: 'winrate',
      label: '견적 수주율 개선에 따른 이익',
      formula: '월 견적 수 × 12 × 평균 견적금액 × 수주율 증가(%p) × 매출총이익률',
      annualEffect: Math.round(i.monthlyQuotes * 12 * i.avgQuoteValue * (a.winRateGainPctPoint / 100) * (i.grossMarginPct / 100)),
      basis: `추가 수주 매출 × 이익률 ${i.grossMarginPct}%`,
    },
    {
      key: 'quotetime',
      label: '견적 작성 시간 절감',
      formula: '월 견적 수 × 12 × 견적 1건 시간 × 단축률 × 시간당 인건비',
      annualEffect: Math.round(i.monthlyQuotes * 12 * i.quoteHours * (a.quoteTimeReductionPct / 100) * i.hourlyCost),
      basis: `${Math.round(i.monthlyQuotes * 12 * i.quoteHours * (a.quoteTimeReductionPct / 100)).toLocaleString('ko-KR')}시간/년`,
    },
  ];
  const timeLever = levers.find((l) => l.key === 'quotetime')!;
  const total = levers.filter((l) => l.key !== 'quotetime').reduce((s, l) => s + l.annualEffect, 0);
  const hoursSaved = Math.round(i.monthlyQuotes * 12 * i.quoteHours * (a.quoteTimeReductionPct / 100));
  const warnings: string[] = [];
  if (a.materialSavingPct > 3) warnings.push('원재료비 절감률 3% 초과는 실증 근거 없이 사용하지 마세요.');
  if (a.defectReductionPct > 40) warnings.push('불량 감소율 40% 초과는 공격적인 가정입니다.');
  if (a.winRateGainPctPoint > 5) warnings.push('수주율 +5%p 초과는 공격적인 가정입니다.');
  if (a.quoteTimeReductionPct > 50) warnings.push('견적 시간 50% 초과 단축은 공격적인 가정입니다.');
  return { levers, total, timeValue: timeLever.annualEffect, hoursSaved, low: Math.round(total * 0.5), high: total, warnings };
}
