import type { DataSet, LocalDate, ProcessStepConfig, WorkOrder } from '../types';
import { addWorkDays, dayNumber, diffDays, isWorkDay, addDays, nextWorkDay, toLocalDate } from '../calendar';
import { shortagesFor, stockPositions } from './inventory';

/**
 * Finite-capacity forward scheduler (OPTIMIZATION-lite heuristic, deterministic).
 *
 *  - Each executable process step has a daily capacity in EA (inspection: lots per day).
 *  - Work orders are scheduled in priority order (higher first), then planned start, then code.
 *  - A step may start on the same day the previous step finishes if capacity remains.
 *  - Ship date = completion + shipping lead (work days).
 *
 * Same inputs ⇒ same schedule (no randomness), so recommendations are reproducible.
 */

export const EXECUTABLE_KINDS: ProcessStepConfig['kind'][] = ['material_issue', 'process', 'inspection', 'packing'];

export function executableSteps(ds: DataSet): ProcessStepConfig[] {
  return ds.settings.processSteps.filter((s) => s.enabled && EXECUTABLE_KINDS.includes(s.kind));
}

export interface ScheduledStep {
  stepId: string;
  name: string;
  start: LocalDate;
  end: LocalDate;
}

export interface ScheduledWorkOrder {
  workOrderId: string;
  code: string;
  productId: string;
  qty: number;
  virtual: boolean;
  steps: ScheduledStep[];
  completion: LocalDate | null;
  shipDate: LocalDate | null;
  /** Earliest promised date among orders allocated to this WO. */
  promisedDate: LocalDate | null;
  lateDays: number;
  /** Materials that block a planned (not yet released) work order. */
  blockedBy: string[];
}

export interface StepLoad {
  stepId: string;
  name: string;
  capacityPerDay: number;
  days: { date: LocalDate; used: number }[];
  utilizationBp: number;
}

export interface Schedule {
  today: LocalDate;
  workOrders: ScheduledWorkOrder[];
  loads: StepLoad[];
  bottleneckStepId: string | null;
}

export interface VirtualWorkOrder {
  id: string;
  productId: string;
  qty: number;
  priority: number;
  plannedStart: LocalDate;
  promisedDate: LocalDate | null;
}

const ACTIVE: WorkOrder['status'][] = ['planned', 'released', 'in_progress', 'qc_hold'];
const HORIZON_DAYS = 180;

function promisedDateFor(ds: DataSet, wo: WorkOrder): LocalDate | null {
  let best: LocalDate | null = null;
  for (const a of wo.allocations) {
    const o = ds.orders[a.orderId];
    if (!o || o.status === 'cancelled') continue;
    if (!best || o.promisedDate < best) best = o.promisedDate;
  }
  return best;
}

