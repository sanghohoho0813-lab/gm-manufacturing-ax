import { QUOTE_TIERS_PER_PRODUCT } from '../aiAudit';
import type { Actor, DataSet, PropertyKey, PropertyRange, TenantType } from '../types';
import { DomainError } from '../money';
import { can, seesQualityLoss } from '../permissions';
import { analyzeQuoteLine, type QuoteLineAnalysis } from '../engines/quoteAnalysis';
import { analyzeCandidates, PROPERTY_KEYS } from '../engines/formulation';
import { aiSpot, type AiSpotId } from '@/config/aiSpots';
import { coachBriefing, dashboardBriefing, formulationBriefing, inventoryBriefing, planningBriefing, qualityBriefing, quoteBriefing, replyBriefing, type Briefing } from './briefings';

/**
 * ONE dispatcher for every AI action. The DEMO adapter (browser) and the LIVE server call exactly
 * this function, so permission checks, inputs and results are identical. Engines run on the FULL
 * data set (server side in LIVE) and only the briefing — already filtered for the role — leaves.
 */
export type QuoteDraftLine = { productId: string; qty: number; unitPrice: number };

export type AiRequest =
  | { spot: 'dashboard' | 'coach' | 'planning' | 'quality' | 'inventory' }
  | { spot: 'quote'; quoteId: string; lines: QuoteDraftLine[]; promised: string | null }
  | { spot: 'formulation'; projectId?: string | null; custom?: { application: string; targets: Partial<Record<PropertyKey, PropertyRange>>; targetCostPerKg: number | null; excludedTags: string[] } }
  | { spot: 'reply'; requestId: string };

/** Own-property lookup only: ids like "__proto__" or "constructor" must not resolve to built-ins. */
function own<T>(rec: Record<string, T>, id: unknown): T | null {
  const key = typeof id === 'string' ? id : '';
  return key && Object.prototype.hasOwnProperty.call(rec, key) ? rec[key] : null;
}

/** A real calendar date (YYYY-MM-DD) or null — "2026-13-45" is rejected, never silently passed on. */
export function validDate(v: unknown): string | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const [y, m, d] = v.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? v : null;
}

function cleanTargets(raw: unknown): Partial<Record<PropertyKey, PropertyRange>> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new DomainError('INVALID_INPUT', '목표 물성 형식을 확인해 주세요.');
  const out: Partial<Record<PropertyKey, PropertyRange>> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!(PROPERTY_KEYS as string[]).includes(k)) throw new DomainError('INVALID_INPUT', '지원하지 않는 물성 항목입니다.');
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new DomainError('INVALID_INPUT', '목표 물성 범위를 확인해 주세요.');
    const r = v as Record<string, unknown>;
    const range: PropertyRange = {};
    for (const side of ['min', 'max'] as const) {
      if (r[side] === undefined || r[side] === null) continue;
      if (typeof r[side] !== 'number' || !Number.isFinite(r[side])) throw new DomainError('INVALID_INPUT', '목표 물성 값은 숫자여야 합니다.');
      range[side] = r[side] as number;
    }
    if (range.min === undefined && range.max === undefined) continue;
    out[k as PropertyKey] = range;
  }
  return out;
}

const SPOTS: AiSpotId[] = ['dashboard', 'coach', 'planning', 'quote', 'quality', 'inventory', 'formulation', 'reply'];

export function aiAllowedFor(spot: AiSpotId, role: Actor['role'], type: TenantType): boolean {
  const def = aiSpot(spot);
  return !!def && def.types.includes(type) && def.roles.includes(role);
}

export function aiAllowed(spot: AiSpotId, actor: Actor, ds: DataSet): boolean {
  return aiAllowedFor(spot, actor.role, ds.meta.type);
}

/**
 * Cheap checks BEFORE the server loads the whole company data set: unknown spots and roles that may
 * never run the action are refused without any data access. runAiAction re-checks everything.
 */
export function aiPrecheck(req: unknown, actor: Actor, type: TenantType): void {
  const spot = (req as { spot?: unknown } | null)?.spot;
  if (typeof spot !== 'string' || !SPOTS.includes(spot as AiSpotId)) throw new DomainError('INVALID_INPUT', '지원하지 않는 AI 기능입니다.');
  if (!aiAllowedFor(spot as AiSpotId, actor.role, type)) throw new DomainError('FORBIDDEN', '이 역할로는 사용할 수 없는 AI 기능입니다.');
}

export function quotePrecheck(actor: Actor): void {
  if (!can(actor.role, 'cost.read') || !can(actor.role, 'quotes.read')) throw new DomainError('FORBIDDEN', '견적 원가 분석 권한이 없습니다.');
}

