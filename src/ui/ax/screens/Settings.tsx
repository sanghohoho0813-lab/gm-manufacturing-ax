'use client';

import { PROCESS_TEMPLATES } from '@/config/processTemplates';
import { ScreenSettingsPanel } from '../../shell/ScreenSettings';
import { AI_SPOTS } from '@/config/aiSpots';
import { useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowDown, ArrowUp, CheckCircle2, Download, Upload } from 'lucide-react';
import { useCommand, useTenant } from '../../data/TenantProvider';
import { Badge, Button, Card, CardHeader, DemoBadge, ErrorBox, Field, Input, KeyValue, Notice, PageHeader, Select, Tabs, cx } from '../../components/ui';
import { Modal, useToast } from '../../components/overlay';
import { DataTable } from '../../components/table';
import { CAPABILITIES, COMMAND_PERMISSIONS, ROLE_LABEL } from '@/domain/permissions';
import type { AuditEntry, DataSet, ProcessStepConfig, Role } from '@/domain/types';
import { formatDateTime } from '@/domain/calendar';
import { useAxHref } from '../common';
import { LiveAdmin } from '../../live/LiveAdmin';
import { useFollowUrlTab } from '../../shell/hooks';
import { useAiCallLog } from '../../data/useAiCallLog';
import { QUOTE_TIERS_PER_PRODUCT, AI_CALL_KIND_LABEL, AI_CALL_OUTCOME_LABEL, type AiCallRecord } from '@/domain/aiAudit';

type TabKey = 'display' | 'roles' | 'data' | 'process' | 'rules' | 'ai' | 'assets' | 'audit';
const ROLES: Role[] = ['owner', 'manager', 'sales', 'researcher', 'production', 'quality', 'purchasing', 'customer'];
const MATRIX_ROWS: { label: string; check: (r: Role) => 'Y' | 'P' | 'N' }[] = [
  { label: '전체 매출·마진 보기', check: (r) => (CAPABILITIES[r].includes('margin.read') ? 'Y' : 'N') },
  { label: '원가 보기', check: (r) => (CAPABILITIES[r].includes('cost.read') ? 'Y' : 'N') },
  { label: '원재료 단가 보기', check: (r) => (CAPABILITIES[r].includes('materialPrice.read') ? 'Y' : 'N') },
  { label: '배합비(구성표) 보기', check: (r) => (CAPABILITIES[r].includes('formulaLines.read') ? 'Y' : 'N') },
  { label: '견적 승인(저마진)', check: (r) => (COMMAND_PERMISSIONS['quote.approve'].includes(r) ? 'Y' : 'N') },
  { label: '견적 작성·발송', check: (r) => (COMMAND_PERMISSIONS['quote.send'].includes(r) ? 'Y' : 'N') },
  { label: '공정 실적 입력', check: (r) => (COMMAND_PERMISSIONS['workOrder.recordStep'].includes(r) ? 'Y' : 'N') },
  { label: '품질 판정', check: (r) => (COMMAND_PERMISSIONS['inspection.record'].includes(r) ? 'Y' : 'N') },
  { label: '배합 승인', check: (r) => (COMMAND_PERMISSIONS['formulation.approve'].includes(r) ? 'P' : 'N') },
  { label: '구매 발주', check: (r) => (COMMAND_PERMISSIONS['purchase.order'].includes(r) ? 'Y' : 'N') },
  { label: '감사 이력', check: (r) => (CAPABILITIES[r].includes('audit.read') ? 'Y' : 'N') },
  { label: '본인 거래처 요청·주문', check: (r) => (r === 'customer' ? 'P' : 'Y') },
];

function csvParse(text: string): Record<string, string>[] {
  const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim());
  if (lines.length < 2) return [];
  const head = lines[0].split(',').map((h) => h.trim());
  return lines.slice(1).map((l) => {
    const cells = l.split(',');
    return Object.fromEntries(head.map((h, i) => [h, (cells[i] ?? '').trim()]));
  });
}

