import type { Actor, CostDetail, DataSet, Recommendation, Role } from './types';
import { ENTITY_COLLECTIONS } from './types';
import { DomainError } from './money';
import { customerVisible } from './attachments';
import { lateRisks } from './engines/scheduling';
import { aspectsFor, sampleGoesToResearch } from './sampleFeedback';

/**
 * Permission matrix (default deny). Used by the command layer on every command, by the server
 * before any read (projection), and by the UI only for convenience (hiding is NOT security).
 */

export const ROLE_LABEL: Record<Role, string> = {
  owner: '대표',
  manager: '공장장·관리자',
  sales: '영업·견적',
  researcher: '연구원',
  production: '생산 담당',
  quality: '품질 담당',
  purchasing: '자재·구매',
  customer: '거래처(고객)',
};

const ALL_STAFF: Role[] = ['owner', 'manager', 'sales', 'researcher', 'production', 'quality', 'purchasing'];
const MGMT: Role[] = ['owner', 'manager'];

export const COMMAND_PERMISSIONS: Record<string, Role[]> = {
  // customer portal
  'request.submit': ['customer', 'owner', 'manager', 'sales'],
  'request.cancel': ['customer', 'owner', 'manager', 'sales'],
  // B-02 files on a request (bytes stored beside the record; LIVE only through the upload endpoint)
  'request.attach': ['customer', 'owner', 'manager', 'sales', 'researcher'],
  'request.detach': ['customer', 'owner', 'manager', 'sales', 'researcher'],
  'quote.accept': ['customer'],
  'quote.decline': ['customer'],
  'shipment.confirmReceipt': ['customer'],
  'sample.feedback': ['customer'],
  'sample.recordFeedback': ['owner', 'manager', 'sales', 'researcher'],
  // sales
  'request.receive': ['owner', 'manager', 'sales', 'researcher'],
  'request.answer': ['owner', 'manager', 'sales', 'researcher'],
  'request.reject': ['owner', 'manager', 'sales', 'researcher'],
  'quote.createFromRequest': ['owner', 'manager', 'sales'],
  'quote.update': ['owner', 'manager', 'sales'],
  'quote.submit': ['owner', 'manager', 'sales'],
  'quote.approve': MGMT,
  'quote.returnToDraft': MGMT,
  'quote.send': ['owner', 'manager', 'sales'],
  'quote.revise': ['owner', 'manager', 'sales'],
  'quote.cancel': ['owner', 'manager', 'sales'],
  'order.confirm': ['owner', 'manager', 'sales'],
  'order.cancel': MGMT,
  'order.closeRemainder': MGMT,
  'order.close': ['owner', 'manager', 'sales'],
  'order.readyFromStock': MGMT,
  'customer.create': ['owner', 'manager', 'sales'],
  'customer.update': ['owner', 'manager', 'sales'],
  // production
  'workOrder.create': ['owner', 'manager', 'production'],
  'workOrder.release': ['owner', 'manager', 'production'],
  'workOrder.recordStep': ['owner', 'manager', 'production'],
  'workOrder.correctStep': ['owner', 'manager'],
  'workOrder.cancel': MGMT,
  'workOrder.reprioritize': ['owner', 'manager', 'production'],
  'inspection.record': ['owner', 'manager', 'quality'],
  'inspection.disposition': ['owner', 'manager', 'quality'],
  'shipment.create': ['owner', 'manager', 'production', 'sales'],
  'shipment.cancel': ['owner', 'manager', 'production', 'sales'],
  // B-03 quality claims: the customer (own deliveries) or staff for them; quality decides
  'claim.create': ['owner', 'manager', 'sales', 'quality', 'customer'],
  'claim.cancel': ['owner', 'manager', 'sales', 'quality', 'customer'],
  'claim.start': ['owner', 'manager', 'quality'],
  'claim.setHold': ['owner', 'manager', 'quality'],
  'claim.receiveReturn': ['owner', 'manager', 'quality', 'production'],
  'claim.close': ['owner', 'manager', 'quality'],
  'shipment.ship': ['owner', 'manager', 'production'],
  'shipment.deliver': ['owner', 'manager', 'production', 'sales'],
  // purchasing / inventory
  'purchase.create': ['owner', 'manager', 'purchasing'],
  'purchase.order': ['owner', 'manager', 'purchasing'],
  'purchase.receive': ['owner', 'manager', 'purchasing', 'production'],
  'purchase.cancel': ['owner', 'manager', 'purchasing'],
  'material.updatePrice': ['owner', 'manager', 'purchasing'],
  'inventory.adjust': MGMT,
  'inventory.scrap': ['owner', 'manager', 'quality', 'purchasing'],
  'material.create': ['owner', 'manager', 'purchasing'],
  'product.create': ['owner', 'manager', 'researcher'],
  'product.update': ['owner', 'manager'],
  // R&D (TYPE A)
  'project.create': ['owner', 'manager', 'researcher'],
  'project.update': ['owner', 'manager', 'researcher'],
  'project.transfer': ['owner', 'manager', 'researcher'],
  'formulation.createDraft': ['owner', 'manager', 'researcher'],
  'formulation.startTesting': ['owner', 'manager', 'researcher'],
  'formulation.approve': ['owner', 'manager', 'researcher'],
  'formulation.reject': ['owner', 'manager', 'researcher'],
  'experiment.plan': ['owner', 'manager', 'researcher'],
  'experiment.recordResult': ['owner', 'manager', 'researcher', 'quality'],
  'experiment.review': ['owner', 'manager', 'researcher'],
  'sample.create': ['owner', 'manager', 'researcher', 'sales'],
  'sample.ship': ['owner', 'manager', 'researcher', 'sales', 'production'],
  // work management / evidence
  'task.complete': ALL_STAFF,
  'recommendation.refresh': ALL_STAFF,
  'recommendation.adopt': ALL_STAFF,
  'recommendation.dismiss': ALL_STAFF,
  'recommendation.defer': ALL_STAFF,
  'evidence.verify': ['owner'],
  'settings.update': MGMT,
  'settings.updateProcessSteps': MGMT,
  'settings.lockBaseline': ['owner'],
  'import.records': MGMT,
};

