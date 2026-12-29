'use client';

import { useState } from 'react';
import { Download, Plus, Trash2 } from 'lucide-react';
import { useCommand, useTenant } from '../data/TenantProvider';
import { Badge, Button, Card, CardHeader, ErrorBox, Field, Input, Notice, Select } from '../components/ui';
import { useToast } from '../components/overlay';
import { ROLE_LABEL } from '@/domain/permissions';
import type { Role } from '@/domain/types';
import { api, type ApiError } from './session';

const INVITE_ROLES: Role[] = ['manager', 'sales', 'researcher', 'production', 'quality', 'purchasing', 'customer'];

/**
 * LIVE company administration (owner): server backup, member invite/suspend and first master data
 * (product + standard BOM). Everything goes through the server API and its permission checks.
 */
export function LiveAdmin() {
  const { ds, actor, profile, canRun, refresh } = useTenant();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const [apiError, setApiError] = useState<ApiError | null>(null);
  const [invite, setInvite] = useState({ userId: '', role: 'sales' as Role, name: '', customerId: '', canApprove: false });
  const [prod, setProd] = useState({ code: '', name: '', fillWeightG: '300', listPrice: '', minOrderQty: '100', isPublic: true, existingApproved: false, lines: [{ materialId: '', pct: '' }], packaging: [{ materialId: '', qty: '1' }] });
  const owner = actor.role === 'owner';
  const kgMaterials = Object.values(ds.materials).filter((m) => m.unit === 'kg');
  const eaMaterials = Object.values(ds.materials).filter((m) => m.unit === 'ea');
  const sumPct = prod.lines.reduce((s, l) => s + (Number(l.pct) || 0), 0);

  async function backup() {
    const r = await api<Record<string, unknown>>('GET', 'export', undefined, { tenant: ds.meta.slug });
    if (r.status !== 200) return setApiError(r.body.error ?? { code: 'ERROR', message: '백업하지 못했습니다.' });
    const blob = new Blob([JSON.stringify(r.body)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `gmx-live-backup-${ds.meta.slug}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast('서버 백업 파일을 내려받았습니다. 안전한 곳에 보관하세요.');
  }
  async function sendInvite() {
    setApiError(null);
    const r = await api<{ memberId: string }>('POST', 'members', { tenant: ds.meta.slug, ...invite, customerId: invite.role === 'customer' ? invite.customerId : undefined });
    if (r.status === 201) {
      await refresh?.(); // (re-review) the list shows the new member at once, other open screens too
      toast('구성원을 등록했습니다. 다음 로그인부터 해당 역할로 접속됩니다.');
      setInvite({ userId: '', role: 'sales', name: '', customerId: '', canApprove: false });
    } else setApiError(r.body.error ?? { code: 'ERROR', message: '등록하지 못했습니다.' });
  }
  async function setStatus(memberId: string, status: 'active' | 'suspended') {
    const r = await api('POST', 'members/status', { tenant: ds.meta.slug, memberId, status });
    if (r.status === 200) {
      await refresh?.();
      toast(status === 'suspended' ? '접근을 정지했습니다.' : '접근을 다시 허용했습니다.');
    }
    else setApiError(r.body.error ?? { code: 'ERROR', message: '변경하지 못했습니다.' });
  }
  async function registerProduct() {
    const r = await run<{ approved: boolean }>('product.create', {
      code: prod.code.trim(),
      name: prod.name.trim(),
      fillWeightG: Number(prod.fillWeightG),
      listPrice: Number(prod.listPrice || 0),
      minOrderQty: Number(prod.minOrderQty || 1),
      isPublic: prod.isPublic,
      existingApproved: prod.existingApproved,
      lines: prod.lines.filter((l) => l.materialId).map((l) => ({ materialId: l.materialId, bp: Math.round(Number(l.pct) * 100) })),
      packaging: prod.packaging.filter((x) => x.materialId).map((x) => ({ materialId: x.materialId, qtyPerUnit: Number(x.qty) || 1 })),
    });
    if (r.ok) toast(r.result.approved ? '제품과 기준 BOM을 등록했습니다. 바로 견적·생산에 사용할 수 있습니다.' : '제품과 배합 초안을 등록했습니다. 시험·승인 후 생산할 수 있습니다.');
  }

  return (
    <div className="space-y-5" data-testid="live-admin">
      <ErrorBox error={apiError} onDismiss={() => setApiError(null)} />
      <ErrorBox error={error} onDismiss={clearError} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <div className="mb-2 font-bold">서버 백업</div>
          <p className="text-[0.82rem] text-ink-2">회사 데이터 전체(기록·원장·실증 이벤트·감사로그)를 내려받습니다. 복원은 관리자 설정 코드로 <b>새 회사 공간</b>에만 가능하며(덮어쓰기 없음), 건수·재고 합계 검증을 통과해야 완료됩니다(docs/GO_LIVE.md). 요청에 붙인 <b>파일 내용은 백업에 포함되지 않습니다</b>(이름·기록만 — 복원하면 ‘내용 없음’으로 표시).</p>
          <Button className="mt-3" size="sm" variant="secondary" icon={<Download className="h-4 w-4" />} disabled={!owner} onClick={backup} data-testid="live-backup">백업 내려받기</Button>
          {!owner && <p className="mt-2 text-[0.78rem] text-muted">백업은 대표(소유자)만 가능합니다.</p>}
        </Card>
        <Card className="p-5">
          <div className="mb-2 font-bold">구성원 초대</div>
          <p className="mb-3 text-[0.8rem] text-ink-2">먼저 Supabase Auth에서 사용자를 만들고(초대 메일), 그 사용자 ID(UUID)를 등록합니다. 역할·거래처는 여기서만 정해지며 브라우저에서 바꿀 수 없습니다.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="사용자 ID(UUID)" htmlFor="iv-u"><Input id="iv-u" value={invite.userId} onChange={(e) => setInvite({ ...invite, userId: e.target.value.trim() })} /></Field>
            <Field label="이름" htmlFor="iv-n"><Input id="iv-n" value={invite.name} onChange={(e) => setInvite({ ...invite, name: e.target.value })} /></Field>
            <Field label="역할" htmlFor="iv-r"><Select id="iv-r" value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value as Role })}>{INVITE_ROLES.filter((r) => r !== 'researcher' || profile.type === 'materials_rnd').map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select></Field>
            {invite.role === 'customer' ? (
              <Field label="거래처" htmlFor="iv-c"><Select id="iv-c" value={invite.customerId} onChange={(e) => setInvite({ ...invite, customerId: e.target.value })}><option value="">선택</option>{Object.values(ds.customers).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
            ) : (
              <label className="flex items-center gap-2 pt-7 text-[0.84rem]"><input type="checkbox" checked={invite.canApprove} onChange={(e) => setInvite({ ...invite, canApprove: e.target.checked })} /> 승인권자(배합 승인·실험 검토)</label>
            )}
          </div>
          <Button className="mt-3" size="sm" disabled={!owner || !invite.userId || !invite.name || (invite.role === 'customer' && !invite.customerId)} onClick={sendInvite}>등록</Button>
          <ul className="mt-4 divide-y divide-line text-[0.84rem]">
            {Object.values(ds.members).map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-2 py-2">
                <span>{m.name} <Badge tone="neutral">{ROLE_LABEL[m.role]}</Badge> {m.status === 'suspended' && <Badge tone="danger">정지</Badge>}</span>
                {owner && m.id !== actor.userId && <Button size="sm" variant="ghost" onClick={() => setStatus(m.id, m.status === 'active' ? 'suspended' : 'active')}>{m.status === 'active' ? '정지' : '해제'}</Button>}
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <Card>
        <CardHeader title="제품·기준 BOM 등록" sub={profile.type === 'materials_rnd' ? '연구개발형: 기본은 초안(시험·승인 전 생산 불가). 승인권자는 기존 양산 배합 이관으로 등록할 수 있습니다.' : '일반 제조: 현재 쓰는 표준 BOM을 등록자 책임으로 승인 상태로 등록합니다(감사기록).'} />
        <div className="space-y-3 px-5 pb-5 pt-3">
          {kgMaterials.length === 0 && <Notice tone="info" title="먼저 원재료를 가져오세요">데이터 탭의 CSV 가져오기로 원재료(코드·이름·단가·단위)를 등록하면 BOM을 구성할 수 있습니다.</Notice>}
          <div className="grid gap-2 sm:grid-cols-5">
            <Field label="제품 코드" htmlFor="p-c"><Input id="p-c" value={prod.code} onChange={(e) => setProd({ ...prod, code: e.target.value })} /></Field>
            <Field label="제품명" htmlFor="p-n"><Input id="p-n" value={prod.name} onChange={(e) => setProd({ ...prod, name: e.target.value })} /></Field>
            <Field label="충진 중량(g)" htmlFor="p-w"><Input id="p-w" inputMode="numeric" value={prod.fillWeightG} onChange={(e) => setProd({ ...prod, fillWeightG: e.target.value.replace(/[^0-9]/g, '') })} /></Field>
            <Field label="기준 판매가(원)" htmlFor="p-l"><Input id="p-l" inputMode="numeric" value={prod.listPrice} onChange={(e) => setProd({ ...prod, listPrice: e.target.value.replace(/[^0-9]/g, '') })} /></Field>
            <Field label="최소 주문(개)" htmlFor="p-m"><Input id="p-m" inputMode="numeric" value={prod.minOrderQty} onChange={(e) => setProd({ ...prod, minOrderQty: e.target.value.replace(/[^0-9]/g, '') })} /></Field>
          </div>
          <div className="text-[0.86rem] font-medium">배합(BOM) 구성 — 합계 100% <span className={sumPct === 100 ? 'text-success' : 'text-warning'}>(현재 {sumPct.toFixed(2)}%)</span></div>
          {prod.lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[1fr_110px_40px] items-end gap-2">
              <Select aria-label={`원료 ${i + 1}`} value={l.materialId} onChange={(e) => setProd({ ...prod, lines: prod.lines.map((x, j) => (j === i ? { ...x, materialId: e.target.value } : x)) })}><option value="">원료 선택</option>{kgMaterials.map((m) => <option key={m.id} value={m.id}>{m.code} {m.name}</option>)}</Select>
              <Input aria-label="비율(%)" inputMode="decimal" placeholder="%" value={l.pct} onChange={(e) => { const t = e.target.value; if (/^\d*(?:\.\d{0,2})?$/.test(t)) setProd({ ...prod, lines: prod.lines.map((x, j) => (j === i ? { ...x, pct: t } : x)) }); }} />
              <Button size="sm" variant="ghost" aria-label="삭제" onClick={() => setProd({ ...prod, lines: prod.lines.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
          <Button size="sm" variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => setProd({ ...prod, lines: [...prod.lines, { materialId: '', pct: '' }] })}>원료 추가</Button>
          <div className="text-[0.86rem] font-medium">포장재(개당)</div>
          {prod.packaging.map((x, i) => (
            <div key={i} className="grid grid-cols-[1fr_110px] gap-2">
              <Select aria-label={`포장재 ${i + 1}`} value={x.materialId} onChange={(e) => setProd({ ...prod, packaging: prod.packaging.map((y, j) => (j === i ? { ...y, materialId: e.target.value } : y)) })}><option value="">포장재 선택(선택)</option>{eaMaterials.map((m) => <option key={m.id} value={m.id}>{m.code} {m.name}</option>)}</Select>
              <Input aria-label="수량" inputMode="numeric" value={x.qty} onChange={(e) => setProd({ ...prod, packaging: prod.packaging.map((y, j) => (j === i ? { ...y, qty: e.target.value.replace(/[^0-9]/g, '') } : y)) })} />
            </div>
          ))}
          <div className="flex flex-wrap gap-4 text-[0.84rem]">
            <label className="flex items-center gap-2"><input type="checkbox" checked={prod.isPublic} onChange={(e) => setProd({ ...prod, isPublic: e.target.checked })} /> 고객 포털에 공개</label>
            {profile.type === 'materials_rnd' && <label className="flex items-center gap-2"><input type="checkbox" checked={prod.existingApproved} onChange={(e) => setProd({ ...prod, existingApproved: e.target.checked })} /> 기존 양산 배합 이관(승인권자만)</label>}
          </div>
          <Button loading={pending} disabled={!canRun('product.create') || !prod.code || !prod.name || Math.abs(sumPct - 100) > 0.001} onClick={registerProduct}>제품 등록</Button>
        </div>
      </Card>
    </div>
  );
}
