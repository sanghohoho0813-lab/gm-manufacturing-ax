/**
 * B-11 (TYPE A): a customer's sample evaluation in plain words → which measured property it points to.
 * This is a fixed mapping (rule), not a prediction: it says WHAT to re-check, never what a formulation
 * will achieve. Formulation details never travel to the customer — they only pick sentences.
 */
import { CATEGORY_IMPACT } from './engines/formulation';
import type { DataSet, MaterialCategory, PropertyKey, Sample } from './types';

export type SampleAspect =
  | 'cure_slow'
  | 'cure_fast'
  | 'adhesion_weak'
  | 'too_hard'
  | 'too_soft'
  | 'cracks'
  | 'hard_to_apply'
  | 'sags'
  | 'heat_weak'
  | 'strength_weak'
  | 'heat_transfer'
  | 'other';

/** `need` = the direction the CUSTOMER needs the property to move (lower tack-free time = faster cure). */
export const SAMPLE_ASPECTS: Record<SampleAspect, { label: string; property: PropertyKey | null; need: 'lower' | 'higher' | null; needLabel: string }> = {
  cure_slow: { label: '굳는 데 너무 오래 걸려요', property: 'tackFreeMin', need: 'lower', needLabel: '표면 경화시간 단축' },
  cure_fast: { label: '너무 빨리 굳어 작업 시간이 부족해요', property: 'tackFreeMin', need: 'higher', needLabel: '표면 경화시간 연장' },
  adhesion_weak: { label: '잘 붙지 않거나 떨어져요', property: 'adhesionMPa', need: 'higher', needLabel: '접착강도 보강' },
  too_hard: { label: '굳은 뒤 너무 딱딱해요', property: 'hardnessShoreA', need: 'lower', needLabel: '경도 낮춤' },
  too_soft: { label: '굳은 뒤 너무 물러요', property: 'hardnessShoreA', need: 'higher', needLabel: '경도 높임' },
  cracks: { label: '잘 늘어나지 않고 갈라져요', property: 'elongationPct', need: 'higher', needLabel: '신율 보강' },
  hard_to_apply: { label: '되직해서 바르거나 짜기 어려워요', property: 'viscosityPas', need: 'lower', needLabel: '점도 낮춤' },
  sags: { label: '묽어서 흘러내려요', property: 'viscosityPas', need: 'higher', needLabel: '점도 높임' },
  heat_weak: { label: '열을 받으면 변해요', property: 'heatResistC', need: 'higher', needLabel: '내열온도 보강' },
  strength_weak: { label: '당기면 쉽게 끊어져요', property: 'tensileMPa', need: 'higher', needLabel: '인장강도 보강' },
  heat_transfer: { label: '열이 잘 빠지지 않아요(방열 부족)', property: 'thermalCondW', need: 'higher', needLabel: '열전도율 보강' },
  other: { label: '기타 — 의견에 적어 주세요', property: null, need: null, needLabel: '기타 의견' },
};

export const SAMPLE_ASPECT_KEYS = Object.keys(SAMPLE_ASPECTS) as SampleAspect[];

/** Pairs that contradict each other on the same property. */
const OPPOSITES: [SampleAspect, SampleAspect][] = [
  ['cure_slow', 'cure_fast'],
  ['too_hard', 'too_soft'],
  ['hard_to_apply', 'sags'],
];

export function contradictoryAspects(aspects: SampleAspect[]): [SampleAspect, SampleAspect] | null {
  return OPPOSITES.find(([a, b]) => aspects.includes(a) && aspects.includes(b)) ?? null;
}

/** Samples whose evaluation belongs to a project: sent from one of its formulations, or for its request. */
export function projectSamples(ds: DataSet, projectId: string): Sample[] {
  const p = ds.projects[projectId];
  if (!p) return [];
  return Object.values(ds.samples)
    .filter((s) => (s.formulationId && ds.formulations[s.formulationId]?.projectId === projectId) || (p.requestId && s.requestId === p.requestId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export interface FeedbackFocus {
  property: PropertyKey;
  need: 'lower' | 'higher';
  needLabel: string;
  /** Sample codes that raised it (newest first). */
  samples: string[];
  /** Material categories whose change is known (rule table) to influence this property. */
  categories: MaterialCategory[];
}

/**
 * The properties customers asked to change in this project, from returned evaluations only.
 * When two evaluations disagree on direction, the newest one wins (the customer's latest word).
 */
export function projectFeedbackFocus(ds: DataSet, projectId: string): FeedbackFocus[] {
  const out = new Map<PropertyKey, FeedbackFocus>();
  for (const s of projectSamples(ds, projectId)) {
    if (s.status !== 'feedback_received') continue;
    for (const a of s.aspects ?? []) {
      const m = SAMPLE_ASPECTS[a];
      if (!m?.property || !m.need) continue;
      const cur = out.get(m.property);
      if (cur) {
        if (cur.need === m.need && !cur.samples.includes(s.code)) cur.samples.push(s.code);
        continue; // newest first → an older opposite request does not override
      }
      out.set(m.property, {
        property: m.property,
        need: m.need,
        needLabel: m.needLabel,
        samples: [s.code],
        categories: (Object.entries(CATEGORY_IMPACT) as [MaterialCategory, PropertyKey[]][]).filter(([, ps]) => ps.includes(m.property!)).map(([c]) => c),
      });
    }
  }
  return [...out.values()];
}