export function canRun(role: Role, commandType: string): boolean {
  const allowed = COMMAND_PERMISSIONS[commandType];
  if (!allowed) return false; // default deny for unknown commands
  return allowed.includes(role);
}

export function assertCanRun(actor: Actor, commandType: string): void {
  if (!canRun(actor.role, commandType)) {
    throw new DomainError('FORBIDDEN', `${ROLE_LABEL[actor.role]} 권한으로는 이 작업을 할 수 없습니다.`, { commandType, role: actor.role });
  }
}

/** Field-level visibility. */
export type Capability =
  | 'cost.read'
  | 'materialPrice.read'
  | 'formulaLines.read'
  | 'margin.read'
  | 'internalNote.read'
  | 'audit.read'
  | 'evidence.read'
  | 'settings.read'
  | 'quotes.read'
  | 'rnd.read';

export const CAPABILITIES: Record<Role, Capability[]> = {
  owner: ['cost.read', 'materialPrice.read', 'formulaLines.read', 'margin.read', 'internalNote.read', 'audit.read', 'evidence.read', 'settings.read', 'quotes.read', 'rnd.read'],
  manager: ['cost.read', 'materialPrice.read', 'formulaLines.read', 'margin.read', 'internalNote.read', 'audit.read', 'evidence.read', 'settings.read', 'quotes.read', 'rnd.read'],
  sales: ['cost.read', 'margin.read', 'internalNote.read', 'evidence.read', 'quotes.read'],
  researcher: ['cost.read', 'materialPrice.read', 'formulaLines.read', 'internalNote.read', 'evidence.read', 'rnd.read'],
  production: ['formulaLines.read', 'internalNote.read', 'evidence.read'],
  quality: ['formulaLines.read', 'internalNote.read', 'evidence.read', 'rnd.read'],
  purchasing: ['materialPrice.read', 'internalNote.read', 'evidence.read'],
  customer: [],
};

