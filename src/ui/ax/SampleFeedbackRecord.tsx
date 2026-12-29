'use client';
import { useState } from 'react';
import { useCommand, useTenant } from '../data/TenantProvider';
import { Button, ErrorBox, Field, Input, Select, Textarea } from '../components/ui';
import { Modal, useToast } from '../components/overlay';
import { SampleAspectPicker } from '../components/SampleAspectPicker';
import { aspectsFor, type SampleAspect } from '@/domain/sampleFeedback';
import { CONSENT_METHODS, CONSENT_METHOD_LABEL, type ConsentMethod } from '@/domain/shipping';
import type { Sample } from '@/domain/types';

/**
 * (red team round 6) The customer answered by phone / e-mail / visit instead of the portal: staff record the
 * evaluation in the customer's words, with who said it and how. Without this an unanswered sample blocked
 * every later round. Same choices as the portal (SampleAspectPicker).
 */
export function RecordSampleFeedbackButton({ sample }: { sample: Sample }) {
  const { ds, canRun } = useTenant();
  const { run, pending, error, clearError } = useCommand();
  const toast = useToast();
  const [f, setF] = useState<{ ok: boolean; aspects: SampleAspect[]; note: string; method: ConsentMethod; contact: string } | null>(null);
  if (sample.status !== 'shipped' || !canRun('sample.recordFeedback')) return null;
  const invalid = !f || f.contact.trim().length < 1 || (!f.ok && f.aspects.length === 0 && f.note.trim().length < 2) || (f.aspects.includes('other') && f.note.trim().length < 2);
  return (
    <>
      <Button size="sm" variant="ghost" className="mt-2" onClick={() => { clearError(); setF({ ok: false, aspects: [], note: '', method: 'phone', contact: '' }); }} data-testid={`sample-record-${sample.code}`}>
        고객 평가 대신 기록
      </Button>
      <Modal
        open={!!f}
        onClose={() => setF(null)}
        title={`${sample.code} 고객 평가 기록`}
        size="sm"
        testId="sample-record-sheet"
        footer={
          <>
            <Button variant="secondary" onClick={() => setF(null)}>취소</Button>
            <Button
              loading={pending}
              disabled={invalid}
              onClick={async () => {
                if (!f) return;
                const r = await run('sample.recordFeedback', { sampleId: sample.id, feedback: f.ok ? 'approved' : 'rejected', aspects: f.aspects, note: f.note, source: { method: f.method, contact: f.contact } });
                if (r.ok) {
                  setF(null);
                  toast('고객 평가를 기록했습니다. 누가 어떻게 전했는지도 함께 남습니다.');
                }
              }}
              data-testid="sample-record-save"
            >
              기록
            </Button>
          </>
        }
      >
        {f && (
          <div className="space-y-3">
            <ErrorBox error={error} onDismiss={clearError} />
            <p className="text-[0.82rem] text-ink-2">고객이 포털 대신 전화·메일 등으로 알려 준 평가를 <b className="text-ink">고객의 말 그대로</b> 기록합니다. 고객 화면에도 이 평가가 보입니다.</p>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="평가 결과">
              {[true, false].map((ok) => (
                <Button key={String(ok)} variant={f.ok === ok ? 'primary' : 'secondary'} role="radio" aria-checked={f.ok === ok} onClick={() => setF({ ...f, ok })} data-testid={`sample-record-${ok ? 'ok' : 'ng'}`}>
                  {ok ? '적합' : '부적합'}
                </Button>
              ))}
            </div>
            <SampleAspectPicker options={aspectsFor(ds, sample)} value={f.aspects} onChange={(aspects) => setF({ ...f, aspects })} legend={f.ok ? '아쉬운 점(선택)' : '맞지 않았던 점(해당하는 것 모두)'} />
            <Field label={f.aspects.includes('other') || (!f.ok && f.aspects.length === 0) ? '고객 의견 (필수)' : '고객 의견(선택)'} htmlFor="sample-record-note">
              <Textarea id="sample-record-note" value={f.note} maxLength={500} onChange={(e) => setF({ ...f, note: e.target.value })} data-testid="sample-record-note" />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="전달 방법" htmlFor="sample-record-method" required>
                <Select id="sample-record-method" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value as ConsentMethod })}>
                  {CONSENT_METHODS.map((m) => <option key={m} value={m}>{CONSENT_METHOD_LABEL[m]}</option>)}
                </Select>
              </Field>
              <Field label="평가를 전한 고객 담당자" htmlFor="sample-record-contact" required>
                <Input id="sample-record-contact" value={f.contact} maxLength={40} onChange={(e) => setF({ ...f, contact: e.target.value })} placeholder="예: 박구매 과장" data-testid="sample-record-contact" />
              </Field>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