export function buildSchedule(
  ds: DataSet,
  nowIso: string,
  opts: { extra?: VirtualWorkOrder[]; overrides?: Record<string, { priority?: number; plannedStart?: LocalDate }>; loadWindowDays?: number } = {},
): Schedule {
  const tz = ds.settings.timezone;
  const workDays = ds.settings.workDays;
  const today = nextWorkDay(toLocalDate(nowIso, tz), workDays);
  const steps = executableSteps(ds);
  const used: Record<string, Record<string, number>> = {};
  for (const s of steps) used[s.id] = {};

  type Item = { id: string; code: string; productId: string; qty: number; priority: number; plannedStart: LocalDate; stepIndex: number; virtual: boolean; promised: LocalDate | null; blockedBy: string[] };
  const items: Item[] = [];
  const positions = stockPositions(ds, 'material');
  for (const wo of Object.values(ds.workOrders)) {
    if (!ACTIVE.includes(wo.status)) continue;
    const ov = opts.overrides?.[wo.id];
    let plannedStart = ov?.plannedStart ?? wo.plannedStart;
    let blockedBy: string[] = [];
    if (wo.status === 'planned') {
      // A planned WO cannot start before missing materials arrive (longest supplier lead time).
      const short = shortagesFor(ds, wo.productId, wo.qty, positions);
      if (short.length) {
        blockedBy = short.map((x) => x.materialId);
        const lead = Math.max(...short.map((x) => ds.materials[x.materialId]?.leadTimeDays ?? 0));
        const ready = addWorkDays(today, lead, workDays);
        if (dayNumber(ready) > dayNumber(plannedStart)) plannedStart = ready;
      }
    }
    items.push({
      id: wo.id,
      code: wo.code,
      productId: wo.productId,
      qty: wo.qty,
      priority: ov?.priority ?? wo.priority,
      plannedStart,
      stepIndex: Math.max(0, wo.currentStepIndex),
      virtual: false,
      promised: promisedDateFor(ds, wo),
      blockedBy,
    });
  }
  for (const v of opts.extra ?? []) {
    items.push({ id: v.id, code: '신규(가상)', productId: v.productId, qty: v.qty, priority: v.priority, plannedStart: v.plannedStart, stepIndex: 0, virtual: true, promised: v.promisedDate, blockedBy: [] });
  }
  items.sort((a, b) => b.priority - a.priority || a.plannedStart.localeCompare(b.plannedStart) || a.code.localeCompare(b.code));

  const result: ScheduledWorkOrder[] = [];
  for (const it of items) {
    let cursor = nextWorkDay(dayNumber(it.plannedStart) > dayNumber(today) ? it.plannedStart : today, workDays);
    const scheduled: ScheduledStep[] = [];
    let failed = false;
    for (let i = it.stepIndex; i < steps.length; i++) {
      const step = steps[i];
      const cap = step.capacityPerDay;
      let start: LocalDate | null = null;
      let day = cursor;
      if (cap <= 0) {
        scheduled.push({ stepId: step.id, name: step.name, start: day, end: day });
        continue;
      }
      if (step.kind === 'inspection') {
        // lot based: one lot consumes one unit of daily capacity
        let guard = 0;
        while ((used[step.id][day] ?? 0) >= cap || !isWorkDay(day, workDays)) {
          day = addDays(day, 1);
          if (++guard > HORIZON_DAYS) { failed = true; break; }
        }
        if (failed) break;
        used[step.id][day] = (used[step.id][day] ?? 0) + 1;
        scheduled.push({ stepId: step.id, name: step.name, start: day, end: day });
        cursor = day;
        continue;
      }
      let remaining = it.qty;
      let guard = 0;
      while (remaining > 0) {
        if (isWorkDay(day, workDays)) {
          const left = cap - (used[step.id][day] ?? 0);
          if (left > 0) {
            const take = Math.min(left, remaining);
            used[step.id][day] = (used[step.id][day] ?? 0) + take;
            remaining -= take;
            if (!start) start = day;
          }
        }
        if (remaining > 0) day = addDays(day, 1);
        if (++guard > HORIZON_DAYS) { failed = true; break; }
      }
      if (failed) break;
      scheduled.push({ stepId: step.id, name: step.name, start: start ?? day, end: day });
      cursor = day;
    }
    const completion = failed ? null : scheduled.length ? scheduled[scheduled.length - 1].end : today;
    const shipDate = completion ? addWorkDays(completion, ds.settings.shippingLeadDays, workDays) : null;
    const lateDays = it.promised && shipDate ? Math.max(0, diffDays(shipDate, it.promised)) : 0;
    result.push({ workOrderId: it.id, code: it.code, productId: it.productId, qty: it.qty, virtual: it.virtual, steps: scheduled, completion, shipDate, promisedDate: it.promised, lateDays, blockedBy: it.blockedBy });
  }

  const window = opts.loadWindowDays ?? 10;
  const loads: StepLoad[] = steps.map((s) => {
    const days: { date: LocalDate; used: number }[] = [];
    let d = today;
    let capTotal = 0;
    let usedTotal = 0;
    while (days.length < window) {
      if (isWorkDay(d, workDays)) {
        const u = used[s.id][d] ?? 0;
        days.push({ date: d, used: u });
        capTotal += s.capacityPerDay;
        usedTotal += u;
      }
      d = addDays(d, 1);
    }
    return { stepId: s.id, name: s.name, capacityPerDay: s.capacityPerDay, days, utilizationBp: capTotal > 0 ? Math.round((usedTotal / capTotal) * 10000) : 0 };
  });
  const capacitySteps = loads.filter((l) => l.capacityPerDay > 0 && steps.find((s) => s.id === l.stepId)?.kind !== 'inspection');
  const bottleneck = capacitySteps.length ? capacitySteps.reduce((a, b) => (b.utilizationBp > a.utilizationBp ? b : a)) : null;
  return { today, workOrders: result, loads, bottleneckStepId: bottleneck && bottleneck.utilizationBp > 0 ? bottleneck.stepId : null };
}

