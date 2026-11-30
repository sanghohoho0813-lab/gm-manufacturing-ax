import type { Actor, DataSet, PropertyKey, PropertyRange } from '../types';
import { DomainError } from '../money';
import { can } from '../permissions';
import { analyzeQuoteLine, type QuoteLineAnalysis } from '../engines/quoteAnalysis';
import { analyzeCandidates } from '../engines/formulation';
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

const SPOTS: AiSpotId[] = ['dashboard', 'coach', 'planning', 'quote', 'quality', 'inventory', 'formulation', 'reply'];

export function aiAllowed(spot: AiSpotId, actor: Actor, ds: DataSet): boolean {
  const def = aiSpot(spot);
  return !!def && def.types.includes(ds.meta.type) && def.roles.includes(actor.role);
}

function cleanLines(raw: unknown, ds: DataSet): QuoteDraftLine[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 20) throw new DomainError('INVALID_INPUT', '견적 품목을 확인해 주세요.');
  return raw.map((l) => {
    const x = l as Record<string, unknown>;
    const productId = String(x.productId ?? '');
    if (!ds.products[productId]) throw new DomainError('NOT_FOUND', '제품을 찾을 수 없습니다.');
    const qty = Number(x.qty);
    const unitPrice = Number(x.unitPrice);
    if (!Number.isInteger(qty) || qty < 1 || qty > 10_000_000) throw new DomainError('INVALID_INPUT', '수량을 확인해 주세요.');
    if (!Number.isInteger(unitPrice) || unitPrice < 0 || unitPrice > 100_000_000) throw new DomainError('INVALID_INPUT', '단가를 확인해 주세요.');
    return { productId, qty, unitPrice };
  });
}

/**
 * Quote analysis that a role WITHOUT material-price/formula access may receive: per-unit totals,
 * feasibility and merge economics stay; per-material requirement lines (quantities × prices that
 * would reveal the recipe and purchase prices) are removed.
 */
export function sanitizeQuoteAnalysis(a: QuoteLineAnalysis, actor: Actor): QuoteLineAnalysis {
  const hideRecipe = !can(actor.role, 'materialPrice.read') || !can(actor.role, 'formulaLines.read');
  return hideRecipe ? { ...a, cost: { ...a.cost, formulationId: '', requirements: [] } } : a;
}

export function quoteAnalysisFor(ds: DataSet, actor: Actor, nowIso: string, input: { lines: unknown; requestedDate: string | null }): (QuoteLineAnalysis | null)[] {
  if (!can(actor.role, 'cost.read') || !can(actor.role, 'quotes.read')) throw new DomainError('FORBIDDEN', '견적 원가 분석 권한이 없습니다.');
  const lines = cleanLines(input.lines, ds);
  return lines.map((l) => {
    try {
      return sanitizeQuoteAnalysis(analyzeQuoteLine(ds, l.productId, l.qty, l.unitPrice || null, input.requestedDate, nowIso), actor);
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
      return dashboardBriefing(ds, nowIso, { money });
    case 'coach':
      return coachBriefing(ds, nowIso, actor.role);
    case 'planning':
      return planningBriefing(ds, nowIso, { money });
    case 'quality':
      return qualityBriefing(ds, nowIso, { money });
    case 'inventory':
      return inventoryBriefing(ds, nowIso, { money: can(actor.role, 'materialPrice.read') });
    case 'quote': {
      const q = ds.quotes[String(req.quoteId)];
      if (!q) throw new DomainError('NOT_FOUND', '견적을 찾을 수 없습니다.');
      const lines = cleanLines(req.lines, ds);
      const promised = typeof req.promised === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.promised) ? req.promised : null;
      const requested = q.requestId ? ds.requests[q.requestId]?.requestedDueDate ?? null : null;
      const analyses = quoteAnalysisFor(ds, actor, nowIso, { lines, requestedDate: requested ?? promised });
      return quoteBriefing(ds, nowIso, { quoteId: q.id, analyses, lines, promised });
    }
    case 'formulation': {
      const prj = req.projectId ? ds.projects[req.projectId] : null;
      if (req.projectId && !prj) throw new DomainError('NOT_FOUND', '과제를 찾을 수 없습니다.');
      const r = prj
        ? { application: prj.application, targets: prj.targets, targetCostPerKg: prj.targetCostPerKg, excludedTags: prj.excludedTags, projectId: prj.id }
        : req.custom
          ? { application: String(req.custom.application ?? ''), targets: req.custom.targets ?? {}, targetCostPerKg: typeof req.custom.targetCostPerKg === 'number' ? req.custom.targetCostPerKg : null, excludedTags: Array.isArray(req.custom.excludedTags) ? req.custom.excludedTags.map(String).slice(0, 10) : [] }
          : null;
      if (!r) throw new DomainError('INVALID_INPUT', '과제 또는 요구조건을 선택해 주세요.');
      return formulationBriefing(ds, nowIso, { title: prj ? `${prj.code} ${prj.title}` : '직접 입력한 요구조건', candidates: analyzeCandidates(ds, r), targets: r.targets, targetCostPerKg: money ? r.targetCostPerKg : null, money });
    }
    case 'reply': {
      const rq = ds.requests[String(req.requestId)];
      if (!rq) throw new DomainError('NOT_FOUND', '요청을 찾을 수 없습니다.');
      return replyBriefing(ds, nowIso, rq.id);
    }
  }
}
