'use client';
import { useState } from 'react';
import { useCommand, useTenant } from '../data/TenantProvider';
import { Button, ErrorBox, Field, Input, Select, Textarea } from './ui';
import { Modal, useToast } from './overlay';
import { CLAIM_REASONS, CLAIM_REASON_LABEL, claimDeadline, claimableQty } from '@/domain/claims';
import { CONSENT_METHODS, CONSENT_METHOD_LABEL, type ConsentMethod } from '@/domain/shipping';
import { formatLocalDate, toLocalDate } from '@/domain/calendar';
import type { ClaimReason, Shipment } from '@/domain/types';

/**
 * B-03 quality claim: the customer reports a problem with a LOT it received (portal), or staff record one the
 * customer reported by phone / e-mail / visit (AX — with who said it). Same sheet on PC and phone.
 * Quantity is limited to what this shipment delivered of that LOT minus earlier claims on it.
 */
export function ClaimReportButton({ shipment, staff = false, onDone }: { shipment: Shipment; staff?: boolean; onDone?: (claimId: string) => void }) {
  const { ds, canRun, now } = useTenant();
  const { run, pending, error, clearError } = useCommand();
  const toast = useToast();
  const lines = shipment.lines.map((l) => ({ ...l, left: claimableQty(ds, shipment.id, l.productId, l.lotNo) }));
  const [f, setF] = useState<{ line: number; qty: string; reason: ClaimReason | ''; description: string; method: ConsentMethod; contact: string } | null>(null);
  const deadline = claimDeadline(ds, shipment.id);
  const expired = !!deadline && deadline < toLocalDate(now);
  if (!['shipped', 'delivered'].includes(shipment.status) || !canRun('claim.create') || lines.every((l) => l.left <= 0)) return null;
  const sel = f ? lines[f.line] : undefined;
  const qtyN = Number(f?.qty) || 0;
  const invalid = !f || !sel || qtyN < 1 || qtyN > sel.left || !f.reason || f.description.trim().length < 5 || (staff && f.contact.trim().length < 1);
  const first = lines.findIndex((l) => l.left > 0);
  return (
    <>
      <Button size="sm" variant={staff ? 'ghost' : 'secondary'} disabled={expired} onClick={() => { clearError(); setF({ line: first, qty: '', reason: '', description: '', method: 'phone', contact: '' }); }} data-testid={staff ? `claim-record-${shipment.code}` : `claim-report-${shipment.code}`}>
        {staff ? '고객 클레임 대신 기록' : '품질 문의·반품 요청'}
      </Button>
      {expired && !staff && <span className="text-[0.76rem] text-muted">접수 기간({formatLocalDate(deadline)}까지)이 지났습니다 — 담당자에게 연락해 주세요.</span>}
      <Modal
        open={!!f}
        onClose={() => setF(null)}
        title={staff ? `${shipment.code} 고객 클레임 기록` : `${shipment.code} 품질 문의·반품 요청`}
        size="sm"
        testId="claim-report-sheet"
        footer={
          <>
            <Button variant="secondary" onClick={() => setF(null)}>취소</Button>
            <Button
              loading={pending}
              disabled={invalid}
              onClick={async () => {
                if (!f || !sel) return;
                const r = await run<{ claimId: string }>('claim.create', { shipmentId: shipment.id, productId: sel.productId, lotNo: sel.lotNo, qty: qtyN, reason: f.reason, description: f.description, ...(staff ? { source: { method: f.method, contact: f.contact } } : {}) });
                if (r.ok) {
                  setF(null);
                  toast(staff ? '클레임을 기록했습니다. 품질 담당자에게 조사 업무가 만들어졌습니다.' : '접수했습니다. 품질 담당자가 확인한 뒤 이 화면으로 안내해 드립니다.');
                  onDone?.(r.result.claimId);
                }
              }}
              data-testid="claim-report-save"
            >
              {staff ? '기록' : '접수'}
            </Button>
          </>
        }
      >
        {f && sel && (
          <div className="space-y-3">
            <ErrorBox error={error} onDismiss={clearError} />
            {staff && <p className="text-[0.82rem] text-ink-2">고객이 전화·메일 등으로 알려 준 문제를 <b className="text-ink">고객의 말 그대로</b> 기록합니다. 고객 화면에도 이 접수가 보입니다.</p>}
            <fieldset>
              <legend className="mb-1 text-[0.84rem] font-semibold">어느 제품·LOT인가요?</legend>
              <div className="space-y-1.5" role="radiogroup" aria-label="제품·LOT">
                {lines.map((l, i) => (
                  <Button key={`${l.productId}|${l.lotNo}`} variant={f.line === i ? 'primary' : 'secondary'} role="radio" aria-checked={f.line === i} disabled={l.left <= 0} className="w-full justify-between" onClick={() => setF({ ...f, line: i, qty: '' })} data-testid={`claim-line-${i}`}>
                    <span className="truncate">{ds.products[l.productId]?.name ?? '제품'} · LOT {l.lotNo}</span>
                    <span className="num shrink-0">{l.left > 0 ? `최대 ${l.left.toLocaleString('ko-KR')}개` : '접수됨'}</span>
                  </Button>
                ))}
              </div>
            </fieldset>
            <Field label={`문제가 있는 수량 (최대 ${sel.left.toLocaleString('ko-KR')}개)`} htmlFor="claim-qty" required>
              <Input id="claim-qty" inputMode="numeric" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value.replace(/[^0-9]/g, '') })} data-testid="claim-qty" />
            </Field>
            <fieldset>
              <legend className="mb-1 text-[0.84rem] font-semibold">어떤 문제인가요?</legend>
              <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="문제 유형">
                {CLAIM_REASONS.map((k) => (
                  <Button key={k} size="sm" variant={f.reason === k ? 'primary' : 'secondary'} role="radio" aria-checked={f.reason === k} className="min-h-[44px] whitespace-normal text-left" onClick={() => setF({ ...f, reason: k })} data-testid={`claim-reason-${k}`}>
                    {CLAIM_REASON_LABEL[k]}
                  </Button>
                ))}
              </div>
            </fieldset>
            <Field label="증상 설명 (언제·어디서·어떻게)" htmlFor="claim-desc" required>
              <Textarea id="claim-desc" value={f.description} maxLength={1000} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="예: 시공 이틀 뒤에도 일부 구간이 끈적임" data-testid="claim-desc" />
            </Field>
            {staff && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="전달 방법" htmlFor="claim-method" required>
                  <Select id="claim-method" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value as ConsentMethod })}>
                    {CONSENT_METHODS.map((m) => <option key={m} value={m}>{CONSENT_METHOD_LABEL[m]}</option>)}
                  </Select>
                </Field>
                <Field label="알려 준 고객 담당자" htmlFor="claim-contact" required>
                  <Input id="claim-contact" value={f.contact} maxLength={40} onChange={(e) => setF({ ...f, contact: e.target.value })} placeholder="예: 박구매 과장" data-testid="claim-contact" />
                </Field>
              </div>
            )}
            {!staff && <p className="text-[0.78rem] text-muted">반품이 필요하면 담당자가 회수 방법을 안내해 드립니다. 접수 기간: 받은 날부터 1년.</p>}
          </div>
        )}
      </Modal>
    </>
  );
}
