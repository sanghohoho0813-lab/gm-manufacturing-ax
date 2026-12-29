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

/**
 * The R&D project a sample's evaluation goes to: the project made for its request (or linked to it);
 * otherwise an internal project (no request, no other customer) that made the formulation.
 * Never a project made for ANOTHER customer, even if its formulation was the base.
 */
export function sampleProjectId(ds: DataSet, s: Sample): string | null {
  const r = s.requestId ? ds.requests[s.requestId] : undefined;
  if (r?.linkedProjectId && ds.projects[r.linkedProjectId]) return r.linkedProjectId;
  const forRequest = s.requestId ? Object.values(ds.projects).find((p) => p.requestId === s.requestId) : undefined;
  if (forRequest) return forRequest.id;
  // otherwise the project the sample's formulation came from — only if it is internal or for this same customer
  // (re-review R8: a project made for this customer's other request is theirs too)
  const fp = s.formulationId ? ds.formulations[s.formulationId]?.projectId : null;
  const prj = fp ? ds.projects[fp] : undefined;
  if (!prj) return null;
  const owner = prj.customerId ?? (prj.requestId ? ds.requests[prj.requestId]?.customerId ?? null : null);
  return !owner || owner === s.customerId ? prj.id : null;
}

/** True when a researcher will actually receive this evaluation (the sample's project is still open). */
export function sampleGoesToResearch(ds: DataSet, s: Sample): boolean {
  const id = sampleProjectId(ds, s);
  const p = id ? ds.projects[id] : undefined;
  return !!p && !['transferred', 'dropped'].includes(p.status);
}

/** Samples whose evaluation belongs to a project (see sampleProjectId), newest first. */
export function projectSamples(ds: DataSet, projectId: string): Sample[] {
  if (!ds.projects[projectId]) return [];
  return Object.values(ds.samples)
    .filter((s) => sampleProjectId(ds, s) === projectId)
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
 * The properties the customer asked to change, from the LATEST returned evaluation of this project only:
 * a later round that passes (or no longer mentions an issue) clears it — older rounds stay in the history.
 */
export function projectFeedbackFocus(ds: DataSet, projectId: string): FeedbackFocus[] {
  // the newest evaluation PER CUSTOMER: one customer's later pass must not erase another customer's open
  // complaint on a shared internal project (re-review R8), and the same customer's later pass clears its own
  // older complaint even when it came under a new request (red team)
  const newest = new Map<string, Sample>();
  for (const s of projectSamples(ds, projectId)) {
    if (s.status !== 'feedback_received') continue;
    const key = s.customerId ? `c:${s.customerId}` : `r:${s.requestId}`;
    const cur = newest.get(key);
    if (!cur || (s.feedbackAt ?? s.createdAt) > (cur.feedbackAt ?? cur.createdAt)) newest.set(key, s);
  }
  const latest = [...newest.values()].sort((a, b) => (b.feedbackAt ?? b.createdAt).localeCompare(a.feedbackAt ?? a.createdAt));
  // one entry per property AND direction: two customers asking for opposite changes are shown as two items,
  // each with its own samples (red team: B's "faster" sample was listed under A's "slower")
  const out = new Map<string, FeedbackFocus>();
  for (const smp of latest) {
    for (const a of smp.aspects ?? []) {
      const m = SAMPLE_ASPECTS[a];
      if (!m?.property || !m.need) continue;
      const key = `${m.property}|${m.need}`;
      const cur = out.get(key);
      if (cur) {
        if (!cur.samples.includes(smp.code)) cur.samples.push(smp.code);
        continue;
      }
      out.set(key, {
        property: m.property,
        need: m.need,
        needLabel: m.needLabel,
        samples: [smp.code],
        categories: (Object.entries(CATEGORY_IMPACT) as [MaterialCategory, PropertyKey[]][]).filter(([, ps]) => ps.includes(m.property!)).map(([c]) => c),
      });
    }
  }
  return [...out.values()];
}

/**
 * The plain-language choices that make sense for this sample: heat dissipation is offered only for a thermal
 * product or a development aimed at thermal conductivity (red team: an anti-mold sealant offered '방열 부족').
 */
export function aspectsFor(ds: DataSet, s: Sample): SampleAspect[] {
  const product = s.productId ? ds.products[s.productId] : undefined;
  const prjId = sampleProjectId(ds, s);
  const req = s.requestId ? ds.requests[s.requestId] : undefined;
  const thermal =
    !!product?.spec?.thermalCondW ||
    !!(prjId && ds.projects[prjId]?.targets?.thermalCondW) ||
    /방열|열전도|thermal/i.test(`${product?.name ?? ''} ${product?.category ?? ''} ${req?.title ?? ''} ${req?.message ?? ''}`);
  return SAMPLE_ASPECT_KEYS.filter((a) => a !== 'heat_transfer' || thermal);
}
