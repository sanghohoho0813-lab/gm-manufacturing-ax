import type { DataSet, Experiment, Formulation, FormulationLine, MaterialCategory, PropertyKey, PropertyRange } from '../types';
import { formulationCostPerKg, currentPrices, type PriceVector } from './costing';
import { roundHalfUp } from '../money';

/**
 * Materials R&D formulation engine (TYPE A) — RULE-based candidate screening + cost arithmetic.
 *
 * Safety contract (enforced here and in the command layer):
 *  - The engine NEVER predicts material properties. Property compliance is evaluated ONLY from
 *    reviewed experiment measurements. Anything else is 'unverified' and requires testing.
 *  - Substitution variants are hypotheses ("검증 필요"). They can be saved as draft formulations and
 *    must pass reviewed experiments + researcher approval before any production use.
 *  - Category ratio bounds below are DEMO rules for the sales sample, not validated chemistry.
 */

export const PROPERTY_META: Record<PropertyKey, { label: string; unit: string; short: string }> = {
  tackFreeMin: { label: '표면 경화시간', unit: '분', short: '경화' },
  tensileMPa: { label: '인장강도', unit: 'MPa', short: '인장' },
  elongationPct: { label: '신율', unit: '%', short: '신율' },
  hardnessShoreA: { label: '경도', unit: 'Shore A', short: '경도' },
  viscosityPas: { label: '점도', unit: 'Pa·s', short: '점도' },
  heatResistC: { label: '내열온도', unit: '°C', short: '내열' },
  thermalCondW: { label: '열전도율', unit: 'W/m·K', short: '열전도' },
  adhesionMPa: { label: '접착강도', unit: 'MPa', short: '접착' },
};

export const PROPERTY_KEYS = Object.keys(PROPERTY_META) as PropertyKey[];

export const CATEGORY_LABEL: Record<MaterialCategory, string> = {
  polymer: '베이스 폴리머',
  plasticizer: '가소제(오일)',
  filler_reinforcing: '보강 충전제',
  filler_extending: '증량 충전제',
  filler_thermal: '방열 충전제',
  crosslinker: '가교제',
  catalyst: '촉매',
  adhesion_promoter: '접착 증진제',
  pigment: '안료',
  additive: '첨가제',
  packaging: '포장재',
};

/** DEMO rule set: allowed weight-fraction bounds by category group (bp). */
export const CATEGORY_BOUNDS: { label: string; categories: MaterialCategory[]; minBp: number; maxBp: number }[] = [
  { label: '베이스 폴리머', categories: ['polymer'], minBp: 3000, maxBp: 7500 },
  { label: '가소제', categories: ['plasticizer'], minBp: 0, maxBp: 2500 },
  { label: '충전제 합계', categories: ['filler_reinforcing', 'filler_extending', 'filler_thermal'], minBp: 0, maxBp: 6500 },
  { label: '가교제', categories: ['crosslinker'], minBp: 150, maxBp: 800 },
  { label: '촉매', categories: ['catalyst'], minBp: 2, maxBp: 60 },
  { label: '접착 증진제', categories: ['adhesion_promoter'], minBp: 0, maxBp: 200 },
];

/** Which properties a change in a category is expected to influence (to plan what must be re-measured). */
export const CATEGORY_IMPACT: Partial<Record<MaterialCategory, PropertyKey[]>> = {
  polymer: ['viscosityPas', 'tensileMPa', 'elongationPct'],
  plasticizer: ['elongationPct', 'hardnessShoreA', 'viscosityPas'],
  filler_reinforcing: ['tensileMPa', 'hardnessShoreA', 'viscosityPas'],
  filler_extending: ['hardnessShoreA', 'viscosityPas', 'tensileMPa'],
  filler_thermal: ['thermalCondW', 'viscosityPas', 'hardnessShoreA'],
  crosslinker: ['tackFreeMin', 'adhesionMPa'],
  catalyst: ['tackFreeMin'],
  adhesion_promoter: ['adhesionMPa'],
};

