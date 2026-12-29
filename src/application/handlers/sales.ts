import type { CustomerRequest, PropertyKey, PropertyRange, Quote, QuoteLine, RequestLine, RequestType } from '@/domain/types';
import { DomainError, marginBp } from '@/domain/money';
import { assertTransition } from '@/domain/stateMachines';
import { addDays, dayNumber } from '@/domain/calendar';
import { analyzeQuoteLine } from '@/domain/engines/quoteAnalysis';
import { costBreakdown } from '@/domain/engines/costing';
import { assessFeasibility } from '@/domain/engines/scheduling';
import { PROPERTY_KEYS } from '@/domain/engines/formulation';
import type { Tx } from '../tx';
import { arr, bool, date, int, obj, oneOf, str } from '../validate';
import { cancelLossEvent, closeOpenWork } from './woCleanup';
import { CONSENT_METHODS, CONSENT_METHOD_LABEL, shipProgress } from '@/domain/shipping';

export type Handler = (tx: Tx, payload: Record<string, unknown>) => unknown;

function customerScope(tx: Tx, customerId: string) {
  if (tx.actor.role === 'customer' && tx.actor.customerId !== customerId) {
    throw new DomainError('FORBIDDEN', '다른 거래처의 정보에는 접근할 수 없습니다.');
  }
}

function parseLines(tx: Tx, raw: unknown, opts: { min: number; customer: boolean }): RequestLine[] {
  const lines = arr<Record<string, unknown>>(raw ?? [], '제품·수량', { min: opts.min, max: 20 });
  const seen = new Set<string>();
  return lines.map((l, i) => {
    const productId = str(l.productId, `제품 ${i + 1}`);
    const p = tx.get('products', productId, '제품');
    if (opts.customer && (!p.isPublic || p.status === 'discontinued')) throw new DomainError('FORBIDDEN', '요청할 수 없는 제품입니다.');
    if (seen.has(productId)) throw new DomainError('DUPLICATE_LINE', `${p.name}이(가) 두 번 입력되었습니다.`);
    seen.add(productId);
    const qty = int(l.qty, `${p.name} 수량`, { min: 1, max: 10_000_000 });
    return { productId, qty };
  });
}

function parseTargets(raw: unknown): Partial<Record<PropertyKey, PropertyRange>> {
  const o = obj(raw ?? {}, '목표 물성');
  const out: Partial<Record<PropertyKey, PropertyRange>> = {};
  for (const [k, v] of Object.entries(o)) {
    if (!PROPERTY_KEYS.includes(k as PropertyKey)) continue;
    const r = obj(v, k);
    const range: PropertyRange = {};
    if (r.min !== undefined && r.min !== null && r.min !== '') range.min = Number(r.min);
    if (r.max !== undefined && r.max !== null && r.max !== '') range.max = Number(r.max);
    if ((range.min !== undefined && !Number.isFinite(range.min)) || (range.max !== undefined && !Number.isFinite(range.max))) throw new DomainError('INVALID_NUMBER', '목표 물성 값은 숫자여야 합니다.');
    if (range.min !== undefined && range.max !== undefined && range.min > range.max) throw new DomainError('OUT_OF_RANGE', '목표 물성의 최소값이 최대값보다 큽니다.');
    if (range.min !== undefined || range.max !== undefined) out[k as PropertyKey] = range;
  }
  return out;
}

