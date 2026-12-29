import type { CustomerRequest, DataSet, LocalDate, Order, Quote, Sample } from './types';
import { executableSteps } from './engines/scheduling';
import { formatLocalDate } from './calendar';
import { shipProgress } from './shipping';

/**
 * The ONE mapping from internal workflow state to what an external customer sees.
 * Internal and customer statuses are never stored separately — customer status is always derived here.
 */

export type CustomerTone = 'neutral' | 'progress' | 'action' | 'done' | 'stopped';

export interface CustomerStatus {
  label: string;
  tone: CustomerTone;
  detail: string;
  /** 0..100 progress for a progress bar */
  progress: number;
  /** What the customer can/should do next (if anything). */
  nextAction: string | null;
}

export function requestCustomerStatus(ds: DataSet, r: CustomerRequest): CustomerStatus {
  switch (r.status) {
    case 'submitted':
      return r.dueBy && new Date(r.dueBy).getTime() < Date.now()
        ? { label: '확인 지연', tone: 'action', detail: '확인이 늦어지고 있습니다. 담당자에게 우선 처리하도록 알렸습니다. 급하시면 전화로 연락 주세요.', progress: 10, nextAction: '필요하면 요청을 취소할 수 있습니다.' }
        : { label: '접수 대기', tone: 'neutral', detail: '담당자가 곧 확인합니다.', progress: 10, nextAction: '필요하면 요청을 취소할 수 있습니다.' };
    case 'received':
    case 'in_progress': {
      if (r.type === 'development' && r.linkedProjectId) {
        const p = ds.projects[r.linkedProjectId];
        const exps = p ? Object.values(ds.experiments).filter((e) => e.projectId === p.id && e.status !== 'cancelled') : [];
        const map: Record<string, CustomerStatus> = {
          intake: { label: '개발 검토 중', tone: 'progress', detail: '요구 물성과 용도를 검토하고 있습니다.', progress: 25, nextAction: null },
          design: { label: '배합 설계 중', tone: 'progress', detail: '승인된 기존 배합과 원료 후보를 비교하고 있습니다.', progress: 40, nextAction: null },
          testing: { label: `시험 진행 중 (${Math.max(1, exps.length)}차)`, tone: 'progress', detail: '시험 결과가 검토되면 다음 단계로 진행합니다.', progress: 60, nextAction: null },
          approved: { label: '개발 승인 · 샘플 준비', tone: 'progress', detail: '연구원 승인이 완료되었습니다.', progress: 80, nextAction: null },
          transferred: { label: '양산 가능', tone: 'done', detail: '양산 제품으로 등록되었습니다. 견적·발주가 가능합니다.', progress: 100, nextAction: '견적을 요청하세요.' },
          dropped: { label: '개발 중단', tone: 'stopped', detail: r.answer || '담당자 회신을 확인해 주세요.', progress: 100, nextAction: null },
        };
        if (p) return map[p.status];
      }
      if (r.type === 'quote' && r.linkedQuoteId) {
        const q = ds.quotes[r.linkedQuoteId];
        if (q && ['draft', 'pending_approval', 'approved'].includes(q.status)) return { label: '견적 작성 중', tone: 'progress', detail: '원가·납기 검토 후 견적을 보내드립니다.', progress: 50, nextAction: null };
      }
      return { label: '검토 중', tone: 'progress', detail: '담당자가 처리하고 있습니다.', progress: 40, nextAction: null };
    }
    case 'answered':
      if (r.type === 'development' && r.linkedProjectId && ds.projects[r.linkedProjectId]) {
        const st = ds.projects[r.linkedProjectId].status;
        if (st === 'transferred') return { label: '양산 가능', tone: 'done', detail: r.answer || '양산 제품으로 등록되었습니다.', progress: 100, nextAction: '견적을 요청하세요.' };
        if (st === 'dropped') return { label: '개발 중단', tone: 'stopped', detail: r.answer, progress: 100, nextAction: null };
      }
      if (r.type === 'quote' && r.linkedQuoteId) {
        const q = ds.quotes[r.linkedQuoteId];
        if (q) return quoteCustomerStatus(q);
      }
      return { label: '회신 완료', tone: 'done', detail: r.answer || '답변을 확인해 주세요.', progress: 100, nextAction: null };
    case 'closed':
      return { label: '완료', tone: 'done', detail: r.answer || '처리가 완료되었습니다.', progress: 100, nextAction: null };
    case 'rejected':
      return { label: '진행 불가', tone: 'stopped', detail: r.rejectReason || '담당자 회신을 확인해 주세요.', progress: 100, nextAction: '조건을 바꿔 다시 요청할 수 있습니다.' };
    case 'cancelled':
      return { label: '취소됨', tone: 'stopped', detail: '요청이 취소되었습니다.', progress: 100, nextAction: null };
  }
}