/** Application-level exclusion rules (DEMO). */
export const APPLICATION_RULES: Record<string, { excludedTags: string[]; note: string }> = {
  전자부품: { excludedTags: ['oxime'], note: '옥심계 경화 부산물에 의한 금속 부식 우려 — 전자부품 용도 제외 (시연용 규칙)' },
  자동차: { excludedTags: [], note: '' },
  건축: { excludedTags: [], note: '' },
  태양광: { excludedTags: [], note: '' },
  산업용: { excludedTags: [], note: '' },
};

export type Compliance = 'pass' | 'fail' | 'unverified';

export interface PropertyCheck {
  key: PropertyKey;
  target: PropertyRange;
  measured: number | null;
  status: Compliance;
  experimentCode: string | null;
}

export interface Requirement {
  application: string;
  targets: Partial<Record<PropertyKey, PropertyRange>>;
  targetCostPerKg: number | null;
  excludedTags: string[];
  /** Formulations of this project are ranked first among equal verdicts. */
  projectId?: string | null;
  /** (B-11) properties the customer asked to change after a sample — always re-measured; never predicted. */
  customerFocus?: PropertyKey[];
}

/** Latest reviewed measurement for each property of a formulation. */
export function verifiedProperties(ds: DataSet, formulationId: string): Partial<Record<PropertyKey, { value: number; experimentCode: string; outcome: Experiment['outcome'] }>> {
  const exps = Object.values(ds.experiments)
    .filter((e) => e.formulationId === formulationId && e.status === 'reviewed')
    .sort((a, b) => (a.reviewedAt ?? '').localeCompare(b.reviewedAt ?? ''));
  const out: Partial<Record<PropertyKey, { value: number; experimentCode: string; outcome: Experiment['outcome'] }>> = {};
  for (const e of exps) {
    for (const [k, v] of Object.entries(e.measured) as [PropertyKey, number][]) {
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = { value: v, experimentCode: e.code, outcome: e.outcome };
    }
  }
  return out;
}

export function inRange(value: number, r: PropertyRange): boolean {
  if (r.min !== undefined && value < r.min) return false;
  if (r.max !== undefined && value > r.max) return false;
  return true;
}

export function checkTargets(ds: DataSet, formulationId: string, targets: Requirement['targets']): PropertyCheck[] {
  const verified = verifiedProperties(ds, formulationId);
  return (Object.entries(targets) as [PropertyKey, PropertyRange][]).map(([key, target]) => {
    const v = verified[key];
    if (!v) return { key, target, measured: null, status: 'unverified' as const, experimentCode: null };
    return { key, target, measured: v.value, status: inRange(v.value, target) ? ('pass' as const) : ('fail' as const), experimentCode: v.experimentCode };
  });
}

export interface RuleViolation {
  rule: string;
  detail: string;
}

/** Thermal-interface compounds (≥30 % thermal filler) follow a separate DEMO bound set. */
export const THERMAL_BOUNDS: typeof CATEGORY_BOUNDS = CATEGORY_BOUNDS.map((b) =>
  b.label === '베이스 폴리머' ? { ...b, minBp: 1000 } : b.label === '충전제 합계' ? { ...b, maxBp: 8500 } : b,
);

export function boundsFor(ds: DataSet, lines: FormulationLine[]): typeof CATEGORY_BOUNDS {
  const thermal = lines.filter((l) => ds.materials[l.materialId]?.category === 'filler_thermal').reduce((s, l) => s + l.bp, 0);
  return thermal >= 3000 ? THERMAL_BOUNDS : CATEGORY_BOUNDS;
}

export function ruleViolations(ds: DataSet, lines: FormulationLine[], excludedTags: string[]): RuleViolation[] {
  const v: RuleViolation[] = [];
  for (const b of boundsFor(ds, lines)) {
    const total = lines.filter((l) => b.categories.includes(ds.materials[l.materialId]?.category as MaterialCategory)).reduce((s, l) => s + l.bp, 0);
    if (total < b.minBp || total > b.maxBp) {
      v.push({ rule: `${b.label} 비율`, detail: `${(total / 100).toFixed(2)}% (허용 ${(b.minBp / 100).toFixed(2)}~${(b.maxBp / 100).toFixed(2)}%, 시연용 규칙)` });
    }
  }
  for (const l of lines) {
    const m = ds.materials[l.materialId];
    if (!m) {
      v.push({ rule: '원료 정보', detail: `등록되지 않은 원료 ${l.materialId}` });
      continue;
    }
    if (!m.approvedForFormulation) v.push({ rule: '승인 원료', detail: `${m.name}은(는) 배합 사용 승인이 없는 원료입니다.` });
    const hit = m.tags.filter((t) => excludedTags.includes(t));
    if (hit.length) v.push({ rule: '제외 조건', detail: `${m.name}: 고객 요구 또는 용도 규칙상 제외 대상(${hit.join(', ')})` });
  }
  return v;
}