export interface FeasibilityResult {
  productId: string;
  qty: number;
  shortages: ReturnType<typeof shortagesFor>;
  materialReadyDate: LocalDate;
  completion: LocalDate | null;
  shipDate: LocalDate | null;
  requestedDate: LocalDate | null;
  meetsRequest: boolean | null;
  /** If expedited (top priority): new ship date and which existing work orders would slip. */
  expedite: { shipDate: LocalDate | null; slipped: { workOrderId: string; code: string; fromShip: LocalDate | null; toShip: LocalDate | null; newlyLate: boolean }[] } | null;
  reasons: string[];
}

/**
 * Can we produce `qty` of `productId` and ship by `requestedDate`?
 * Material shortages push the earliest start to the longest supplier lead time among short materials.
 */
export function assessFeasibility(ds: DataSet, productId: string, qty: number, requestedDate: LocalDate | null, nowIso: string): FeasibilityResult {
  const tz = ds.settings.timezone;
  const workDays = ds.settings.workDays;
  const today = nextWorkDay(toLocalDate(nowIso, tz), workDays);
  const positions = stockPositions(ds, 'material');
  const shortages = shortagesFor(ds, productId, qty, positions);
  const reasons: string[] = [];
  let materialReadyDate = today;
  if (shortages.length) {
    const maxLead = Math.max(...shortages.map((s) => ds.materials[s.materialId]?.leadTimeDays ?? 0));
    materialReadyDate = addWorkDays(today, maxLead, workDays);
    reasons.push(`원재료 ${shortages.length}종이 부족하여 입고(최대 ${maxLead}영업일) 후 착수할 수 있습니다.`);
  } else {
    reasons.push('필요한 원재료가 모두 가용 재고 안에 있습니다.');
  }
  const virtualId = '__virtual__';
  const base = buildSchedule(ds, nowIso, { extra: [{ id: virtualId, productId, qty, priority: 0, plannedStart: materialReadyDate, promisedDate: requestedDate }] });
  const mine = base.workOrders.find((w) => w.workOrderId === virtualId)!;
  if (base.bottleneckStepId) {
    const l = base.loads.find((x) => x.stepId === base.bottleneckStepId)!;
    reasons.push(`가장 바쁜 공정은 '${l.name}'(향후 10영업일 부하 ${Math.round(l.utilizationBp / 100)}%)입니다.`);
  }
  const meets = requestedDate && mine.shipDate ? dayNumber(mine.shipDate) <= dayNumber(requestedDate) : null;
  let expedite: FeasibilityResult['expedite'] = null;
  if (meets === false) {
    const baseline = buildSchedule(ds, nowIso);
    const fast = buildSchedule(ds, nowIso, { extra: [{ id: virtualId, productId, qty, priority: 1000, plannedStart: materialReadyDate, promisedDate: requestedDate }] });
    const fastMine = fast.workOrders.find((w) => w.workOrderId === virtualId)!;
    const slipped = fast.workOrders
      .filter((w) => !w.virtual)
      .map((w) => {
        const before = baseline.workOrders.find((b) => b.workOrderId === w.workOrderId);
        return { w, before };
      })
      .filter(({ w, before }) => before && w.shipDate !== before.shipDate)
      .map(({ w, before }) => ({
        workOrderId: w.workOrderId,
        code: w.code,
        fromShip: before!.shipDate,
        toShip: w.shipDate,
        newlyLate: w.lateDays > 0 && (before!.lateDays ?? 0) === 0,
      }));
    expedite = { shipDate: fastMine.shipDate, slipped };
    reasons.push(`요청 납기보다 ${mine.shipDate && requestedDate ? diffDays(mine.shipDate, requestedDate) : '?'}일 늦습니다.`);
  }
  return { productId, qty, shortages, materialReadyDate, completion: mine.completion, shipDate: mine.shipDate, requestedDate, meetsRequest: meets, expedite, reasons };
}