export const salesHandlers: Record<string, Handler> = {
  'request.submit': (tx, p) => {
    const type = oneOf<RequestType>(p.type, '요청 유형', ['quote', 'sample', 'inquiry', 'development', 'reorder']);
    const customerId = tx.actor.role === 'customer' ? tx.actor.customerId! : str(p.customerId, '거래처');
    tx.get('customers', customerId, '거래처');
    customerScope(tx, customerId);
    if (type === 'development' && tx.ds.meta.type !== 'materials_rnd') throw new DomainError('MODULE_DISABLED', '이 기업 유형에서는 맞춤 개발 요청을 받지 않습니다.');
    const lines = parseLines(tx, p.lines, { min: type === 'quote' || type === 'sample' || type === 'reorder' ? 1 : 0, customer: tx.actor.role === 'customer' });
    const message = str(p.message, '요청 내용', { optional: type !== 'inquiry', max: 2000 });
    const requestedDueDate = date(p.requestedDueDate, '희망 납기', { optional: true, notBefore: tx.today });
    let requirement: CustomerRequest['requirement'] = null;
    if (type === 'development') {
      const r = obj(p.requirement, '개발 요구조건');
      const targets = parseTargets(r.targets);
      if (!Object.keys(targets).length) throw new DomainError('REQUIRED', '목표 물성을 하나 이상 입력해 주세요.');
      requirement = {
        application: str(r.application, '용도', { max: 40 }),
        targets,
        targetPricePerKg: r.targetPricePerKg ? int(r.targetPricePerKg, '희망 단가', { min: 1, max: 10_000_000 }) : null,
        annualVolumeKg: r.annualVolumeKg ? int(r.annualVolumeKg, '연간 예상 물량', { min: 1, max: 1_000_000_000 }) : null,
        excludedTags: Array.isArray(r.excludedTags) ? (r.excludedTags as unknown[]).filter((t): t is string => typeof t === 'string').slice(0, 10) : [],
      };
    }
    // soft duplicate guard: identical open request within 10 minutes
    if (!bool(p.confirmDuplicate)) {
      const sig = JSON.stringify(lines) + type + message;
      const dup = tx.all('requests').find((r) => r.customerId === customerId && r.type === type && r.status === 'submitted' && JSON.stringify(r.lines) + r.type + r.message === sig && new Date(tx.now).getTime() - new Date(r.createdAt).getTime() < 10 * 60_000);
      if (dup) throw new DomainError('DUPLICATE_SUSPECTED', '방금 같은 내용의 요청이 접수되었습니다. 다시 보내시겠습니까?', { requestId: dup.id, code: dup.code });
    }
    const names = lines.map((l) => `${tx.get('products', l.productId).name} ${l.qty.toLocaleString('ko-KR')}개`).join(', ');
    const label = { quote: '견적 요청', sample: '샘플 요청', inquiry: '문의', development: '맞춤 개발 요청', reorder: '재주문 요청' }[type];
    const title = str(p.title, '제목', { optional: true, max: 120 }) || (names ? `${label}: ${names}` : `${label}: ${message.slice(0, 40)}`);
    const req = tx.insert('requests', {
      code: tx.nextCode('REQ'),
      type,
      customerId,
      requesterName: str(p.requesterName, '요청자', { optional: true, max: 60 }) || tx.actor.name,
      title,
      message,
      lines,
      requestedDueDate,
      requirement,
      status: 'submitted',
      assigneeId: null,
      dueBy: new Date(new Date(tx.now).getTime() + tx.ds.settings.requestSlaHours * 3_600_000).toISOString(),
      answer: '',
      linkedQuoteId: null,
      linkedProjectId: null,
      linkedOrderId: null,
      linkedSampleId: null,
      rejectReason: null,
      attachments: Array.isArray(p.attachments) ? (p.attachments as CustomerRequest['attachments']).filter((a) => !!a && typeof a === 'object').slice(0, 5).map((a) => ({ fileId: String(a.fileId).slice(0, 80), name: String(a.name).slice(0, 120), size: Math.max(0, Math.min(Number(a.size) || 0, 20_000_000)), mime: String(a.mime).slice(0, 80) })) : [],
      receivedAt: null,
      answeredAt: null,
    }, '고객 요청 접수');
    tx.insert('tasks', { title: `${label} 처리: ${title}`, kind: 'request', assigneeRole: type === 'development' ? 'researcher' : 'sales', assigneeId: null, refType: 'request', refId: req.id, dueAt: req.dueBy, status: 'open', completedAt: null });
    tx.event({ eventType: 'request.submitted', entityType: 'request', entityId: req.id, trigger: `${label} 접수`, result: `내부 업무함에 ${type === 'development' ? '연구원' : '영업'} 업무 생성` });
    return { requestId: req.id, code: req.code };
  },

  'request.cancel': (tx, p) => {
    const r = tx.get('requests', str(p.requestId, '요청'), '요청');
    customerScope(tx, r.customerId);
    if (!['submitted', 'received'].includes(r.status)) throw new DomainError('INVALID_TRANSITION', '이미 처리 중인 요청은 담당자에게 취소를 요청해 주세요.');
    assertTransition('request', r.status, 'cancelled');
    tx.update('requests', r.id, { status: 'cancelled' }, '요청 취소');
    for (const t of tx.all('tasks').filter((t) => t.refId === r.id && ['open', 'in_progress'].includes(t.status))) tx.update('tasks', t.id, { status: 'cancelled' });
    tx.event({ eventType: 'request.cancelled', entityType: 'request', entityId: r.id, cancelled: true });
    return { ok: true };
  },

  'request.receive': (tx, p) => {
    const r = tx.get('requests', str(p.requestId, '요청'), '요청');
    assertTransition('request', r.status, 'received');
    tx.update('requests', r.id, { status: 'received', assigneeId: tx.actor.userId, receivedAt: tx.now }, '담당자 접수');
    for (const t of tx.all('tasks').filter((t) => t.refId === r.id && t.status === 'open')) tx.update('tasks', t.id, { status: 'in_progress', assigneeId: tx.actor.userId });
    tx.event({ eventType: 'request.received', entityType: 'request', entityId: r.id, kpiKey: 'request_response_hours', kpiValue: Math.round(((new Date(tx.now).getTime() - new Date(r.createdAt).getTime()) / 3_600_000) * 10) / 10 });
    return { ok: true };
  },

  'request.answer': (tx, p) => {
    const r = tx.get('requests', str(p.requestId, '요청'), '요청');
    const answer = str(p.answer, '회신 내용', { min: 2, max: 2000 });
    if (r.status === 'submitted') tx.update('requests', r.id, { status: 'received', receivedAt: tx.now, assigneeId: tx.actor.userId });
    assertTransition('request', tx.get('requests', r.id).status, 'answered');
    tx.update('requests', r.id, { status: 'answered', answer, answeredAt: tx.now }, '고객 회신');
    for (const t of tx.all('tasks').filter((t) => t.refId === r.id && ['open', 'in_progress'].includes(t.status))) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
    tx.event({ eventType: 'request.answered', entityType: 'request', entityId: r.id, result: '고객 화면에 회신 표시' });
    return { ok: true };
  },

  'request.reject': (tx, p) => {
    const r = tx.get('requests', str(p.requestId, '요청'), '요청');
    const reason = str(p.reason, '반려 사유', { min: 2, max: 500 });
    assertTransition('request', r.status, 'rejected');
    tx.update('requests', r.id, { status: 'rejected', rejectReason: reason, answeredAt: tx.now }, '요청 반려');
    for (const t of tx.all('tasks').filter((t) => t.refId === r.id && ['open', 'in_progress'].includes(t.status))) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
    tx.event({ eventType: 'request.rejected', entityType: 'request', entityId: r.id, why: reason });
    return { ok: true };
  },

  'quote.createFromRequest': (tx, p) => {
    const r = tx.get('requests', str(p.requestId, '요청'), '요청');
    if (!['quote', 'reorder', 'sample'].includes(r.type) || !r.lines.length) throw new DomainError('INVALID_INPUT', '제품·수량이 있는 요청만 견적을 만들 수 있습니다.');
    if (r.linkedQuoteId) {
      const existing = tx.find('quotes', r.linkedQuoteId);
      if (existing && !['cancelled', 'superseded', 'declined', 'expired'].includes(existing.status)) throw new DomainError('ALREADY_EXISTS', `이미 진행 중인 견적(${existing.code})이 있습니다.`, { quoteId: existing.id });
    }
    if (['closed', 'rejected', 'cancelled'].includes(r.status)) throw new DomainError('INVALID_TRANSITION', `${r.status === 'cancelled' ? '고객이 취소한' : '종결된'} 요청으로는 견적을 만들 수 없습니다.`);
    if (r.status === 'submitted') tx.update('requests', r.id, { status: 'received', receivedAt: tx.now, assigneeId: tx.actor.userId });
    const reqNow = tx.get('requests', r.id);
    if (reqNow.status !== 'in_progress') assertTransition('request', reqNow.status, 'in_progress');
    const ds = tx.view();
    const reasons: string[] = [];
    let promised: string | null = r.requestedDueDate;
    const lines: QuoteLine[] = r.lines.map((l) => {
      const a = analyzeQuoteLine(ds, l.productId, l.qty, null, r.requestedDueDate, tx.now);
      reasons.push(...a.reasons.slice(0, 3));
      if (a.feasibility.shipDate && (!promised || dayNumber(a.feasibility.shipDate) > dayNumber(promised))) promised = a.feasibility.shipDate;
      return { productId: l.productId, qty: l.qty, unitPrice: a.suggestedPrice, unitCostSnapshot: a.cost.unitCost, costDetailSnapshot: { material: a.cost.unitMaterial, packaging: a.cost.unitPackaging, conversion: a.cost.unitConversion, scrap: a.cost.unitScrap }, formulationIdSnapshot: a.cost.formulationId };
    });
    const q = tx.insert('quotes', {
      code: tx.nextCode('QT'),
      requestId: r.id,
      customerId: r.customerId,
      revision: 1,
      previousQuoteId: null,
      lines,
      promisedDate: promised,
      validUntil: addDays(tx.today, tx.ds.settings.quoteValidityDays),
      status: 'draft',
      approvalReason: null,
      approvedBy: null,
      approvedAt: null,
      sentAt: null,
      decidedAt: null,
      declineReason: null,
      rejectNote: null,
      customerNote: '',
      internalNote: '',
    }, '견적 초안(원가·납기 분석)');
    tx.update('requests', r.id, { status: 'in_progress', linkedQuoteId: q.id });
    tx.event({ eventType: 'quote.created', entityType: 'quote', entityId: q.id, correlationId: r.id, trigger: r.title, decision: `제안가 ${lines.map((l) => l.unitPrice.toLocaleString('ko-KR')).join('/')}원, 납기 ${promised ?? '-'}`, decisionMethod: 'OPTIMIZATION', why: reasons.slice(0, 4).join(' / ') });
    return { quoteId: q.id, code: q.code };
  },

  'quote.update': (tx, p) => {
    const q = tx.get('quotes', str(p.quoteId, '견적'), '견적');
    if (q.status !== 'draft') throw new DomainError('INVALID_TRANSITION', '작성 중인 견적만 수정할 수 있습니다. 개정 견적을 만들어 주세요.');
    const patch: Partial<Quote> = {};
    if (p.lines !== undefined) {
      const raw = arr<Record<string, unknown>>(p.lines, '견적 품목', { min: 1, max: 20 });
      const ds = tx.view();
      const seen = new Set<string>();
      patch.lines = raw.map((l, i) => {
        const productId = str(l.productId, `품목 ${i + 1}`);
        const prod = tx.get('products', productId, '제품');
        if (seen.has(productId)) throw new DomainError('DUPLICATE_LINE', `${prod.name}이(가) 두 번 입력되었습니다. 한 줄로 합쳐 주세요.`);
        seen.add(productId);
        const qty = int(l.qty, '수량', { min: 1, max: 10_000_000 });
        const unitPrice = int(l.unitPrice, '단가', { min: 1, max: 100_000_000 });
        const cb = costBreakdown(ds, productId, qty);
        return { productId, qty, unitPrice, unitCostSnapshot: cb.unitCost, costDetailSnapshot: { material: cb.unitMaterial, packaging: cb.unitPackaging, conversion: cb.unitConversion, scrap: cb.unitScrap }, formulationIdSnapshot: cb.formulationId };
      });
    }
    if (p.promisedDate !== undefined) patch.promisedDate = date(p.promisedDate, '약속 납기', { notBefore: tx.today });
    if (p.validUntil !== undefined) patch.validUntil = date(p.validUntil, '유효기간', { notBefore: tx.today })!;
    if (p.customerNote !== undefined) patch.customerNote = str(p.customerNote, '고객 안내', { optional: true, max: 1000 });
    if (p.internalNote !== undefined) patch.internalNote = str(p.internalNote, '내부 메모', { optional: true, max: 1000 });
    tx.update('quotes', q.id, patch, '견적 수정');
    return { ok: true };
  },

  'quote.submit': (tx, p) => {
    const q = tx.get('quotes', str(p.quoteId, '견적'), '견적');
    assertTransition('quote', q.status, 'approved');
    if (!q.promisedDate) throw new DomainError('REQUIRED', '약속 납기를 입력해 주세요.');
    const ds = tx.view();
    // cost is re-computed on CURRENT prices/BOM so a stale snapshot can never skip the margin rule
    const fresh = q.lines.map((l) => {
      const cb = costBreakdown(ds, l.productId, l.qty);
      return { ...l, unitCostSnapshot: cb.unitCost, costDetailSnapshot: { material: cb.unitMaterial, packaging: cb.unitPackaging, conversion: cb.unitConversion, scrap: cb.unitScrap }, formulationIdSnapshot: cb.formulationId };
    });
    if (fresh.some((l, i) => l.unitCostSnapshot !== q.lines[i].unitCostSnapshot)) tx.update('quotes', q.id, { lines: fresh }, '제출 시점 원가 재계산');
    // delivery conflict check (unless the user explicitly accepts the risk)
    if (!bool(p.acceptDueRisk)) {
      for (const l of q.lines) {
        const f = assessFeasibility(ds, l.productId, l.qty, q.promisedDate, tx.now);
        if (!f.shipDate) throw new DomainError('DUE_CONFLICT', '계획 범위(180일) 안에서 생산 일정을 잡을 수 없는 수량입니다. 분할 납품을 협의하거나 위험을 인지하고 제출해 주세요.', { productId: l.productId, shipDate: null, expediteShipDate: null, slipped: 0 });
        if (f.meetsRequest === false) {
          throw new DomainError('DUE_CONFLICT', `약속 납기(${q.promisedDate})보다 예상 출하일(${f.shipDate})이 늦습니다.`, { productId: l.productId, shipDate: f.shipDate, expediteShipDate: f.expedite?.shipDate ?? null, slipped: f.expedite?.slipped.length ?? 0 });
        }
      }
    }
    const low = fresh.map((l) => ({ l, m: marginBp(l.unitPrice, l.unitCostSnapshot) })).filter((x) => x.m === null || x.m < tx.ds.settings.minMarginBp);
    if (low.length) {
      tx.update('quotes', q.id, { submittedBy: tx.actor.userId, status: 'pending_approval', approvalReason: `마진 ${low.map((x) => ((x.m ?? 0) / 100).toFixed(1) + '%').join(', ')} < 기준 ${(tx.ds.settings.minMarginBp / 100).toFixed(0)}%`, internalNote: bool(p.acceptDueRisk) ? `${q.internalNote} [납기 위험 인지 후 제출]`.trim() : q.internalNote }, '대표 승인 요청');
      tx.insert('tasks', { title: `저마진 견적 승인: ${q.code}`, kind: 'approval', assigneeRole: 'owner', assigneeId: null, refType: 'quote', refId: q.id, dueAt: null, status: 'open', completedAt: null });
      tx.event({ eventType: 'quote.submitted', entityType: 'quote', entityId: q.id, decision: '대표 승인 필요', decisionMethod: 'RULE', why: '최소 마진 기준 미달' });
      return { status: 'pending_approval' };
    }
    tx.update('quotes', q.id, { status: 'approved', approvedBy: tx.actor.userId, approvedAt: tx.now, approvalReason: '마진 기준 충족 — 자동 승인' }, '견적 승인(기준 충족)');
    tx.event({ eventType: 'quote.approved', entityType: 'quote', entityId: q.id, decision: '자동 승인', decisionMethod: 'RULE', why: '마진·납기 기준 충족' });
    return { status: 'approved' };
  },

  'quote.approve': (tx, p) => {
    const q = tx.get('quotes', str(p.quoteId, '견적'), '견적');
    assertTransition('quote', q.status, 'approved');
    if (q.status !== 'pending_approval') throw new DomainError('INVALID_TRANSITION', '승인 대기 중인 견적이 아닙니다.');
    // separation of duties: a manager cannot approve the low-margin quote they submitted (the owner may, audited)
    const submitter = q.submittedBy ?? q.updatedBy; // legacy/seeded quotes: the submit was the last update
    if (submitter === tx.actor.userId && tx.actor.role !== 'owner') throw new DomainError('FORBIDDEN', '본인이 제출한 저마진 견적은 다른 승인권자(대표)가 승인해야 합니다.');
    tx.update('quotes', q.id, { status: 'approved', approvedBy: tx.actor.userId, approvedAt: tx.now }, q.submittedBy === tx.actor.userId ? '대표 승인(본인 제출 — 감사기록)' : '대표 승인');
    for (const t of tx.all('tasks').filter((t) => t.refId === q.id && t.kind === 'approval' && t.status !== 'done')) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
    tx.event({ eventType: 'quote.approved', entityType: 'quote', entityId: q.id, decisionMethod: 'HUMAN', humanApproval: `${tx.actor.name} 승인`, why: q.approvalReason ?? '' });
    return { ok: true };
  },

  'quote.returnToDraft': (tx, p) => {
    const q = tx.get('quotes', str(p.quoteId, '견적'), '견적');
    const note = str(p.note, '반려 사유', { min: 2, max: 500 });
    assertTransition('quote', q.status, 'draft');
    tx.update('quotes', q.id, { status: 'draft', rejectNote: note, approvedBy: null, approvedAt: null }, '견적 반려(재작성)');
    for (const t of tx.all('tasks').filter((t) => t.refId === q.id && t.kind === 'approval' && t.status !== 'done')) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
    tx.event({ eventType: 'quote.returned', entityType: 'quote', entityId: q.id, decisionMethod: 'HUMAN', humanApproval: `${tx.actor.name} 반려`, why: note });
    return { ok: true };
  },

  'quote.send': (tx, p) => {
    const q = tx.get('quotes', str(p.quoteId, '견적'), '견적');
    assertTransition('quote', q.status, 'sent');
    if (dayNumber(q.validUntil) < dayNumber(tx.today)) throw new DomainError('QUOTE_EXPIRED', '유효기간이 지난 견적입니다. 개정해 주세요.');
    tx.update('quotes', q.id, { status: 'sent', sentAt: tx.now }, '고객 발송');
    if (q.requestId) {
      const r = tx.find('requests', q.requestId);
      if (r && ['received', 'in_progress'].includes(r.status)) tx.update('requests', r.id, { status: 'answered', answeredAt: tx.now, answer: `견적 ${q.code}을(를) 보내드렸습니다.` });
      for (const t of tx.all('tasks').filter((t) => t.refId === q.requestId && ['open', 'in_progress'].includes(t.status))) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
    }
    const r = q.requestId ? tx.find('requests', q.requestId) : null;
    tx.event({ eventType: 'quote.sent', entityType: 'quote', entityId: q.id, correlationId: q.requestId ?? q.id, kpiKey: 'quote_response_hours', kpiValue: r ? Math.round(((new Date(tx.now).getTime() - new Date(r.createdAt).getTime()) / 3_600_000) * 10) / 10 : null, result: '고객 화면에 견적 표시' });
    return { ok: true };
  },

  'quote.revise': (tx, p) => {
    const q = tx.get('quotes', str(p.quoteId, '견적'), '견적');
    if (!['sent', 'declined', 'expired'].includes(q.status)) throw new DomainError('INVALID_TRANSITION', '발송·거절·만료된 견적만 개정할 수 있습니다.');
    const dsNow = tx.view();
    const lines = q.lines.map((l) => {
      const cb = costBreakdown(dsNow, l.productId, l.qty);
      return { ...l, unitCostSnapshot: cb.unitCost, costDetailSnapshot: { material: cb.unitMaterial, packaging: cb.unitPackaging, conversion: cb.unitConversion, scrap: cb.unitScrap }, formulationIdSnapshot: cb.formulationId };
    });
    const next = tx.insert('quotes', { ...q, lines, submittedBy: null, id: undefined as unknown as string, code: `${q.code.split('-R')[0]}-R${q.revision + 1}`, revision: q.revision + 1, previousQuoteId: q.id, status: 'draft', approvedBy: null, approvedAt: null, sentAt: null, decidedAt: null, declineReason: null, rejectNote: null, validUntil: addDays(tx.today, tx.ds.settings.quoteValidityDays), approvalReason: null } as never, '개정 견적 작성');
    assertTransition('quote', q.status, 'superseded');
    tx.update('quotes', q.id, { status: 'superseded' }, '개정으로 대체');
    if (q.requestId) {
      const r = tx.find('requests', q.requestId);
      if (r) tx.update('requests', r.id, { linkedQuoteId: next.id, status: r.status === 'answered' ? 'in_progress' : r.status });
    }
    return { quoteId: next.id, code: next.code };
  },

  'quote.cancel': (tx, p) => {
    const q = tx.get('quotes', str(p.quoteId, '견적'), '견적');
    assertTransition('quote', q.status, 'cancelled');
    tx.update('quotes', q.id, { status: 'cancelled', internalNote: `${q.internalNote} [취소: ${str(p.reason, '취소 사유', { min: 2, max: 300 })}]`.trim() }, '견적 취소');
    tx.event({ eventType: 'quote.cancelled', entityType: 'quote', entityId: q.id, cancelled: true });
    return { ok: true };
  },

  'quote.accept': (tx, p) => {
    const q = tx.get('quotes', str(p.quoteId, '견적'), '견적');
    customerScope(tx, q.customerId);
    if (q.status !== 'sent') throw new DomainError('INVALID_TRANSITION', '발송된 견적만 발주할 수 있습니다.');
    if (dayNumber(q.validUntil) < dayNumber(tx.today)) throw new DomainError('QUOTE_EXPIRED', '견적 유효기간이 지났습니다. 다시 견적을 요청해 주세요.');
    assertTransition('quote', q.status, 'accepted');
    tx.update('quotes', q.id, { status: 'accepted', decidedAt: tx.now, customerNote: str(p.note, '메모', { optional: true, max: 500 }) || q.customerNote }, '고객 발주');
    const order = tx.insert('orders', {
      code: tx.nextCode('SO'),
      customerId: q.customerId,
      quoteId: q.id,
      requestId: q.requestId,
      lines: q.lines.map((l) => ({ productId: l.productId, qty: l.qty, unitPrice: l.unitPrice, unitCostSnapshot: l.unitCostSnapshot, costDetailSnapshot: l.costDetailSnapshot })),
      promisedDate: q.promisedDate ?? addDays(tx.today, 14),
      status: 'placed',
      workOrderIds: [],
      shipmentIds: [],
      placedAt: tx.now,
      confirmedAt: null,
      shippedAt: null,
      deliveredAt: null,
      closedAt: null,
      cancelReason: null,
      isReorder: false,
    }, '견적 수락 → 주문 생성');
    if (q.requestId) {
      const r = tx.find('requests', q.requestId);
      if (r) tx.update('requests', r.id, { linkedOrderId: order.id, status: ['answered', 'in_progress'].includes(r.status) ? 'closed' : r.status });
    }
    tx.insert('tasks', { title: `신규 주문 확정: ${order.code}`, kind: 'order', assigneeRole: 'sales', assigneeId: null, refType: 'order', refId: order.id, dueAt: null, status: 'open', completedAt: null });
    tx.event({ eventType: 'quote.accepted', entityType: 'order', entityId: order.id, correlationId: q.requestId ?? q.id, result: `주문 ${order.code} 생성` });
    return { orderId: order.id, code: order.code };
  },

  'quote.decline': (tx, p) => {
    const q = tx.get('quotes', str(p.quoteId, '견적'), '견적');
    customerScope(tx, q.customerId);
    assertTransition('quote', q.status, 'declined');
    const reason = str(p.reason, '거절 사유', { min: 2, max: 300 });
    tx.update('quotes', q.id, { status: 'declined', decidedAt: tx.now, declineReason: reason }, '고객 거절');
    if (bool(p.wantsRevision)) tx.insert('tasks', { title: `수정 견적 요청: ${q.code} (${reason})`, kind: 'revision', assigneeRole: 'sales', assigneeId: null, refType: 'quote', refId: q.id, dueAt: null, status: 'open', completedAt: null });
    tx.event({ eventType: 'quote.declined', entityType: 'quote', entityId: q.id, why: reason });
    return { ok: true };
  },

  'order.confirm': (tx, p) => {
    const o = tx.get('orders', str(p.orderId, '주문'), '주문');
    assertTransition('order', o.status, 'confirmed');
    tx.update('orders', o.id, { status: 'confirmed', confirmedAt: tx.now }, '주문 확정');
    for (const t of tx.all('tasks').filter((t) => t.refId === o.id && ['open', 'in_progress'].includes(t.status))) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
    tx.insert('tasks', { title: `작업지시 생성: ${o.code}`, kind: 'planning', assigneeRole: 'production', assigneeId: null, refType: 'order', refId: o.id, dueAt: null, status: 'open', completedAt: null });
    tx.event({ eventType: 'order.confirmed', entityType: 'order', entityId: o.id });
    return { ok: true };
  },

  'order.cancel': (tx, p) => {
    const o = tx.get('orders', str(p.orderId, '주문'), '주문');
    const reason = str(p.reason, '취소 사유', { min: 2, max: 300 });
    assertTransition('order', o.status, 'cancelled');
    for (const wo of tx.all('workOrders').filter((w) => w.allocations.some((a) => a.orderId === o.id) && !['completed', 'cancelled'].includes(w.status))) {
      const others = wo.allocations.filter((a) => a.orderId !== o.id);
      if (others.length) {
        if (wo.status !== 'planned') throw new DomainError('MERGED_WO_ACTIVE', `${wo.code}은(는) 다른 주문과 통합 생산 중입니다. 생산 관리자가 작업지시 수량을 먼저 조정(취소 후 재계획)해야 주문을 취소할 수 있습니다.`, { workOrderId: wo.id });
        const mine = wo.allocations.filter((a) => a.orderId === o.id).reduce((s, a) => s + a.qty, 0);
        tx.update('workOrders', wo.id, { allocations: others, qty: Math.max(1, wo.qty - mine), note: `${wo.note} [${o.code} 취소로 ${mine.toLocaleString('ko-KR')}개 감량]`.trim() });
      } else {
        releaseReservations(tx, wo.id);
        tx.update('workOrders', wo.id, { status: 'cancelled', cancelReason: `주문 취소: ${reason}` }, '작업지시 취소(주문 취소)');
        closeOpenWork(tx, wo.id, `주문 취소: ${reason}`);
        cancelLossEvent(tx, wo.id, `주문 취소: ${reason}`);
      }
    }
    // a split shipment that was picked but not shipped goes back to stock with the order
    for (const sh of tx.all('shipments').filter((x) => x.orderId === o.id && x.status === 'prepared')) tx.update('shipments', sh.id, { status: 'cancelled' }, `출하 준비 취소(주문 취소): ${reason}`);
    tx.update('orders', o.id, { status: 'cancelled', cancelReason: reason }, '주문 취소');
    tx.event({ eventType: 'order.cancelled', entityType: 'order', entityId: o.id, why: reason, cancelled: true });
    return { ok: true };
  },

  /**
   * (B-03) Close the undelivered remainder of a split order because the customer no longer wants it.
   * Needs the customer's recorded consent; never hides lateness (a past-due order still counts as late).
   */
  'order.closeRemainder': (tx, p) => {
    const o = tx.get('orders', str(p.orderId, '주문'), '주문');
    if (o.status !== 'partially_shipped') throw new DomainError('INVALID_TRANSITION', '일부만 출하된 주문에서만 남은 수량을 닫을 수 있습니다. 출하 전이면 주문 취소를, 전량 출하했다면 마감을 사용하세요.');
    const ds = tx.view();
    const prog = shipProgress(ds, o);
    if (prog.prepared > 0) throw new DomainError('SHIPMENT_PENDING', '준비 중인 출하가 있습니다. 먼저 출하하거나 취소한 뒤 남은 수량을 닫으세요.');
    if (prog.unshipped <= 0) throw new DomainError('INVALID_INPUT', '닫을 남은 수량이 없습니다.');
    const reason = str(p.reason, '사유', { min: 2, max: 300 });
    const c = obj(p.consent, '고객 동의');
    const consent = {
      method: oneOf(c.method, '동의 방법', CONSENT_METHODS),
      contact: str(c.contact, '동의한 고객 담당자', { min: 1, max: 40 }),
      note: str(c.note ?? '', '메모', { max: 200, optional: true }) ?? '',
      recordedBy: tx.actor.name,
      recordedAt: tx.now,
    };
    // work still planned for this order is released; work already running stays a production decision
    const mine = (w: { allocations: { orderId: string }[] }) => w.allocations.some((a) => a.orderId === o.id);
    const active = tx.all('workOrders').filter((w) => mine(w) && !['completed', 'cancelled'].includes(w.status));
    const running = active.find((w) => !['planned', 'released'].includes(w.status));
    if (running) throw new DomainError('WO_ACTIVE', `${running.code}이(가) 이 주문 수량으로 진행 중입니다. 생산 관리자가 먼저 완료하거나 취소해야 남은 수량을 닫을 수 있습니다.`, { workOrderId: running.id });
    for (const wo of active) {
      const others = wo.allocations.filter((a) => a.orderId !== o.id);
      if (others.length) {
        if (wo.status !== 'planned') throw new DomainError('MERGED_WO_ACTIVE', `${wo.code}은(는) 다른 주문과 통합 생산 중입니다. 끝까지 생산해 이 주문 몫을 출하하거나, 생산 관리자가 작업지시를 취소한 뒤(다른 주문은 다시 계획) 남은 수량을 닫을 수 있습니다.`, { workOrderId: wo.id });
        const q = wo.allocations.filter((a) => a.orderId === o.id).reduce((s, a) => s + a.qty, 0);
        tx.update('workOrders', wo.id, { allocations: others, qty: Math.max(1, wo.qty - q), note: `${wo.note} [${o.code} 잔량 취소로 ${q.toLocaleString('ko-KR')}개 감량]`.trim() });
      } else {
        releaseReservations(tx, wo.id);
        tx.update('workOrders', wo.id, { status: 'cancelled', cancelReason: `주문 잔량 취소: ${reason}` }, '작업지시 취소(주문 잔량 취소)');
        closeOpenWork(tx, wo.id, `주문 잔량 취소: ${reason}`);
        cancelLossEvent(tx, wo.id, `주문 잔량 취소: ${reason}`);
      }
    }
    const lines = prog.lines.filter((l) => l.ordered - l.closed - l.shipped > 0).map((l) => ({ productId: l.productId, qty: l.ordered - l.closed - l.shipped }));
    const qty = lines.reduce((s, l) => s + l.qty, 0);
    assertTransition('order', o.status, 'shipped');
    const allArrived = prog.shipments.every((x) => x.status === 'delivered');
    tx.update('orders', o.id, { status: 'shipped', shippedAt: o.shippedAt ?? tx.now, remainderClosed: { lines, qty, reason, consent } }, `남은 ${qty.toLocaleString('ko-KR')}개 취소(고객 동의) — ${prog.shipped.toLocaleString('ko-KR')}개로 종료`);
    if (allArrived) {
      assertTransition('order', 'shipped', 'delivered');
      tx.update('orders', o.id, { status: 'delivered', deliveredAt: tx.now }, '납품 완료(남은 수량 취소)');
    }
    for (const t of tx.all('tasks').filter((t) => t.refId === o.id && (t.kind === 'shipping' || t.kind === 'shortfall') && t.status !== 'done')) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
    // a past-due order stays late; one closed before its due date is left out of the on-time measure
    const late = tx.today > o.promisedDate;
    tx.event({
      eventType: 'order.remainderClosed',
      entityType: 'order',
      entityId: o.id,
      correlationId: o.id,
      decision: `남은 ${qty.toLocaleString('ko-KR')}개 취소`,
      decisionMethod: 'HUMAN',
      humanApproval: `고객 ${consent.contact}(${CONSENT_METHOD_LABEL[consent.method]}) 동의 — 기록 ${tx.actor.name}`,
      why: reason,
      result: late ? '납기 경과 후 종료 — 납기 지연으로 집계' : '납기 전 종료 — 납기 준수 판정에서 제외',
      ...(late ? { kpiKey: 'on_time', kpiValue: 0 } : {}),
    });
    return { ok: true, closedQty: qty, delivered: allArrived };
  },

  'order.close': (tx, p) => {
    const o = tx.get('orders', str(p.orderId, '주문'), '주문');
    assertTransition('order', o.status, 'closed');
    tx.update('orders', o.id, { status: 'closed', closedAt: tx.now }, '주문 마감');
    tx.event({ eventType: 'order.closed', entityType: 'order', entityId: o.id, result: '실제원가 확정' });
    return { ok: true };
  },

  'customer.create': (tx, p) => {
    const name = str(p.name, '거래처명', { min: 2, max: 80 });
    if (tx.all('customers').some((c) => c.name === name)) throw new DomainError('DUPLICATE', '같은 이름의 거래처가 이미 있습니다.');
    const c = tx.insert('customers', { code: tx.nextCode('CUS'), name, segment: str(p.segment, '업종', { max: 40 }), region: str(p.region, '지역', { optional: true, max: 40 }), grade: oneOf(p.grade ?? 'B', '등급', ['A', 'B', 'C'] as const), contactName: str(p.contactName, '담당자', { optional: true, max: 40 }), contactPhone: str(p.contactPhone, '연락처', { optional: true, max: 40 }), paymentTermsDays: int(p.paymentTermsDays ?? 30, '결제 조건', { min: 0, max: 365 }), salesRepId: tx.actor.role === 'sales' ? tx.actor.userId : null, internalNote: '' });
    return { customerId: c.id };
  },

  'customer.update': (tx, p) => {
    const c = tx.get('customers', str(p.customerId, '거래처'), '거래처');
    const patch: Record<string, unknown> = {};
    if (p.internalNote !== undefined) patch.internalNote = str(p.internalNote, '메모', { optional: true, max: 1000 });
    if (p.grade !== undefined) patch.grade = oneOf(p.grade, '등급', ['A', 'B', 'C'] as const);
    if (p.contactName !== undefined) patch.contactName = str(p.contactName, '담당자', { optional: true, max: 40 });
    tx.update('customers', c.id, patch, '거래처 정보 수정');
    return { ok: true };
  },
};

export function releaseReservations(tx: Tx, workOrderId: string): void {
  const ds = tx.view();
  const byMaterial = new Map<string, number>();
  for (const e of ds.ledger) {
    if (e.refId !== workOrderId || e.itemType !== 'material') continue;
    if (e.kind === 'reserve' || e.kind === 'unreserve') byMaterial.set(e.itemId, (byMaterial.get(e.itemId) ?? 0) + e.reservedDelta);
  }
  for (const [itemId, reserved] of byMaterial) {
    if (reserved > 0) tx.ledger({ itemType: 'material', itemId, lotNo: '-', kind: 'unreserve', onHandDelta: 0, reservedDelta: -reserved, unitPrice: 0, refType: 'workOrder', refId: workOrderId });
  }
}