export function effectiveExcludedTags(req: Requirement): string[] {
  const appRule = APPLICATION_RULES[req.application];
  return [...new Set([...(req.excludedTags ?? []), ...(appRule?.excludedTags ?? [])])];
}

export interface CandidateResult {
  formulationId: string;
  code: string;
  name: string;
  status: Formulation['status'];
  productId: string | null;
  costPerKg: number;
  checks: PropertyCheck[];
  violations: RuleViolation[];
  verdict: 'verified_match' | 'needs_test' | 'mismatch';
  meetsCost: boolean | null;
  passCount: number;
  sameProject: boolean;
  reasons: string[];
}

export function analyzeCandidates(ds: DataSet, req: Requirement, prices: PriceVector = currentPrices(ds)): CandidateResult[] {
  const excluded = effectiveExcludedTags(req);
  const out: CandidateResult[] = [];
  for (const f of Object.values(ds.formulations)) {
    if (f.status === 'rejected' || f.status === 'retired') continue;
    const cost = formulationCostPerKg(ds, f, prices);
    const checks = checkTargets(ds, f.id, req.targets);
    const violations = ruleViolations(ds, f.lines, excluded);
    const fails = checks.filter((c) => c.status === 'fail');
    const unverified = checks.filter((c) => c.status === 'unverified');
    let verdict: CandidateResult['verdict'];
    if (violations.length || fails.length) verdict = 'mismatch';
    else if (unverified.length || f.status !== 'approved') verdict = 'needs_test';
    else verdict = 'verified_match';
    const meetsCost = req.targetCostPerKg ? cost <= req.targetCostPerKg : null;
    const reasons: string[] = [];
    if (verdict === 'verified_match') reasons.push('모든 목표 물성이 검토 완료된 시험 결과로 충족됩니다.');
    if (fails.length) reasons.push(`시험 결과 미달: ${fails.map((c) => PROPERTY_META[c.key].label).join(', ')}`);
    if (unverified.length) reasons.push(`시험 데이터 없음(검증 필요): ${unverified.map((c) => PROPERTY_META[c.key].label).join(', ')}`);
    if (f.status !== 'approved') reasons.push(`아직 승인되지 않은 배합입니다 (${f.status === 'testing' ? '시험 중' : '초안'}).`);
    for (const v of violations) reasons.push(`${v.rule}: ${v.detail}`);
    if (meetsCost === false) reasons.push(`목표 원가 초과: ${cost.toLocaleString('ko-KR')}원/kg > ${req.targetCostPerKg!.toLocaleString('ko-KR')}원/kg`);
    const passCount = checks.filter((c) => c.status === 'pass').length;
    const sameProject = !!req.projectId && f.projectId === req.projectId;
    out.push({ formulationId: f.id, code: f.code, name: f.name, status: f.status, productId: f.productId, costPerKg: cost, checks, violations, verdict, meetsCost, passCount, sameProject, reasons });
  }
  const order = { verified_match: 0, needs_test: 1, mismatch: 2 } as const;
  return out.sort(
    (a, b) =>
      order[a.verdict] - order[b.verdict] ||
      Number(b.sameProject) - Number(a.sameProject) ||
      b.passCount - a.passCount ||
      (a.meetsCost === b.meetsCost ? 0 : a.meetsCost ? -1 : 1) ||
      a.costPerKg - b.costPerKg,
  );
}

export interface ConflictReport {
  hasConflict: boolean;
  cheapestVerified: CandidateResult | null;
  summary: string;
}