export interface LateRisk {
  orderId: string;
  orderCode: string;
  customerId: string;
  promisedDate: LocalDate;
  projectedShip: LocalDate | null;
  lateDays: number;
  cause: string;
}

/** Orders whose projected ship date (from the schedule) is after the promised date, or that are unplanned and close to due. */
export function lateRisks(ds: DataSet, nowIso: string, schedule = buildSchedule(ds, nowIso)): LateRisk[] {
  const out: LateRisk[] = [];
  const today = schedule.today;
  for (const o of Object.values(ds.orders)) {
    if (!['placed', 'confirmed', 'in_production', 'ready_to_ship', 'partially_shipped'].includes(o.status)) continue;
    // a split delivery's remainder: only work orders still running decide its date
    const woIds = Object.values(ds.workOrders).filter((w) => w.status !== 'cancelled' && (o.status !== 'partially_shipped' || w.status !== 'completed') && w.allocations.some((a) => a.orderId === o.id)).map((w) => w.id);
    if (o.status === 'ready_to_ship' || (o.status === 'partially_shipped' && !woIds.length)) {
      if (dayNumber(o.promisedDate) < dayNumber(today)) out.push({ orderId: o.id, orderCode: o.code, customerId: o.customerId, promisedDate: o.promisedDate, projectedShip: today, lateDays: diffDays(today, o.promisedDate), cause: o.status === 'partially_shipped' ? '분할 출하 잔량 — 납기 경과' : '출하 대기 중 납기 경과' });
      continue;
    }
    if (!woIds.length) {
      const leftDays = diffDays(o.promisedDate, today);
      if (leftDays <= 7) out.push({ orderId: o.id, orderCode: o.code, customerId: o.customerId, promisedDate: o.promisedDate, projectedShip: null, lateDays: Math.max(0, -leftDays), cause: `작업지시 미생성 · 납기까지 ${leftDays}일` });
      continue;
    }
    let worst: string | null = null;
    const blocked = new Set<string>();
    for (const id of woIds) {
      const s = schedule.workOrders.find((w) => w.workOrderId === id);
      if (s?.shipDate && (!worst || s.shipDate > worst)) worst = s.shipDate;
      for (const m of s?.blockedBy ?? []) blocked.add(m);
    }
    if (worst && dayNumber(worst) > dayNumber(o.promisedDate)) {
      const cause = blocked.size
        ? `원재료 부족(${[...blocked].map((m) => ds.materials[m]?.name ?? m).join(', ')}) — 입고 후 착수 가능`
        : '공정 부하로 예상 출하일이 납기를 넘습니다';
      out.push({ orderId: o.id, orderCode: o.code, customerId: o.customerId, promisedDate: o.promisedDate, projectedShip: worst, lateDays: diffDays(worst, o.promisedDate), cause });
    }
  }
  return out.sort((a, b) => b.lateDays - a.lateDays);
}

/** Compare two schedules — used for "생산일정 변경 영향 분석". */
export function rescheduleImpact(ds: DataSet, nowIso: string, overrides: Record<string, { priority?: number; plannedStart?: LocalDate }>) {
  const before = buildSchedule(ds, nowIso);
  const after = buildSchedule(ds, nowIso, { overrides });
  return after.workOrders.map((w) => {
    const b = before.workOrders.find((x) => x.workOrderId === w.workOrderId)!;
    return {
      workOrderId: w.workOrderId,
      code: w.code,
      shipBefore: b?.shipDate ?? null,
      shipAfter: w.shipDate,
      deltaDays: b?.shipDate && w.shipDate ? diffDays(w.shipDate, b.shipDate) : 0,
      lateBefore: b?.lateDays ?? 0,
      lateAfter: w.lateDays,
    };
  });
}