export function SettingsScreen() {
  const { ds, profile, mode, canRun, can, staff, member, setMember, reset, rawForExport, replaceAll } = useTenant();
  const sp = useSearchParams();
  const router = useRouter();
  const href = useAxHref();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const [tab, setTab] = useState<TabKey>((sp.get('tab') as TabKey) || 'display');
  useFollowUrlTab<TabKey>(sp.get('tab'), ['display', 'roles', 'data', 'process', 'rules', 'ai', 'assets', 'audit'], 'display', tab, setTab);
  const [steps, setSteps] = useState<ProcessStepConfig[]>(ds.settings.processSteps);
  const [rules, setRules] = useState({ minMarginBp: ds.settings.minMarginBp, targetMarginBp: ds.settings.targetMarginBp, requestSlaHours: ds.settings.requestSlaHours, quoteValidityDays: ds.settings.quoteValidityDays, agedStockDays: ds.settings.agedStockDays, dormantCustomerDays: ds.settings.dormantCustomerDays, reworkCostPerUnit: ds.settings.reworkCostPerUnit });
  const [csv, setCsv] = useState<{ collection: 'customers' | 'materials'; rows: Record<string, string>[] } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const backupRef = useRef<HTMLInputElement>(null);
  const move = (i: number, d: -1 | 1) => setSteps((s) => { const n = [...s]; const j = i + d; if (j < 0 || j >= n.length) return s; [n[i], n[j]] = [n[j], n[i]]; return n; });

  function downloadBackup() {
    const data = rawForExport();
    const blob = new Blob([JSON.stringify({ format: 'gmx-backup', version: 1, exportedAt: new Date().toISOString(), data }, null, 0)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `gmx-${profile.slug}-demo-backup.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast('백업 파일을 내려받았습니다.');
  }
  async function restoreBackup(file: File) {
    try {
      const parsed = JSON.parse(await file.text()) as { format?: string; data?: DataSet };
      if (parsed.format !== 'gmx-backup' || !parsed.data?.meta) throw new Error('백업 파일 형식이 아닙니다.');
      replaceAll(parsed.data);
      toast(`복원했습니다 (요청 ${Object.keys(parsed.data.requests).length}건 · 주문 ${Object.keys(parsed.data.orders).length}건).`);
    } catch (e) {
      toast(e instanceof Error ? e.message : '복원에 실패했습니다.', 'danger');
    }
  }

  return (
    <div>
      <PageHeader title="설정" desc="화면·권한·데이터·공정·운영 기준을 관리합니다. 보이는 모든 선택지는 실제로 동작합니다." />
      <ErrorBox error={error} onDismiss={clearError} />
      <Tabs
        value={tab}
        onChange={(v) => { setTab(v); router.replace(href(`settings?tab=${v}`)); }}
        tabs={[
          { value: 'display', label: '화면' },
          { value: 'roles', label: '사용자·권한' },
          { value: 'data', label: '데모·데이터' },
          { value: 'process', label: '공정 설정' },
          { value: 'rules', label: '운영 기준' },
          { value: 'ai', label: 'AI 상태' },
          { value: 'assets', label: '기술·사업화 자산' },
          ...(can('audit.read') ? [{ value: 'audit' as TabKey, label: '감사 이력', count: ds.audit.length }] : []),
        ]}
      />
      {tab === 'display' && (
        <Card className="p-5">
          <p className="mb-4 text-[0.82rem] text-ink-2">이 화면과 상단 ⚙ 화면 설정은 같은 설정입니다(PC·모바일·미리보기 모두 같은 항목).</p>
          <ScreenSettingsPanel surface="ax" ids={{ view: 'settings-view-toggle', device: 'settings-device-switch', font: 'font-scale', motion: 'settings-motion', themePrefix: 'theme-' }} />
        </Card>
      )}
      {tab === 'roles' && (
        <div className="space-y-5">
          {mode === 'DEMO' && (
            <Card className="p-5">
              <div className="flex flex-wrap items-end gap-3">
                <Field label="시연 역할 전환" htmlFor="role"><Select id="role" value={member.id} onChange={(e) => setMember(e.target.value)} className="w-72">{staff.map((m) => <option key={m.id} value={m.id}>{ROLE_LABEL[m.role]} · {m.name} {m.canApprove && '(승인권자)'}</option>)}</Select></Field>
                <p className="pb-3 text-[0.78rem] text-muted">시연용 역할 전환은 보안 기능이 아닙니다. 운영(LIVE)에서는 서버가 로그인 계정의 역할로만 권한을 판단하고, 원가·배합비 같은 민감 정보는 권한이 없으면 브라우저로 전송하지 않습니다.</p>
              </div>
            </Card>
          )}
          <Card>
            <CardHeader title="역할별 권한표" sub="✓ 허용 · △ 부분(승인권자·본인 데이터만) · × 불가 — 서버 명령 권한과 같은 표에서 생성" />
            <div className="relative overflow-x-auto px-5 pb-5 pt-3">
              <table className="w-full min-w-[760px] text-[0.82rem]" data-testid="permission-matrix">
                <thead><tr><th className="py-2 text-left text-muted">권한</th>{ROLES.map((r) => <th key={r} className="py-2 text-center text-[0.76rem] text-muted">{ROLE_LABEL[r]}</th>)}</tr></thead>
                <tbody>
                  {MATRIX_ROWS.map((row) => (
                    <tr key={row.label} className="border-t border-line">
                      <td className="py-2">{row.label}</td>
                      {ROLES.map((r) => { const v = row.check(r); return <td key={r} className={cx('py-2 text-center font-bold', v === 'Y' ? 'text-success' : v === 'P' ? 'text-warning' : 'text-muted')} aria-label={v === 'Y' ? '허용' : v === 'P' ? '부분' : '불가'}>{v === 'Y' ? '✓' : v === 'P' ? '△' : '×'}</td>; })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
      {tab === 'data' && (
        <div className="grid gap-5 lg:grid-cols-2">
          {mode === 'LIVE' && <div className="lg:col-span-2"><LiveAdmin /></div>}
          <Card className="p-5">
            <div className="mb-3 flex items-center gap-2 font-bold">데이터 상태 {mode === 'DEMO' && <DemoBadge />}</div>
            <KeyValue items={[{ k: '운영 모드', v: mode === 'DEMO' ? 'DEMO (시연 — 브라우저 저장)' : 'LIVE (서버 DB)' }, { k: '데이터 출처', v: mode === 'DEMO' ? '가상 시연 데이터 + 시연 중 입력' : '운영 DB' }, { k: '마지막 업데이트', v: formatDateTime(ds.meta.lastUpdatedAt) }, { k: '데이터 버전', v: `${ds.meta.seedVersion} · rev ${ds.meta.revision}` }, { k: '격리 공간', v: ds.meta.tenantId }]} />
            <div className={mode === 'DEMO' ? 'mt-4 flex flex-wrap gap-2' : 'hidden'}>
              <Button size="sm" variant="secondary" icon={<Download className="h-4 w-4" />} onClick={downloadBackup} data-testid="backup-download">백업 내려받기(JSON)</Button>
              <Button size="sm" variant="secondary" icon={<Upload className="h-4 w-4" />} onClick={() => backupRef.current?.click()}>백업에서 복원</Button>
              <input ref={backupRef} type="file" accept="application/json" className="hidden" onChange={(e) => e.target.files?.[0] && restoreBackup(e.target.files[0])} />
              {mode === 'DEMO' && <Button size="sm" variant="danger" onClick={() => setConfirmReset(true)}>시연 데이터 초기화</Button>}
            </div>
            {mode === 'DEMO' && <p className="mt-2 text-[0.76rem] text-muted" data-testid="backup-files-note">요청 첨부 파일의 내용은 백업 파일에 들어가지 않습니다(이 브라우저에만 저장). 시연 데이터 초기화 때 함께 지워집니다.</p>}
          </Card>
          <Card className="p-5">
            <div className="mb-1 font-bold">CSV 가져오기 (데이터 이관)</div>
            <p className="mb-3 text-[0.78rem] text-muted">미리보기 → 오류 확인 → 전체 저장(한 행이라도 오류면 아무것도 저장하지 않음).</p>
            <div className="flex flex-wrap gap-2">
              <Select className="w-44" defaultValue="customers" id="csvcol" aria-label="가져올 데이터">
                <option value="customers">거래처</option>
                <option value="materials">원재료</option>
              </Select>
              <Button size="sm" variant="secondary" onClick={() => fileRef.current?.click()}>CSV 파일 선택</Button>
              <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const col = (document.getElementById('csvcol') as HTMLSelectElement).value as 'customers' | 'materials'; setCsv({ collection: col, rows: csvParse(await f.text()) }); e.target.value = ''; }} />
              <Button size="sm" variant="ghost" onClick={() => setCsv({ collection: 'customers', rows: csvParse('name,segment,region,grade,contactName,paymentTermsDays\n샘플거래처A(가상),건설자재 유통,경기,B,구매담당,30\n샘플거래처B(가상),인테리어 시공,서울,C,현장소장,45') })}>샘플로 미리보기</Button>
            </div>
            <div className="mt-3 rounded-xl bg-canvas p-3 text-[0.74rem] text-ink-2">
              <div><b>거래처 필드</b> name*, segment, region, grade(A/B/C), contactName, contactPhone, paymentTermsDays</div>
              <div><b>원재료 필드</b> code*, name*, unit(kg/ea), price*, safetyStock, leadTimeDays, orderMultiple, supplier</div>
            </div>
          </Card>
        </div>
      )}
      {tab === 'process' && (
        <Card className="p-5">
          <div className="mb-1 font-bold">제조 공정 (다른 업종에 맞게 이름·순서·능력·비용 변경)</div>
          <p className="mb-4 text-[0.8rem] text-muted">작업 공정 순서: 자재 투입(계량) → 가공(1개 이상) → 품질검사(1개) → 포장. 진행 중인 작업지시가 있으면 순서·구성 변경은 막히고 이름·능력·비용만 바꿀 수 있습니다.</p>
          <ProcessTemplatePicker
            scale={ds.meta.type === 'materials_rnd' ? 6 : 1}
            running={Object.values(ds.workOrders).filter((w) => ['released', 'in_progress', 'qc_hold'].includes(w.status)).length}
            onPick={(next) => setSteps(next)}
          />
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[820px] text-[0.84rem]" data-testid="process-editor">
              <thead className="text-left text-[0.74rem] text-muted"><tr><th className="py-1">순서</th><th>공정 이름</th><th>유형</th><th className="text-right">일 처리능력</th><th className="text-right">단위 가공비</th><th className="text-right">셋업비</th><th className="text-center">사용</th></tr></thead>
              <tbody>
                {steps.map((s, i) => (
                  <tr key={s.id} className="border-t border-line">
                    <td className="py-2"><div className="flex gap-1"><button aria-label="위로" onClick={() => move(i, -1)} className="press rounded p-1 hover:bg-canvas"><ArrowUp className="h-4 w-4" /></button><button aria-label="아래로" onClick={() => move(i, 1)} className="press rounded p-1 hover:bg-canvas"><ArrowDown className="h-4 w-4" /></button></div></td>
                    <td><Input aria-label="공정 이름" className="h-10 w-40" value={s.name} onChange={(e) => setSteps((x) => x.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} /></td>
                    <td><Badge>{{ receiving: '입고', material_issue: '자재 투입', process: '가공', inspection: '검사', packing: '포장', shipping: '출하' }[s.kind]}</Badge></td>
                    <td className="text-right"><Input aria-label="일 처리능력" className="ml-auto h-10 w-28 num text-right" inputMode="numeric" value={s.capacityPerDay} onChange={(e) => setSteps((x) => x.map((y, j) => (j === i ? { ...y, capacityPerDay: Number(e.target.value.replace(/[^0-9]/g, '')) || 0 } : y)))} /></td>
                    <td className="text-right"><Input aria-label="단위 가공비" className="ml-auto h-10 w-24 num text-right" inputMode="numeric" value={s.costPerUnit} onChange={(e) => setSteps((x) => x.map((y, j) => (j === i ? { ...y, costPerUnit: Number(e.target.value.replace(/[^0-9]/g, '')) || 0 } : y)))} /></td>
                    <td className="text-right"><Input aria-label="셋업비" className="ml-auto h-10 w-28 num text-right" inputMode="numeric" value={s.setupCost} onChange={(e) => setSteps((x) => x.map((y, j) => (j === i ? { ...y, setupCost: Number(e.target.value.replace(/[^0-9]/g, '')) || 0 } : y)))} /></td>
                    <td className="text-center"><input type="checkbox" aria-label="사용" checked={s.enabled} onChange={(e) => setSteps((x) => x.map((y, j) => (j === i ? { ...y, enabled: e.target.checked } : y)))} className="h-5 w-5" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {canRun('settings.updateProcessSteps') ? (
            <div className="mt-4 flex gap-2">
              <Button loading={pending} onClick={() => run('settings.updateProcessSteps', { steps }).then((r) => r.ok && toast('공정 설정을 저장했습니다. 원가·일정 계산에 즉시 반영됩니다.'))} data-testid="process-save">저장</Button>
              <Button variant="secondary" onClick={() => setSteps(ds.settings.processSteps)}>되돌리기</Button>
            </div>
          ) : <p className="mt-3 text-[0.8rem] text-muted">대표·관리자만 저장할 수 있습니다.</p>}
        </Card>
      )}
      {tab === 'rules' && (
        <Card className="p-5">
          <div className="grid gap-4 md:grid-cols-3">
            {([['minMarginBp', '최소 마진(bp, 100=1%)'], ['targetMarginBp', '목표 마진(bp)'], ['requestSlaHours', '고객 요청 응답 기준(시간)'], ['quoteValidityDays', '견적 유효기간(일)'], ['agedStockDays', '장기재고 기준(일)'], ['dormantCustomerDays', '장기 미주문 기준(일)'], ['reworkCostPerUnit', '재작업 단가(원/개)']] as const).map(([k, l]) => (
              <Field key={k} label={l} htmlFor={`r-${k}`}><Input id={`r-${k}`} inputMode="numeric" className="num" value={rules[k]} onChange={(e) => setRules((s) => ({ ...s, [k]: Number(e.target.value.replace(/[^0-9]/g, '')) || 0 }))} /></Field>
            ))}
          </div>
          {canRun('settings.update') && <Button className="mt-4" loading={pending} onClick={() => run('settings.update', { patch: rules }).then((r) => r.ok && toast('운영 기준을 저장했습니다.'))} data-testid="rules-save">저장</Button>}
        </Card>
      )}
      {tab === 'ai' && (
        <div className="space-y-4">
          <Notice tone="info" title="AI 버튼 = AI가 맡을 역할이 정해진 위치">지금은 각 버튼이 규칙·최적화·통계 엔진으로 실제 데이터를 정리해 브리핑과 초안을 만듭니다(외부 AI API 미연결, 비용 없음). 승인 후 같은 버튼에 서버 전용 LLM을 연결하면, 같은 근거 묶음으로 문장을 쓰고 질문에 답합니다. 숫자는 항상 계산 엔진에서 나오고 LLM이 만들지 않습니다.</Notice>
          <div className="relative overflow-x-auto rounded-2xl border border-line bg-raised">
            <table className="w-full min-w-[860px] text-[0.82rem]" data-testid="ai-spots">
              <thead className="text-left text-[0.76rem] text-muted"><tr><th className="px-4 py-2">AI 버튼(화면)</th><th>AI가 하는 일</th><th>읽는 데이터</th><th>사람이 결정</th><th className="pr-4">AI 연결 후</th></tr></thead>
              <tbody>
                {AI_SPOTS.filter((x) => x.types.includes(profile.type)).map((x) => (
                  <tr key={x.id} className="border-t border-line align-top">
                    <td className="px-4 py-2.5"><span className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-ai to-ai-2 px-2 py-0.5 text-[0.74rem] font-bold text-white">{x.label}</span><div className="mt-1 text-muted">{x.screen}</div></td>
                    <td className="py-2.5 pr-3">{x.job}</td>
                    <td className="py-2.5 pr-3 text-ink-2">{x.reads.join(', ')}</td>
                    <td className="py-2.5 pr-3 text-ink-2">{x.humanDecides}</td>
                    <td className="py-2.5 pr-4 text-ink-2">{x.next}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[0.78rem] text-muted">AI는 금전·계약·생산·안전에 관한 결정을 스스로 실행하지 않으며, 모든 실행은 담당자가 버튼으로 승인한 명령으로만 기록됩니다. AI 버튼과 견적 원가·납기 분석 호출은 누가·언제·어떤 기능·수량 범위로 실행했는지 기록되며 대표·관리자가 아래에서 확인합니다.</p>
          {can('audit.read') && <AiCallLogView />}
        </div>
      )}
      {tab === 'assets' && (
        <Card className="p-5">
          <KeyValue items={[{ k: '특허', v: profile.type === 'materials_rnd' ? '확인 필요 — 실제 출원·등록 자료 확인 후 등록' : '해당없음' }, { k: '벤처기업확인', v: '확인 필요' }, { k: '연구개발전담부서/기업부설연구소', v: profile.type === 'materials_rnd' ? '확인 필요' : '해당없음' }, { k: '인증(ISO 등)', v: '확인 필요' }]} />
          <p className="mt-3 text-[0.8rem] text-muted">시연 샘플에서는 실제 기업의 기술자산을 임의로 표시하지 않습니다. 실제 도입 시 승인된 자료만 등록합니다.</p>
        </Card>
      )}
      {tab === 'audit' && (
        <DataTable<AuditEntry>
          testId="audit-table"
          rows={[...ds.audit].reverse()}
          rowKey={(a) => a.id}
          search={(a) => `${a.summary} ${a.commandType} ${a.entityType}`}
          columns={[
            { key: 't', header: '시각', primary: true, cell: (a) => formatDateTime(a.at) },
            { key: 'w', header: '처리자', cell: (a) => `${ROLE_LABEL[a.actorRole]} · ${ds.members[a.actorId]?.name ?? a.actorId}` },
            { key: 'c', header: '명령', cell: (a) => a.commandType },
            { key: 's', header: '내용', cell: (a) => `${a.summary} (${a.entityType})` },
          ]}
          empty={{ title: '아직 감사 이력이 없습니다', desc: '시연 중 처리한 모든 변경이 누가·언제·무엇을 바꿨는지와 함께 기록됩니다.' }}
        />
      )}
      <Modal open={!!csv} onClose={() => setCsv(null)} title="가져오기 미리보기" size="lg" footer={<><Button variant="secondary" onClick={() => setCsv(null)}>취소</Button><Button loading={pending} disabled={!csv?.rows.length || !canRun('import.records')} onClick={async () => { if (!csv) return; const r = await run<{ imported: number }>('import.records', { collection: csv.collection, rows: csv.rows }); if (r.ok) { setCsv(null); toast(`${r.result.imported}건을 가져왔습니다.`); } }} data-testid="import-save">전체 저장</Button></>}>
        {csv && (
          <div>
            <p className="mb-2 text-[0.84rem]">{csv.rows.length}행 · 대상 {csv.collection === 'customers' ? '거래처' : '원재료'}</p>
            <div className="max-h-72 overflow-auto rounded-xl border border-line">
              <table className="w-full text-[0.78rem]"><thead className="bg-canvas"><tr>{Object.keys(csv.rows[0] ?? {}).map((h) => <th key={h} className="px-2 py-1 text-left">{h}</th>)}</tr></thead><tbody>{csv.rows.map((r, i) => <tr key={i} className="border-t border-line">{Object.values(r).map((v, j) => <td key={j} className="px-2 py-1">{v}</td>)}</tr>)}</tbody></table>
            </div>
            {error && <p className="mt-2 text-[0.8rem] text-danger">{error.message}</p>}
          </div>
        )}
      </Modal>
      <Modal open={confirmReset} onClose={() => setConfirmReset(false)} title="시연 데이터 초기화" size="sm" footer={<><Button variant="secondary" onClick={() => setConfirmReset(false)}>취소</Button><Button variant="danger" onClick={() => { reset(); setConfirmReset(false); toast('시연 데이터를 초기화했습니다.'); }}>초기화</Button></>}>
        <Notice tone="warning" title={`${profile.companyName} 시연 데이터만 초기화됩니다`}>다른 기업 유형의 데이터는 영향을 받지 않습니다.</Notice>
      </Modal>
    </div>
  );
}

/**
 * B-16: who ran which AI function or quote analysis, when, about which products and quantity range.
 * Bursts (many calls in a short window by one member) are flagged by a fixed rule, not by an AI.
 */
function AiCallLogView() {
  const { ds } = useTenant();
  const log = useAiCallLog(true);
  const productName = (id: string) => ds.products[id]?.name ?? id;
  return (
    <section className="space-y-3" data-testid="ai-calls">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[1.05rem] font-bold">AI·견적 분석 호출 기록 <span className="text-[0.82rem] font-normal text-muted">최근 7일 · {log.calls.length}건</span></h2>
        <span className="text-[0.76rem] text-muted">경고 기준(고정 규칙, 최근 {log.rule.lookbackHours}시간): 한 사람이 ① 한 제품의 수량 범위를 {log.rule.windowMinutes}분 안에 {log.rule.distinctQty}가지 또는 {log.rule.lookbackHours}시간 동안 {log.rule.dayDistinctQty}가지 이상 조회 ② {log.rule.windowMinutes}분 안에 견적 분석 {log.rule.quoteCalls}회 또는 수량 {log.rule.quoteLines}줄 이상, 또는 {log.rule.lookbackHours}시간 동안 {log.rule.dayQuoteCalls}회 이상 ③ {log.rule.windowMinutes}분 안에 AI 기능 {log.rule.calls}회 이상 · 한 번의 분석은 한 제품 수량 단계 {QUOTE_TIERS_PER_PRODUCT}개까지</span>
      </div>
      {log.status === 'loading' && <p className="text-[0.84rem] text-muted">불러오는 중…</p>}
      {log.status === 'error' && <Notice tone="danger" title="호출 기록을 불러오지 못했습니다">잠시 후 다시 열어 주세요. 기록 자체는 서버에 남아 있습니다.</Notice>}
      {log.status === 'forbidden' && <Notice tone="warning" title="대표·관리자만 볼 수 있습니다" />}
      {log.stale && <p className="text-[0.8rem] text-muted" data-testid="ai-log-stale">최신 기록을 다시 불러오지 못해 직전 목록을 보여 주고 있습니다. 잠시 후 자동으로 다시 확인합니다.</p>}
      {log.status === 'ready' && (log.bursts.length > 0 ? (
        log.bursts.map((b) => (
          <Notice key={b.memberId} tone="warning" title={b.reason === 'quantity_sweep' ? `${b.memberName}(${ROLE_LABEL[b.role]}) — ${b.wholeDay ? `최근 ${log.rule.lookbackHours}시간` : `${log.rule.windowMinutes}분 안에`} 한 제품의 수량 범위 ${b.qtyRanges}가지를 조회` : b.reason === 'many_quotes' ? `${b.memberName}(${ROLE_LABEL[b.role]}) — ${b.wholeDay ? `최근 ${log.rule.lookbackHours}시간 견적 분석 ${b.dayQuoteCalls.toLocaleString('ko-KR')}회` : `${log.rule.windowMinutes}분 안에 견적 분석 ${b.quoteCalls.toLocaleString('ko-KR')}회 · 수량 ${b.quoteLines.toLocaleString('ko-KR')}줄`}` : `${b.memberName}(${ROLE_LABEL[b.role]}) — AI 기능 ${b.count}회 / ${log.rule.windowMinutes}분 이내`}>
            <span data-testid="ai-burst">
              {formatDateTime(b.from)} ~ {formatDateTime(b.to)} · {b.kinds.map((k) => AI_CALL_KIND_LABEL[k]).join(', ')}.{' '}
              {b.reason === 'quantity_sweep'
                ? '여러 수량으로 원가 분석을 바꿔 가며 조회했습니다 — 원료 사용량을 추정하는 용도일 수도 있으니 업무 목적(여러 견적 비교 등)을 확인해 보세요.'
                : b.reason === 'many_quotes'
                  ? '견적 분석을 매우 많이 실행했습니다 — 같은 수량 범위 안에서 수량을 바꿔 가며 조회해도 여기에 잡힙니다. 업무 목적을 확인해 보세요.'
                  : 'AI 기능 호출이 많습니다 — 정상 업무일 수 있습니다. 필요하면 사용 목적을 확인해 보세요.'}{' '}
              기록만 하고 자동으로 막지는 않습니다(분당 호출 한도는 별도).
            </span>
          </Notice>
        ))
      ) : (
        <p className="text-[0.84rem] text-ink-2" data-testid="ai-burst-none">최근 {log.rule.lookbackHours}시간 동안 경고 기준을 넘은 구성원이 없습니다.</p>
      ))}
      {log.status === 'ready' && (
        <DataTable<AiCallRecord>
          testId="ai-calls-table"
          rows={log.calls}
          pageSize={50}
          rowKey={(c) => c.id}
          search={(c) => `${c.memberName} ${AI_CALL_KIND_LABEL[c.kind]} ${c.productIds.map(productName).join(' ')}`}
          columns={[
            { key: 't', header: '시각', primary: true, cell: (c) => formatDateTime(c.at) },
            { key: 'w', header: '구성원', cell: (c) => `${c.memberName} · ${ROLE_LABEL[c.role]}` },
            { key: 'k', header: '기능', cell: (c) => AI_CALL_KIND_LABEL[c.kind] },
            { key: 'p', header: '제품 · 수량 범위', cell: (c) => (c.productIds.length ? c.productIds.map((id, i) => { const q = c.qtyBuckets[i] ?? '확인 불가'; return `${productName(id)} · ${q === '확인 불가' ? q : `${q}개`}`; }).join(', ') : '—') },
            { key: 'o', header: '결과', cell: (c) => <Badge tone={c.outcome === 'ok' ? 'neutral' : c.outcome === 'denied' || c.outcome === 'limited' ? 'warning' : 'danger'}>{AI_CALL_OUTCOME_LABEL[c.outcome]}</Badge> },
          ]}
          empty={{ title: '아직 호출 기록이 없습니다', desc: 'AI 버튼이나 견적 화면의 원가·납기 분석을 실행하면 여기에 남습니다.' }}
        />
      )}
    </section>
  );
}

/** B-12: fill the editor with an industry layout; nothing is saved until 저장 (same validation as a manual edit). */
function ProcessTemplatePicker({ scale, running, onPick }: { scale: number; running: number; onPick: (steps: ProcessStepConfig[]) => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <div className="mb-4 rounded-xl border border-line bg-canvas p-3" data-testid="process-templates">
      <div className="text-[0.84rem] font-semibold">업종 공정 템플릿으로 채우기</div>
      <p className="mt-0.5 text-[0.76rem] text-muted">아래 표에만 채워지고 <b>저장을 눌러야 적용</b>됩니다. 능력·비용은 출발점(가상 예시)이니 회사 실제 값으로 바꿔 주세요. 제품별 원재료 구성(배합·부품표)은 바뀌지 않습니다.{running > 0 && ` 지금 진행 중인 작업지시 ${running}건이 있어 공정 구성이 다른 템플릿은 저장되지 않습니다(완료·취소 후 적용).`}</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {PROCESS_TEMPLATES.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => { onPick(t.steps(scale)); setPicked(t.id); }}
            aria-pressed={picked === t.id}
            className={`press min-h-[44px] rounded-xl border p-3 text-left ${picked === t.id ? 'border-primary bg-primary/10' : 'border-line bg-raised hover:bg-canvas'}`}
            data-testid={`process-template-${t.id}`}
          >
            <div className="flex items-center gap-1.5 text-[0.84rem] font-semibold">{picked === t.id && <CheckCircle2 className="h-4 w-4 text-primary" aria-hidden />}{t.name}</div>
            <div className="mt-0.5 text-[0.74rem] text-muted">{t.desc}</div>
          </button>
        ))}
      </div>
      {picked && <p className="mt-2 text-[0.78rem] text-ink-2" data-testid="process-template-picked">“{PROCESS_TEMPLATES.find((t) => t.id === picked)?.name}” 공정을 표에 채웠습니다 — 확인 후 저장하세요.</p>}
    </div>
  );
}