/**
 * 3rd red team P1: the quality-loss amount (COPQ) needs unit costs from material prices and formulas plus claim
 * credits (a sales amount). Only roles that see all of them get a correct figure; others would see ₩0 or a partial
 * number, so they get counts only. Same rule in DEMO and LIVE.
 */
export function seesQualityLoss(role: Role): boolean {
  return (['cost.read', 'materialPrice.read', 'formulaLines.read', 'quotes.read'] as const).every((c) => can(role, c));
}

export function can(role: Role, cap: Capability): boolean {
  return CAPABILITIES[role].includes(cap);
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/**
 * Role-based projection of a tenant data set. On the server this runs BEFORE data leaves the
 * process, so sensitive values never reach the browser. Redacted numbers are set to 0 and the
 * UI never renders them (it checks the same capability table).
 */
export function projectDataSet(ds: DataSet, actor: Actor, nowIso: string = new Date().toISOString()): DataSet {
  if (actor.tenantId !== ds.meta.tenantId) throw new DomainError('FORBIDDEN', '다른 회사 데이터에는 접근할 수 없습니다.');
  const role = actor.role;
  const out = clone(ds);
  if (role === 'customer') {
    // honest delivery status: a known delay is shown to the customer (computed on full data, only the result leaves)
    let risks: ReturnType<typeof lateRisks> = [];
    try {
      risks = lateRisks(ds, nowIso).filter((r) => r.customerId === actor.customerId && r.lateDays > 0);
    } catch {
      risks = [];
    }
    for (const o of Object.values(out.orders)) {
      const r = risks.find((x) => x.orderId === o.id);
      o.customerNotice = r ? { expectedShip: r.projectedShip, lateDays: r.lateDays } : null;
    }
    // (re-review R11) who receives a sample evaluation and which choices fit are decided on FULL data (projects and
    // formulations are not in the customer's view) — only the result leaves, so portal and server always agree
    for (const smp of Object.values(out.samples)) {
      if (smp.customerId !== actor.customerId) continue;
      const full = ds.samples[smp.id];
      smp.portalHints = { toResearch: sampleGoesToResearch(ds, full), aspects: aspectsFor(ds, full) };
    }
    // B-19: how many changes the whole company processed is internal (it moves with every other customer's and
    // every staff action) — customers get no revision number
    out.meta = { ...out.meta, revision: 0 };
    const mine = projectForCustomer(out, actor);
    // (re-review) nor when the company last changed anything: "last updated" = newest of what this customer sees
    let last = '';
    for (const c of ENTITY_COLLECTIONS) for (const r of Object.values(mine[c] as Record<string, { updatedAt?: string }>)) if (r.updatedAt && r.updatedAt > last) last = r.updatedAt;
    mine.meta = { ...mine.meta, lastUpdatedAt: last || mine.meta.seededAt || nowIso };
    return mine;
  }

  if (!can(role, 'materialPrice.read')) {
    for (const m of Object.values(out.materials)) m.price = 0;
    out.priceChanges = {};
    for (const e of out.ledger) e.unitPrice = 0;
    for (const po of Object.values(out.purchaseOrders)) po.unitPrice = 0;
    for (const wo of Object.values(out.workOrders)) for (const c of wo.consumedLots) c.unitPrice = 0;
  }
  if (!can(role, 'cost.read')) {
    for (const c of Object.values(out.claims ?? {})) c.cost = null;
    for (const q of Object.values(out.quotes)) { q.approvalReason = q.approvalReason ? '(권한상 숨김)' : null; }
    for (const e of Object.values(out.experiments)) e.costKrw = 0;
    for (const p of Object.values(out.projects)) p.targetCostPerKg = null;
    for (const r of Object.values(out.requests)) if (r.requirement) r.requirement = { ...r.requirement, targetPricePerKg: null };
    out.settings = { ...out.settings, minMarginBp: 0, targetMarginBp: 0, experimentCostKrw: 0, holdingCostRateBpPerYear: 0 };
    for (const q of Object.values(out.quotes)) for (const l of q.lines) { l.unitCostSnapshot = 0; l.costDetailSnapshot = null; }
    for (const o of Object.values(out.orders)) for (const l of o.lines) { l.unitCostSnapshot = 0; l.costDetailSnapshot = null; }
    for (const e of out.ledger) e.unitPrice = 0;
    for (const s of out.settings.processSteps) { s.costPerUnit = 0; s.setupCost = 0; }
    // (re-review) the per-record snapshot of the step costs is hidden the same way as the layout's costs
    for (const r of Object.values(out.stepRecords)) if (r.stepCostPerUnit !== undefined || r.stepSetupCost !== undefined) Object.assign(r, { stepCostPerUnit: 0, stepSetupCost: 0 });
    out.settings.reworkCostPerUnit = 0;
  }
  if (!can(role, 'quotes.read')) {
    for (const q of Object.values(out.quotes)) { for (const l of q.lines) l.unitPrice = 0; q.internalNote = ''; }
    for (const o of Object.values(out.orders)) for (const l of o.lines) l.unitPrice = 0;
    // the credit is a sales amount; scrap values are costs (kept for cost.read roles — same number as DEMO)
    for (const c of Object.values(out.claims)) { c.creditAmount = 0; if (c.cost) c.cost = { ...c.cost, credit: 0 }; }
    for (const p of Object.values(out.products)) p.listPrice = 0;
  }
  if (!can(role, 'formulaLines.read')) {
    for (const f of Object.values(out.formulations)) f.lines = [];
    // (B-23 re-review) a work order's consumed quantity per material ÷ its quantity IS the recipe; no screen of these
    // roles shows it (WorkOrder hides it, the lot trace lists lots only). The stock ledger still carries per-work-order
    // movements — who may see those is the owner's decision (BACKLOG B-25).
    for (const wo of Object.values(out.workOrders)) for (const c of wo.consumedLots) c.qty = 0;
  }
  if (!can(role, 'materialPrice.read') || !can(role, 'formulaLines.read')) {
    // stored cost snapshots: packaging is merged into material (a single packaging item's unit cost IS its
    // purchase price) — the same rule the quote engine applies to its live analysis (recipeRedacted)
    const merge = (d: CostDetail | null): CostDetail | null => (d ? { ...d, material: d.material + d.packaging, packaging: 0 } : d);
    for (const q of Object.values(out.quotes)) for (const l of q.lines) { l.costDetailSnapshot = merge(l.costDetailSnapshot); l.formulationIdSnapshot = null; }
    for (const o of Object.values(out.orders)) for (const l of o.lines) l.costDetailSnapshot = merge(l.costDetailSnapshot);
  }
  if (!can(role, 'internalNote.read')) for (const c of Object.values(out.customers)) c.internalNote = '';
  if (!can(role, 'audit.read')) out.audit = [];
  if (!can(role, 'rnd.read')) {
    // R&D is need-to-know: only production BOMs (approved + linked to a product) remain visible
    out.projects = {};
    out.experiments = {};
    out.samples = Object.fromEntries(Object.entries(out.samples).map(([id, s]) => [id, { ...s, formulationId: null }]));
    out.formulations = Object.fromEntries(Object.entries(out.formulations).filter(([, f]) => f.status === 'approved' && !!f.productId));
  }
  const fullFinance = can(role, 'cost.read') && can(role, 'materialPrice.read') && can(role, 'quotes.read');
  if (!fullFinance) {
    // proof events / recommendations carry business text; redact money for roles without full finance access
    for (const e of out.proofEvents) {
      if (SENSITIVE_EVENT.test(e.eventType) || [e.result, e.decision, e.why, e.trigger].some((t) => MONEY.test(t ?? ''))) {
        e.result = e.result ? '(권한상 숨김)' : '';
        e.decision = e.decision ? '(권한상 숨김)' : '';
        e.why = e.why ? '(권한상 숨김)' : '';
        e.trigger = e.trigger ? '(권한상 숨김)' : '';
      }
      if (e.kpiKey && MONEY_KPI.test(e.kpiKey)) e.kpiValue = null;
    }
    out.recommendations = Object.fromEntries(Object.entries(out.recommendations).filter(([, r]) => r.role === role).map(([id, r]) => [id, can(role, 'cost.read') ? r : redactRecommendation(r)]));
  }
  out.commands = {};
  return out;
}

const SENSITIVE_EVENT = /^(material\.price|quote\.|purchase\.|recommendation\.|import\.)/;
const MONEY = /\d[\d,.]*\s*(원|만원|억|천원)|마진|원가|단가|매출/;
const MONEY_KPI = /cost|loss|krw|margin|price|revenue|value/i;

/** Same money rule the projection applies to stored recommendations — reused by AI briefings. */
export function redactMoneyText(t: string): string {
  return MONEY.test(t) ? '(금액 정보는 권한상 숨김)' : t;
}

function redactRecommendation(r: Recommendation): Recommendation {
  const clean = redactMoneyText;
  return { ...r, reason: clean(r.reason), expectedEffect: clean(r.expectedEffect), inputs: Object.fromEntries(Object.entries(r.inputs).filter(([k, v]) => !MONEY_KPI.test(k) && !/금액|원가|단가|매출|가격/.test(k) && !(typeof v === 'string' && MONEY.test(v)))) };
}

function projectForCustomer(out: DataSet, actor: Actor): DataSet {
  const cid = actor.customerId;
  if (!cid) throw new DomainError('FORBIDDEN', '거래처 계정 정보가 없습니다.');
  const keep = <T extends { customerId?: string | null }>(rec: Record<string, T>) => Object.fromEntries(Object.entries(rec).filter(([, v]) => v.customerId === cid));
  const me = out.customers[cid];
  out.customers = me ? { [cid]: { ...me, internalNote: '', salesRepId: null, grade: 'B', paymentTermsDays: me.paymentTermsDays } } : {};
  out.counters = {};
  out.members = Object.fromEntries(Object.entries(out.members).filter(([id]) => id === actor.userId));
  out.requests = keep(out.requests);
  for (const r of Object.values(out.requests)) {
    r.assigneeId = null;
    // B-02 review P1: internal staff files (cost reviews, formulation notes) never reach the customer
    r.attachments = r.attachments.filter(customerVisible);
  }
  out.quotes = Object.fromEntries(Object.entries(keep(out.quotes)).filter(([, q]) => ['sent', 'accepted', 'declined', 'expired', 'superseded'].includes(q.status)));
  for (const q of Object.values(out.quotes)) {
    q.internalNote = '';
    q.approvalReason = null;
    q.approvedBy = null;
    q.rejectNote = null;
    for (const l of q.lines) { l.unitCostSnapshot = 0; l.costDetailSnapshot = null; l.formulationIdSnapshot = null; }
  }
  out.orders = keep(out.orders);
  for (const o of Object.values(out.orders)) for (const l of o.lines) { l.unitCostSnapshot = 0; l.costDetailSnapshot = null; }
  // a closed remainder: the customer sees that they agreed (who, how, when) — not the plant's reason, memo or staff name
  for (const o of Object.values(out.orders)) if (o.remainderClosed) o.remainderClosed = { ...o.remainderClosed, reason: '', consent: { ...o.remainderClosed.consent, note: '', recordedBy: '' } };
  const myOrderIds = new Set(Object.keys(out.orders));
  out.workOrders = Object.fromEntries(
    Object.entries(out.workOrders)
      .filter(([, w]) => w.allocations.some((a) => myOrderIds.has(a.orderId)))
      .map(([id, w]) => {
        const mine = w.allocations.filter((a) => myOrderIds.has(a.orderId));
        const myQty = mine.reduce((s, a) => s + a.qty, 0);
        // a merged batch must not reveal other customers' volumes
        return [id, { ...w, qty: myQty, goodQty: Math.min(w.goodQty, myQty), formulationId: '', consumedLots: [], note: '', allocations: mine, scrapQty: 0, reworkCount: 0, priority: 0 }];
      }),
  );
  out.shipments = keep(out.shipments);
  // the customer sees that they agreed to a split (who, how, when) — not the plant's internal memo or staff name
  for (const sh of Object.values(out.shipments)) if (sh.consent) sh.consent = { ...sh.consent, note: '', recordedBy: '' };
  out.samples = keep(out.samples);
  for (const s of Object.values(out.samples)) {
    s.formulationId = null;
    // an evaluation staff recorded for the customer: who at the customer said it stays, the staff name does not
    if (s.feedbackSource) s.feedbackSource = { ...s.feedbackSource, recordedBy: '' };
  }
  // quality claims: their own, with the outcome they are told — not the internal finding, cause, hold, costs or staff
  out.claims = Object.fromEntries(
    Object.entries(keep(out.claims)).map(([id, c]) => [id, { ...c, finding: '', cause: null, handlerId: null, lotHold: false, restockQty: 0, scrapQty: 0, lotAction: null, cost: null, reportSource: c.reportSource ? { ...c.reportSource, recordedBy: '' } : null }]),
  );
  const shippedLots = new Set(Object.values(out.shipments).flatMap((s) => s.lines.map((l) => l.lotNo)));
  out.inspections = Object.fromEntries(
    Object.entries(out.inspections)
      .filter(([, i]) => i.coaIssued && shippedLots.has(i.lotNo))
      .map(([id, i]) => [id, { ...i, disposition: null, dispositionReason: '', inspectorId: null }]),
  );
  out.products = Object.fromEntries(Object.entries(out.products).filter(([, p]) => p.isPublic && p.status !== 'discontinued').map(([id, p]) => [id, { ...p, formulationId: null, packaging: [] }]));
  // R&D: only customer-visible project status (no formulation, no targets beyond their own request)
  const myRequestIds = new Set(Object.keys(out.requests));
  out.projects = Object.fromEntries(
    Object.entries(out.projects)
      .filter(([, p]) => p.requestId && myRequestIds.has(p.requestId))
      .map(([id, p]) => [id, { ...p, baseFormulationId: null, leadResearcherId: null, note: '', targetCostPerKg: null }]),
  );
  const myProjectIds = new Set(Object.keys(out.projects));
  out.experiments = Object.fromEntries(
    Object.entries(out.experiments)
      .filter(([, e]) => e.projectId && myProjectIds.has(e.projectId))
      .map(([id, e]) => [id, { ...e, formulationId: '', measured: {}, conditions: { cureTempC: 0, humidityPct: 0, cureDays: 0 }, reviewNote: '', enteredBy: null, reviewedBy: null, costKrw: 0 }]),
  );
  out.materials = {};
  out.priceChanges = {};
  out.formulations = {};
  out.stepRecords = {};
  out.purchaseOrders = {};
  out.tasks = {};
  out.recommendations = {};
  out.ledger = [];
  out.proofEvents = [];
  out.audit = [];
  out.commands = {};
  out.settings = { ...out.settings, processSteps: out.settings.processSteps.map((s) => ({ ...s, costPerUnit: 0, setupCost: 0, capacityPerDay: 0 })), reworkCostPerUnit: 0, minMarginBp: 0, targetMarginBp: 0, experimentCostKrw: 0, holdingCostRateBpPerYear: 0, baselines: {}, defaultScrapRateBp: 0 };
  return out;
}