/** A sent quote past its validity date can no longer be accepted (quote.accept refuses with QUOTE_EXPIRED). */
export function isQuoteExpired(q: Quote, today: LocalDate): boolean {
  return q.status === 'expired' || (q.status === 'sent' && q.validUntil < today);
}

export function quoteCustomerStatus(q: Quote, today?: LocalDate): CustomerStatus {
  if (today && q.status === 'sent' && isQuoteExpired(q, today))
    return { label: '유효기간 만료', tone: 'stopped', detail: `${formatLocalDate(q.validUntil, 'long')}에 유효기간이 끝났습니다.`, progress: 100, nextAction: '같은 제품으로 다시 견적을 요청해 주세요.' };
  switch (q.status) {
    case 'sent':
      return { label: '견적 도착', tone: 'action', detail: `유효기간 ${formatLocalDate(q.validUntil)}까지`, progress: 70, nextAction: '견적을 확인하고 발주 또는 거절해 주세요.' };
    case 'accepted':
      return { label: '발주 완료', tone: 'done', detail: '주문으로 전환되었습니다.', progress: 100, nextAction: null };
    case 'declined':
      return { label: '견적 거절', tone: 'stopped', detail: q.declineReason || '', progress: 100, nextAction: null };
    case 'expired':
      return { label: '유효기간 만료', tone: 'stopped', detail: '다시 요청해 주세요.', progress: 100, nextAction: '견적을 다시 요청할 수 있습니다.' };
    case 'superseded':
      return { label: '수정 견적으로 대체', tone: 'neutral', detail: '최신 견적을 확인해 주세요.', progress: 100, nextAction: null };
    default:
      return { label: '견적 작성 중', tone: 'progress', detail: '', progress: 50, nextAction: null };
  }
}

export function orderCustomerStatus(ds: DataSet, o: Order): CustomerStatus {
  const base = orderStatusCore(ds, o);
  const n = o.customerNotice;
  if (n && n.lateDays > 0 && ['placed', 'confirmed', 'in_production', 'ready_to_ship', 'partially_shipped'].includes(o.status)) {
    return { ...base, label: `${base.label} · 지연 예상`, tone: 'action', detail: `${base.detail ? `${base.detail} · ` : ''}예상 출하 ${n.expectedShip ?? '확인 중'} (약속 납기보다 ${n.lateDays}일 늦어질 수 있습니다)`, nextAction: '담당자가 일정을 조정해 연락드립니다. 급하시면 문의를 남겨 주세요.' };
  }
  return base;
}