/** Target cost vs target performance conflict check. */
export function costPerformanceConflict(req: Requirement, candidates: CandidateResult[]): ConflictReport {
  const verified = candidates.filter((c) => c.verdict === 'verified_match');
  const cheapest = verified.length ? verified.reduce((a, b) => (b.costPerKg < a.costPerKg ? b : a)) : null;
  if (!req.targetCostPerKg) {
    return { hasConflict: false, cheapestVerified: cheapest, summary: cheapest ? `검증된 배합 ${verified.length}건 — 최저 ${cheapest.costPerKg.toLocaleString('ko-KR')}원/kg` : '검증된 충족 배합이 없습니다. 후보 배합 시험이 필요합니다.' };
  }
  if (cheapest && cheapest.costPerKg <= req.targetCostPerKg) {
    return { hasConflict: false, cheapestVerified: cheapest, summary: `목표 원가와 목표 물성을 동시에 충족하는 검증 배합이 있습니다 (${cheapest.code}).` };
  }
  const gap = cheapest ? cheapest.costPerKg - req.targetCostPerKg : null;
  return {
    hasConflict: true,
    cheapestVerified: cheapest,
    summary: cheapest
      ? `목표 원가와 목표 물성이 충돌합니다: 물성을 충족하는 최저 원가 배합(${cheapest.code})이 목표보다 ${gap!.toLocaleString('ko-KR')}원/kg 높습니다. 원료 대체 후보 시험 또는 목표 조정이 필요합니다.`
      : '목표 물성을 충족하는 검증 배합이 없어 원가 충족 여부를 판단할 수 없습니다. 후보 배합 시험이 먼저 필요합니다.',
  };
}

export interface VariantProposal {
  key: string;
  baseFormulationId: string;
  lines: FormulationLine[];
  changeSummary: string;
  costPerKg: number;
  baseCostPerKg: number;
  savingPerKg: number;
  violations: RuleViolation[];
  propertiesToMeasure: PropertyKey[];
  forced: boolean;
  /** Customer-flagged properties (req.customerFocus) this change's material categories are known to influence — direction unknown (could improve or worsen). */
  customerRelated: PropertyKey[];
  note: string;
}

function normalize(lines: FormulationLine[]): FormulationLine[] {
  const merged = new Map<string, number>();
  for (const l of lines) merged.set(l.materialId, (merged.get(l.materialId) ?? 0) + l.bp);
  const arr = [...merged.entries()].filter(([, bp]) => bp > 0).map(([materialId, bp]) => ({ materialId, bp }));
  const total = arr.reduce((s, l) => s + l.bp, 0);
  if (total !== 10000 && arr.length) {
    // fix rounding drift on the largest line
    const largest = arr.reduce((a, b) => (b.bp > a.bp ? b : a));
    largest.bp += 10000 - total;
  }
  return arr;
}

/**
 * Generate substitution hypotheses from a base formulation: replace 50 % or 100 % (by weight) of a
 * material with an approved material of the same substitution group. Materials excluded by the
 * requirement are force-substituted (100 %). Each proposal lists the properties that must be
 * re-measured. No property values are predicted.
 */