function cleanLines(raw: unknown, ds: DataSet): QuoteDraftLine[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 20) throw new DomainError('INVALID_INPUT', '견적 품목을 확인해 주세요.');
  const lines = raw.map((l) => {
    const x = l as Record<string, unknown>;
    const productId = typeof x?.productId === 'string' ? x.productId : '';
    if (!own(ds.products, productId)) throw new DomainError('NOT_FOUND', '제품을 찾을 수 없습니다.');
    const qty = Number(x.qty);
    const unitPrice = Number(x.unitPrice);
    if (!Number.isInteger(qty) || qty < 1 || qty > 10_000_000) throw new DomainError('INVALID_INPUT', '수량을 확인해 주세요.');
    if (!Number.isInteger(unitPrice) || unitPrice < 0 || unitPrice > 100_000_000) throw new DomainError('INVALID_INPUT', '단가를 확인해 주세요.');
    return { productId, qty, unitPrice };
  });
  // (red team) many lines of ONE product in one call probe the cost curve point by point; a real volume-tier
  // quote rarely has more than a handful of steps
  const per = new Map<string, number>();
  for (const l of lines) per.set(l.productId, (per.get(l.productId) ?? 0) + 1);
  if ([...per.values()].some((n) => n > QUOTE_TIERS_PER_PRODUCT)) throw new DomainError('INVALID_INPUT', `한 제품의 수량 단계는 ${QUOTE_TIERS_PER_PRODUCT}개까지 분석합니다. 수량 단계를 줄여 주세요.`);
  return lines;
}

/** Roles without BOTH material-price and formula access get the recipe-redacted analysis (engine-built). */
export function recipeHidden(actor: Actor): boolean {
  return !can(actor.role, 'materialPrice.read') || !can(actor.role, 'formulaLines.read');
}

export function quoteAnalysisFor(ds: DataSet, actor: Actor, nowIso: string, input: { lines: unknown; requestedDate: unknown }): (QuoteLineAnalysis | null)[] {
  quotePrecheck(actor);
  const lines = cleanLines(input.lines, ds);
  const requestedDate = validDate(input.requestedDate);
  if (input.requestedDate != null && input.requestedDate !== '' && !requestedDate) throw new DomainError('INVALID_INPUT', '납기 날짜를 확인해 주세요.');
  return lines.map((l) => {
    try {
      return analyzeQuoteLine(ds, l.productId, l.qty, l.unitPrice || null, requestedDate, nowIso, { redactRecipe: recipeHidden(actor) });
    } catch {
      return null;
    }
  });
}

export function runAiAction(ds: DataSet, actor: Actor, nowIso: string, req: AiRequest): Briefing {
  if (!req || !SPOTS.includes(req.spot)) throw new DomainError('INVALID_INPUT', '지원하지 않는 AI 기능입니다.');
  if (actor.tenantId !== ds.meta.tenantId) throw new DomainError('FORBIDDEN', '다른 회사 데이터에는 접근할 수 없습니다.');
  if (!aiAllowed(req.spot, actor, ds)) throw new DomainError('FORBIDDEN', '이 역할로는 사용할 수 없는 AI 기능입니다.');
  const money = can(actor.role, 'cost.read');
  switch (req.spot) {
    case 'dashboard':
      return dashboardBriefing(ds, nowIso, { money, lossMoney: seesQualityLoss(actor.role) });
    case 'coach':
      return coachBriefing(ds, nowIso, actor.role, { money });
    case 'planning':
      return planningBriefing(ds, nowIso, { money });
    case 'quality':
      return qualityBriefing(ds, nowIso, { money: seesQualityLoss(actor.role) });
    case 'inventory':
      return inventoryBriefing(ds, nowIso, { money: can(actor.role, 'materialPrice.read') });
    case 'quote': {
      const q = own(ds.quotes, req.quoteId);
      if (!q) throw new DomainError('NOT_FOUND', '견적을 찾을 수 없습니다.');
      const lines = cleanLines(req.lines, ds);
      const promised = validDate(req.promised);
      const requested = validDate(q.requestId ? own(ds.requests, q.requestId)?.requestedDueDate : null);
      const analyses = quoteAnalysisFor(ds, actor, nowIso, { lines, requestedDate: requested ?? promised });
      return quoteBriefing(ds, nowIso, { quoteId: q.id, analyses, lines, promised });
    }
    case 'formulation': {
      const prj = req.projectId ? own(ds.projects, req.projectId) : null;
      if (req.projectId && !prj) throw new DomainError('NOT_FOUND', '과제를 찾을 수 없습니다.');
      const r = prj
        ? { application: prj.application, targets: prj.targets, targetCostPerKg: prj.targetCostPerKg, excludedTags: prj.excludedTags, projectId: prj.id }
        : req.custom
          ? { application: String(req.custom.application ?? '').slice(0, 200), targets: cleanTargets(req.custom.targets), targetCostPerKg: typeof req.custom.targetCostPerKg === 'number' && Number.isFinite(req.custom.targetCostPerKg) && req.custom.targetCostPerKg >= 0 ? req.custom.targetCostPerKg : null, excludedTags: Array.isArray(req.custom.excludedTags) ? req.custom.excludedTags.map(String).slice(0, 10) : [] }
          : null;
      if (!r) throw new DomainError('INVALID_INPUT', '과제 또는 요구조건을 선택해 주세요.');
      return formulationBriefing(ds, nowIso, { title: prj ? `${prj.code} ${prj.title}` : '직접 입력한 요구조건', candidates: analyzeCandidates(ds, r), targets: r.targets, targetCostPerKg: money ? r.targetCostPerKg : null, money });
    }
    case 'reply': {
      const rq = own(ds.requests, req.requestId);
      if (!rq) throw new DomainError('NOT_FOUND', '요청을 찾을 수 없습니다.');
      return replyBriefing(ds, nowIso, rq.id);
    }
  }
}