function orderStatusCore(ds: DataSet, o: Order): CustomerStatus {
  const steps = executableSteps(ds);
  const wos = Object.values(ds.workOrders).filter((w) => w.status !== 'cancelled' && w.allocations.some((a) => a.orderId === o.id));
  switch (o.status) {
    case 'placed':
      return { label: '발주 접수', tone: 'neutral', detail: '주문 내용을 확인하고 있습니다.', progress: 10, nextAction: '생산 시작 전에는 취소를 요청할 수 있습니다.' };
    case 'confirmed':
      return { label: '주문 확정 · 생산 준비', tone: 'progress', detail: `납기 ${formatLocalDate(o.promisedDate)}`, progress: 25, nextAction: null };
    case 'in_production': {
      if (wos.length && wos.every((w) => w.status === 'completed')) {
        return { label: '부족분 처리 중', tone: 'action', detail: `생산은 끝났지만 주문 수량 일부가 부족해 추가 생산 또는 재고 출하를 검토하고 있습니다 · 납기 ${formatLocalDate(o.promisedDate)}`, progress: 80, nextAction: '담당자가 출하 일정을 안내해 드립니다.' };
      }
      const idx = wos.length ? Math.min(...wos.map((w) => w.currentStepIndex)) : 0;
      const stepName = steps[Math.min(idx, steps.length - 1)]?.name ?? '생산';
      const qc = wos.some((w) => w.status === 'qc_hold');
      const pct = steps.length ? 30 + Math.round((idx / steps.length) * 50) : 50;
      return { label: qc ? '품질 확인 중' : `생산 중 · ${stepName}`, tone: 'progress', detail: `${Math.min(idx + 1, steps.length)}/${steps.length} 공정 · 납기 ${formatLocalDate(o.promisedDate)}`, progress: pct, nextAction: null };
    }
    case 'ready_to_ship':
      return { label: '출하 준비', tone: 'progress', detail: '품질검사를 마치고 출하를 준비하고 있습니다.', progress: 85, nextAction: null };
    case 'partially_shipped': {
      // split delivery: say exactly how much left and how much is still coming (B-03)
      const p = shipProgress(ds, o);
      const moving = [...p.shipments].reverse().find((x) => x.status === 'shipped');
      // the date agreed with the customer for the rest (the latest split that recorded one)
      const restDate = [...p.shipments].reverse().find((x) => x.status !== 'cancelled' && x.consent?.restDate)?.consent?.restDate ?? null;
      const n = (v: number) => v.toLocaleString('ko-KR');
      return {
        label: '부분 출하',
        tone: 'progress',
        detail: `${n(p.shipped)} / ${n(p.ordered)}개 출하 · 남은 ${n(p.unshipped)}개 ${p.prepared > 0 ? '출하 준비 중' : restDate ? `${formatLocalDate(restDate)} 예정(협의)` : '일정 협의 중'}${moving ? ` · ${moving.carrier} ${moving.trackingNo}` : ''}`,
        progress: 80 + Math.round((p.shipped / Math.max(1, p.ordered)) * 12),
        // there is no push notification: say where the customer will see it
        nextAction: moving ? '도착한 분량은 수령 확인을 눌러 주세요. 남은 수량이 출하되면 이 화면에 표시됩니다.' : '남은 수량이 출하되면 이 화면에 표시됩니다.',
      };
    }
    case 'shipped': {
      // with several shipments, point at one still on the way (not the first, which may have arrived)
      const list = o.shipmentIds.map((id) => ds.shipments[id]).filter(Boolean);
      const sh = [...list].reverse().find((x) => x.status === 'shipped') ?? list[list.length - 1];
      const split = list.filter((x) => x.status !== 'cancelled').length > 1;
      const closedNote = o.remainderClosed ? ` · 남은 ${o.remainderClosed.qty.toLocaleString('ko-KR')}개는 협의에 따라 취소` : '';
      return { label: '배송 중', tone: 'progress', detail: `${split ? '아직 도착하지 않은 분량 · ' : ''}${sh ? `${sh.carrier} ${sh.trackingNo}` : ''}${closedNote}`, progress: 92, nextAction: '도착하면 수령 확인을 눌러 주세요.' };
    }
    case 'delivered':
    case 'closed':
      return { label: '납품 완료', tone: 'done', detail: o.remainderClosed ? `협의에 따라 남은 ${o.remainderClosed.qty.toLocaleString('ko-KR')}개를 취소하고 받으신 수량으로 마쳤습니다. 같은 조건으로 재주문할 수 있습니다.` : '같은 조건으로 재주문할 수 있습니다.', progress: 100, nextAction: '재주문' };
    case 'cancelled':
      return { label: '주문 취소', tone: 'stopped', detail: o.cancelReason ?? '', progress: 100, nextAction: null };
  }
}

export function sampleCustomerStatus(s: Sample): CustomerStatus {
  switch (s.status) {
    case 'requested':
      return { label: '샘플 요청 접수', tone: 'neutral', detail: '', progress: 20, nextAction: null };
    case 'preparing':
      return { label: '샘플 준비 중', tone: 'progress', detail: '', progress: 50, nextAction: null };
    case 'shipped':
      return { label: '샘플 발송', tone: 'action', detail: '평가 후 결과를 알려주세요.', progress: 80, nextAction: '샘플 평가 결과 회신' };
    case 'feedback_received':
      // a development sample has no product to quote yet: the next step is the plant's, not a quote request
      return { label: s.feedback === 'approved' ? '샘플 적합' : '샘플 부적합 회신', tone: 'done', detail: s.feedbackNote, progress: 100, nextAction: s.feedback === 'approved' ? (s.productId ? '견적을 요청하세요.' : '담당자가 제품화·견적 일정을 안내드립니다.') : null };
    case 'cancelled':
      return { label: '취소', tone: 'stopped', detail: '', progress: 100, nextAction: null };
  }
}