export function generateVariants(ds: DataSet, baseFormulationId: string, req: Requirement, prices: PriceVector = currentPrices(ds)): VariantProposal[] {
  const base = ds.formulations[baseFormulationId];
  if (!base) return [];
  const excluded = effectiveExcludedTags(req);
  const baseCost = formulationCostPerKg(ds, base, prices);
  const out: VariantProposal[] = [];
  for (const line of base.lines) {
    const m = ds.materials[line.materialId];
    if (!m?.substitutionGroup) continue;
    const mustReplace = m.tags.some((t) => excluded.includes(t));
    const alternatives = Object.values(ds.materials).filter(
      (a) => a.id !== m.id && a.substitutionGroup === m.substitutionGroup && a.approvedForFormulation && !a.tags.some((t) => excluded.includes(t)),
    );
    for (const alt of alternatives) {
      const fractions = mustReplace ? [1] : [0.5, 1];
      for (const f of fractions) {
        const moved = roundHalfUp(line.bp * f);
        const lines = normalize(base.lines.flatMap((l) => (l.materialId === m.id ? [{ materialId: m.id, bp: l.bp - moved }, { materialId: alt.id, bp: moved }] : [l])));
        const cost = formulationCostPerKg(ds, { lines, processLossBp: base.processLossBp }, prices);
        const touched = new Set<PropertyKey>([...(CATEGORY_IMPACT[m.category] ?? []), ...(CATEGORY_IMPACT[alt.category] ?? [])]);
        const focus = req.customerFocus ?? [];
        const impacted = new Set<PropertyKey>([...touched, ...(Object.keys(req.targets) as PropertyKey[]), ...focus]);
        out.push({
          key: `${base.id}:${m.id}>${alt.id}@${f}`,
          baseFormulationId: base.id,
          lines,
          changeSummary: `${m.name} ${f === 1 ? '전량' : '50%'} → ${alt.name}`,
          costPerKg: cost,
          baseCostPerKg: baseCost,
          savingPerKg: baseCost - cost,
          violations: ruleViolations(ds, lines, excluded),
          propertiesToMeasure: [...impacted],
          forced: mustReplace,
          customerRelated: focus.filter((k) => touched.has(k)),
          note: mustReplace ? '요구조건상 제외 대상 원료를 대체해야 합니다.' : '동일 중량 치환 가정 — 물성은 시험으로만 확인합니다.',
        });
      }
    }
  }
  // a change that touches what the customer complained about comes before a cheaper unrelated one (relevance, not a promise)
  // customerRelated is NOT a ranking signal: the rule table knows a change touches the property, not whether it helps or hurts
  return out.sort((a, b) => Number(b.forced) - Number(a.forced) || a.violations.length - b.violations.length || b.savingPerKg - a.savingPerKg);
}

export interface ApprovalCheck {
  ok: boolean;
  reasons: string[];
  passedExperiments: number;
}

/**
 * Production gate: a formulation can be approved only if at least one REVIEWED experiment passed, all
 * required properties are measured and within target, and no rule is violated.
 */
export function approvalReadiness(ds: DataSet, formulationId: string, targets: Requirement['targets'], excludedTags: string[] = []): ApprovalCheck {
  const f = ds.formulations[formulationId];
  const reasons: string[] = [];
  if (!f) return { ok: false, reasons: ['배합을 찾을 수 없습니다.'], passedExperiments: 0 };
  const reviewed = Object.values(ds.experiments).filter((e) => e.formulationId === formulationId && e.status === 'reviewed');
  const passed = reviewed.filter((e) => e.outcome === 'pass').length;
  if (!passed) reasons.push('검토 완료된 합격 시험이 없습니다.');
  if (!Object.keys(targets).length) reasons.push('판정 기준(목표 물성 또는 제품 규격)이 없어 승인할 수 없습니다. 과제 목표나 제품 규격을 먼저 정해 주세요.');
  const checks = checkTargets(ds, formulationId, targets);
  const missing = checks.filter((c) => c.status === 'unverified');
  const failed = checks.filter((c) => c.status === 'fail');
  if (missing.length) reasons.push(`측정되지 않은 목표 물성: ${missing.map((c) => PROPERTY_META[c.key].label).join(', ')}`);
  if (failed.length) reasons.push(`목표 미달 물성: ${failed.map((c) => PROPERTY_META[c.key].label).join(', ')}`);
  const violations = ruleViolations(ds, f.lines, excludedTags);
  for (const v of violations) reasons.push(`${v.rule}: ${v.detail}`);
  return { ok: reasons.length === 0, reasons, passedExperiments: passed };
}

/** Evaluate an experiment's measurements against targets. 'incomplete' when a required property is missing. */
export function evaluateExperiment(measured: Experiment['measured'], required: PropertyKey[], targets: Requirement['targets']): 'pass' | 'fail' | 'incomplete' {
  for (const k of required) if (typeof measured[k] !== 'number') return 'incomplete';
  for (const [k, r] of Object.entries(targets) as [PropertyKey, PropertyRange][]) {
    const v = measured[k];
    if (typeof v === 'number' && !inRange(v, r)) return 'fail';
  }
  return 'pass';
}

export function formatRange(r: PropertyRange | undefined, unit = ''): string {
  if (!r) return '—';
  if (r.min !== undefined && r.max !== undefined) return `${r.min}~${r.max}${unit}`;
  if (r.min !== undefined) return `${r.min}${unit} 이상`;
  if (r.max !== undefined) return `${r.max}${unit} 이하`;
  return '—';
}
