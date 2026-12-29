'use client';

import { AiButton } from '../AiAssist';
import { useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PackageCheck, ShoppingCart } from 'lucide-react';
import { useCommand, useTenant } from '../../data/TenantProvider';
import { Badge, Button, Card, ErrorBox, Field, Input, KeyValue, Notice, PageHeader, Tabs, Textarea } from '../../components/ui';
import { DataTable } from '../../components/table';
import { Drawer, Modal, useToast } from '../../components/overlay';
import { Sparkline } from '../../charts/charts';
import { Explain, Status, qtyText, useAxHref, useNames } from '../common';
import { agedStock, averageDailyUsage, inventoryValue, lotBalances, materialTurnover, stockPositions } from '@/domain/engines/inventory';
import { reorderFor } from '../../data/plan';
import { CATEGORY_LABEL } from '@/domain/engines/formulation';
import { formatKRW, formatKRWCompact } from '@/domain/money';
import { formatDateTime } from '@/domain/calendar';
import type { Material, PurchaseOrder } from '@/domain/types';
import { useFollowUrlTab } from '../../shell/hooks';

type TabKey = 'materials' | 'reorder' | 'purchase' | 'aged' | 'products' | 'prices';

export function InventoryScreen() {
  const { ds, now, canRun, can, engineDs: eds } = useTenant();
  const names = useNames();
  const router = useRouter();
  const href = useAxHref();
  const sp = useSearchParams();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const [tab, setTab] = useState<TabKey>((sp.get('tab') as TabKey) || 'materials');
  useFollowUrlTab<TabKey>(sp.get('tab'), ['materials', 'reorder', 'purchase', 'aged', 'products', 'prices'], 'materials', tab, setTab);
  const [sel, setSel] = useState<Material | null>(null);
  const [priceModal, setPriceModal] = useState<{ m: Material; price: string; reason: string } | null>(null);
  const [scrap, setScrap] = useState<{ m: Material; lotNo: string; qty: number; reason: string } | null>(null);
  const d = useMemo(() => {
    const pos = stockPositions(eds, 'material');
    const fg = stockPositions(eds, 'product');
    const usage: Record<string, number> = {};
    for (const m of Object.values(eds.materials)) usage[m.id] = averageDailyUsage(eds, m.id, now);
    const reorder = reorderFor(eds, now); // B-23: null = this role is not given material demand (LIVE 영업)
    return { pos, fg, usage, reorder: reorder ?? [], reorderHidden: reorder === null, aged: agedStock(eds, now), value: inventoryValue(eds), turnover: materialTurnover(eds, now) };
  }, [eds, now]);
  // v5.3: the list opens with what can stop production — engine reorder urgency first, then below safety stock, then days of cover
  const reorderOf = new Map(d.reorder.map((r) => [r.materialId, r]));
  const risk = (m: Material) => { const r = reorderOf.get(m.id); return r?.urgency === 'critical' ? 0 : r ? 1 : d.pos[m.id].available < m.safetyStock ? 2 : 3; };
  const cover = (m: Material) => (d.usage[m.id] ? d.pos[m.id].available / d.usage[m.id] : Number.POSITIVE_INFINITY);
  const materials = Object.values(ds.materials).sort((a, b) => risk(a) - risk(b) || cover(a) - cover(b) || a.name.localeCompare(b.name));
  const pos = Object.values(ds.purchaseOrders).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const draftFor = new Set(pos.filter((p) => p.status === 'draft').map((p) => p.materialId));
  const [poFor, setPoFor] = useState<string | null>(null);
  const excess = materials.filter((m) => m.category !== 'packaging' && d.usage[m.id] > 0 && d.pos[m.id].available / d.usage[m.id] > 60);
  const showPrice = can('materialPrice.read');

  const createPo = async (materialId: string, qty: number) => {
    const rec = Object.values(ds.recommendations).find((r) => r.type === 'reorder' && r.subjectId === materialId && (r.status === 'exposed' || r.status === 'deferred'));
    const r = await run<{ code: string }>('purchase.create', { materialId, qty, recommendationId: rec?.id });
    if (r.ok) {
      toast(`발주 초안 ${r.result.code}을(를) 만들었습니다${rec ? ' (AX 추천 채택으로 기록)' : ''}.`);
      setTab('purchase');
      router.replace(href('inventory?tab=purchase'));
    }
  };

  return (
    <div>
      <PageHeader title="원재료·재고" desc="재고는 입고·출고·예약·폐기 기록(원장)에서만 계산합니다. 숫자를 직접 고치지 않고, 조정이 필요하면 사유와 함께 기록합니다." actions={<AiButton spot="inventory" request={{ spot: 'inventory' }} />} />
      <ErrorBox error={error} onDismiss={clearError} />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        {showPrice && <Card className="p-4"><div className="text-[0.8rem] text-muted">원재료 재고금액</div><div className="num mt-1 text-[1.4rem] font-bold">{formatKRWCompact(d.value.materials)}</div></Card>}
        <Card className="p-4"><div className="text-[0.8rem] text-muted">발주 필요(긴급)</div><div className="num mt-1 text-[1.4rem] font-bold text-danger">{d.reorderHidden ? '—' : `${d.reorder.filter((r) => r.urgency === 'critical').length}종`}</div></Card>
        <Card className="p-4"><div className="text-[0.8rem] text-muted">장기·유효기간 임박</div><div className="num mt-1 text-[1.4rem] font-bold">{d.aged.length}LOT</div></Card>
        <Card className="p-4"><div className="text-[0.8rem] text-muted">원재료 회전율(연환산)</div><div className="num mt-1 text-[1.4rem] font-bold">{d.turnover.turns ?? '—'}회</div><div className="text-[0.72rem] text-muted">최근 90일 출고 기준</div></Card>
      </div>
      <Tabs
        value={tab}
        onChange={(v) => { setTab(v); router.replace(href(`inventory?tab=${v}`)); }}
        tabs={[
          { value: 'materials', label: '원재료 현황', count: materials.length },
          { value: 'reorder', label: '발주 추천', count: d.reorderHidden ? undefined : d.reorder.length },
          { value: 'purchase', label: '구매 발주', count: pos.filter((p) => p.status !== 'received' && p.status !== 'cancelled').length },
          { value: 'aged', label: '장기·과잉 재고', count: d.aged.length + excess.length },
          { value: 'products', label: '완제품 재고' },
          ...(showPrice ? [{ value: 'prices' as TabKey, label: '구매단가 변화', count: Object.keys(ds.priceChanges).length }] : []),
        ]}
      />
      {tab === 'materials' && (
        <DataTable<Material>
          testId="materials-table"
          rows={materials}
          rowKey={(m) => m.id}
          onRowClick={setSel}
          search={(m) => `${m.code} ${m.name} ${m.supplier}`}
          columns={[
            { key: 'name', header: '원재료', primary: true, cell: (m) => <span><span className="font-medium">{m.name}</span> <span className="text-[0.74rem] text-muted">{m.code}</span></span>, sort: (m) => m.name },
            {
              key: 'state', header: '상태', sort: risk, cell: (m) => {
                const r = reorderOf.get(m.id);
                const k = risk(m);
                return (
                  <span className="flex flex-wrap items-center gap-1.5" data-testid={`material-state-${m.id}`}>
                    <Badge tone={k === 0 ? 'danger' : k < 3 ? 'warning' : 'neutral'}>{k === 0 ? '긴급 발주' : k === 1 ? '발주 필요' : k === 2 ? '안전재고 미만' : d.reorderHidden ? '안전재고 이상' : '정상'}</Badge>
                    {/* a draft already exists → say so instead of inviting a duplicate draft */}
                    {r && draftFor.has(m.id) && <span className="text-[0.76rem] font-medium text-ink-2" data-testid={`row-po-draft-${m.id}`}>발주 초안 있음</span>}
                    {r && !draftFor.has(m.id) && canRun('purchase.create') && <Button size="sm" variant="secondary" loading={pending && poFor === m.id} disabled={pending} onClick={(e) => { e.stopPropagation(); setPoFor(m.id); createPo(m.id, r.suggestedQty).finally(() => setPoFor(null)); }} onKeyDown={(e) => e.stopPropagation()} data-testid={`row-po-${m.id}`}>발주 초안</Button>}
                  </span>
                );
              },
            },
            { key: 'cat', header: '분류', cell: (m) => CATEGORY_LABEL[m.category] },
            { key: 'onhand', header: '실재고', align: 'right', sort: (m) => d.pos[m.id].onHand, cell: (m) => qtyText(d.pos[m.id].onHand, m.unit) },
            { key: 'reserved', header: '예약', align: 'right', cell: (m) => qtyText(d.pos[m.id].reserved, m.unit) },
            { key: 'avail', header: '가용', align: 'right', sort: (m) => d.pos[m.id].available, cell: (m) => <span className={d.pos[m.id].available < m.safetyStock ? 'font-bold text-danger' : ''}>{qtyText(d.pos[m.id].available, m.unit)}</span> },
            { key: 'cover', header: '사용 가능 일수', align: 'right', sort: (m) => (d.usage[m.id] ? d.pos[m.id].available / d.usage[m.id] : 9999), cell: (m) => (d.usage[m.id] > 0 ? `${Math.floor(d.pos[m.id].available / d.usage[m.id])}일` : <span className="text-muted" title="최근 출고 기록이 없어 일평균 사용량을 계산할 수 없습니다">사용 이력 없음</span>) },
            ...(showPrice ? [{ key: 'price', header: '단가', align: 'right' as const, cell: (m: Material) => `${m.price.toLocaleString('ko-KR')}원/${m.unit === 'ea' ? '개' : m.unit}` }] : []),
          ]}
        />
      )}
      {tab === 'reorder' && (
        <div className="space-y-3" data-testid="reorder-list">
          {d.reorderHidden && <div data-testid="reorder-hidden"><Notice tone="info" title="발주 추천은 구매 담당 화면에서 계산됩니다.">생산 계획의 원재료 소요는 제품 배합에서 나오므로, 배합을 보지 않는 역할에는 보내지 않습니다. 재고 수량·입고 이력은 이 화면에서 그대로 볼 수 있습니다.</Notice></div>}
          {!d.reorderHidden && d.reorder.length === 0 && <Notice tone="success" title="지금 발주가 필요한 원재료가 없습니다." />}
          {d.reorder.map((r) => (
            <Card key={r.materialId} className="p-5">
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div>
                  <div className="flex items-center gap-2 font-bold">{r.materialName} <Badge tone={r.urgency === 'critical' ? 'danger' : 'warning'}>{r.urgency === 'critical' ? '긴급 — 생산 중단 위험' : '곧 필요'}</Badge></div>
                  <ul className="mt-1 list-disc pl-5 text-[0.82rem] text-ink-2">{r.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
                </div>
                <div className="text-right">
                  <div className="text-[0.76rem] text-muted">권장 발주량</div>
                  <div className="num text-[1.3rem] font-bold">{qtyText(r.suggestedQty, r.unit)}</div>
                  {showPrice && <div className="text-[0.76rem] text-muted">예상 {formatKRW(r.estimatedCost)}</div>}
                </div>
              </div>
              <div className="mt-3">
                <Explain method="RULE" inputs={{ 가용재고: qtyText(r.available, r.unit), 입고예정: qtyText(r.onOrder, r.unit), '계획 수요': qtyText(r.plannedDemand, r.unit), '일평균 사용': qtyText(Math.round(r.dailyUsage), r.unit), 리드타임: `${r.leadTimeDays}일`, 안전재고: qtyText(r.safetyStock, r.unit), 재주문점: qtyText(r.reorderPoint, r.unit) }} reasons={['재주문점 = 일평균 사용량 × 리드타임 + 안전재고', '권장량 = 계획 수요 + 재주문점 − (가용 + 입고예정), 발주 단위로 올림']} />
              </div>
              {draftFor.has(r.materialId) ? <button type="button" className="mt-3 text-[0.82rem] font-medium text-primary underline" onClick={() => { setTab('purchase'); router.replace(href('inventory?tab=purchase')); }} data-testid={`po-draft-exists-${r.materialId}`}>발주 초안 있음 — 발주 목록에서 확정하기</button> : canRun('purchase.create') && <Button className="mt-3" size="sm" icon={<ShoppingCart className="h-4 w-4" />} loading={pending} onClick={() => createPo(r.materialId, r.suggestedQty)} data-testid={`po-create-${r.materialId}`}>발주 초안 만들기</Button>}
            </Card>
          ))}
        </div>
      )}
      {tab === 'purchase' && (
        <DataTable<PurchaseOrder>
          testId="po-table"
          rows={pos}
          rowKey={(p) => p.id}
          columns={[
            { key: 'code', header: '발주', primary: true, cell: (p) => <span className="font-medium">{p.code}{p.recommendationId && <Badge tone="accent" className="ml-1.5">AX 추천</Badge>}</span> },
            { key: 'mat', header: '원재료', cell: (p) => names.material(p.materialId) },
            { key: 'qty', header: '수량', align: 'right', cell: (p) => qtyText(p.qty, ds.materials[p.materialId]?.unit ?? 'kg') },
            ...(showPrice ? [{ key: 'price', header: '단가', align: 'right' as const, cell: (p: PurchaseOrder) => p.unitPrice.toLocaleString('ko-KR') }] : []),
            { key: 'eta', header: '입고 예정', cell: (p) => p.expectedDate },
            { key: 'status', header: '상태', cell: (p) => <Status machine="purchase" status={p.status} /> },
            {
              key: 'act',
              header: '처리',
              cell: (p) => (
                <div className="flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                  {p.status === 'draft' && canRun('purchase.order') && <Button size="sm" loading={pending} onClick={() => run('purchase.order', { purchaseOrderId: p.id }, { expectedVersions: { [p.id]: p.version } }).then((r) => r.ok && toast('발주를 확정했습니다.'))} data-testid={`po-order-${p.id}`}>발주 확정</Button>}
                  {p.status === 'ordered' && canRun('purchase.receive') && <Button size="sm" icon={<PackageCheck className="h-4 w-4" />} loading={pending} onClick={() => run('purchase.receive', { purchaseOrderId: p.id }, { expectedVersions: { [p.id]: p.version } }).then((r) => r.ok && toast('입고 처리했습니다. 재고와 LOT가 생성되었습니다.'))} data-testid={`po-receive-${p.id}`}>입고</Button>}
                  {['draft', 'ordered'].includes(p.status) && canRun('purchase.cancel') && <Button size="sm" variant="ghost" onClick={() => run('purchase.cancel', { purchaseOrderId: p.id }).then((r) => r.ok && toast('발주를 취소했습니다.'))}>취소</Button>}
                </div>
              ),
            },
          ]}
          empty={{ title: '구매 발주가 없습니다', desc: '발주 추천 탭에서 초안을 만들 수 있습니다.' }}
        />
      )}
      {tab === 'aged' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-5">
            <div className="mb-2 font-bold">장기·유효기간 임박 LOT</div>
            {d.aged.length === 0 ? <p className="text-[0.84rem] text-muted">해당 없음</p> : (
              <ul className="divide-y divide-line">
                {d.aged.map((a) => (
                  <li key={a.lotNo} className="flex flex-col gap-1 py-2.5 text-[0.86rem] sm:flex-row sm:items-center sm:justify-between">
                    <div><b>{a.name}</b> · {a.lotNo}<div className="text-[0.76rem] text-muted">{a.ageDays}일 경과 · {qtyText(a.qty, a.unit)}{showPrice && ` · ${formatKRW(a.value)}`}</div></div>
                    <div className="flex items-center gap-2">
                      <Badge tone={a.reason === 'aged' ? 'neutral' : 'warning'}>{a.reason === 'expired' ? '유효기간 경과' : a.reason === 'expiring' ? `유효 ${a.expiresInDays}일` : '장기재고'}</Badge>
                      {canRun('inventory.scrap') && <Button size="sm" variant="ghost" onClick={() => setScrap({ m: ds.materials[a.itemId], lotNo: a.lotNo, qty: a.qty, reason: '' })}>폐기 기록</Button>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="p-5">
            <div className="mb-2 font-bold">과잉재고 (60일분 초과)</div>
            {excess.length === 0 ? <p className="text-[0.84rem] text-muted">해당 없음</p> : (
              <ul className="divide-y divide-line">
                {excess.map((m) => <li key={m.id} className="flex justify-between py-2.5 text-[0.86rem]"><span><b>{m.name}</b></span><span className="num">{Math.floor(d.pos[m.id].available / d.usage[m.id])}일분 · {qtyText(d.pos[m.id].available, m.unit)}</span></li>)}
              </ul>
            )}
            <p className="mt-2 text-[0.76rem] text-muted">최근 60일 평균 사용량 기준. 다음 발주량을 줄이거나 사용처를 검토하세요.</p>
          </Card>
        </div>
      )}
      {tab === 'products' && (
        <DataTable
          rows={Object.values(ds.products)}
          rowKey={(p) => p.id}
          columns={[
            { key: 'name', header: '제품', primary: true, cell: (p) => <span className="font-medium">{p.name}</span> },
            { key: 'code', header: '코드', cell: (p) => p.code },
            { key: 'fg', header: '완제품 재고', align: 'right', cell: (p) => `${(d.fg[p.id]?.onHand ?? 0).toLocaleString('ko-KR')}개` },
            { key: 'lots', header: 'LOT', cell: (p) => lotBalances(eds, p.id).map((l) => `${l.lotNo}(${l.qty})`).join(', ') || '—' },
          ]}
        />
      )}
      {tab === 'prices' && showPrice && (
        <DataTable
          rows={Object.values(ds.priceChanges).sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate))}
          rowKey={(c) => c.id}
          columns={[
            { key: 'date', header: '적용일', primary: true, cell: (c) => c.effectiveDate },
            { key: 'mat', header: '원재료', cell: (c) => names.material(c.materialId) },
            { key: 'chg', header: '변경', align: 'right', cell: (c) => `${c.previousPrice.toLocaleString('ko-KR')} → ${c.newPrice.toLocaleString('ko-KR')}원` },
            { key: 'pct', header: '변동률', align: 'right', cell: (c) => <Badge tone={c.newPrice > c.previousPrice ? 'warning' : 'success'}>{c.newPrice > c.previousPrice ? '+' : ''}{(((c.newPrice - c.previousPrice) / c.previousPrice) * 100).toFixed(1)}%</Badge> },
            { key: 'reason', header: '사유', cell: (c) => c.reason },
          ]}
        />
      )}

      <Drawer open={!!sel} onClose={() => setSel(null)} title={sel ? `${sel.name} (${sel.code})` : ''} testId="material-drawer">
        {sel && (
          <div className="space-y-5">
            <KeyValue items={[{ k: '실재고', v: qtyText(d.pos[sel.id].onHand, sel.unit) }, { k: '예약', v: qtyText(d.pos[sel.id].reserved, sel.unit) }, { k: '가용', v: qtyText(d.pos[sel.id].available, sel.unit) }, { k: '입고 예정', v: qtyText(d.pos[sel.id].onOrder, sel.unit) }, { k: '안전재고', v: qtyText(sel.safetyStock, sel.unit) }, { k: '리드타임', v: `${sel.leadTimeDays}일` }, { k: '공급사', v: sel.supplier }, ...(showPrice ? [{ k: '현재 단가', v: `${sel.price.toLocaleString('ko-KR')}원/${sel.unit}` }] : [])]} />
            {showPrice && (
              <div>
                <div className="mb-1 text-[0.84rem] font-bold">단가 추이</div>
                <Sparkline ariaLabel="단가 추이" values={[...Object.values(ds.priceChanges).filter((c) => c.materialId === sel.id).sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate)).flatMap((c, i) => (i === 0 ? [c.previousPrice, c.newPrice] : [c.newPrice])), sel.price]} tone="warning" />
              </div>
            )}
            <div>
              <div className="mb-1 text-[0.84rem] font-bold">LOT별 재고(선입선출 순서)</div>
              <ul className="space-y-1 text-[0.82rem]">
                {lotBalances(eds, sel.id).map((l) => <li key={l.lotNo} className="flex justify-between"><span>{l.lotNo} <span className="text-muted">{formatDateTime(l.receivedAt)}</span></span><span className="num">{qtyText(l.qty, sel.unit)}</span></li>)}
              </ul>
            </div>
            <div>
              <div className="mb-1 text-[0.84rem] font-bold">최근 원장 기록</div>
              <ul className="max-h-64 space-y-1 overflow-auto text-[0.78rem]">
                {ds.ledger.filter((e) => e.itemId === sel.id).slice(-25).reverse().map((e) => (
                  <li key={e.id} className="flex justify-between gap-2"><span className="text-ink-2">{formatDateTime(e.occurredAt)} · {{ receipt: '입고', issue: '출고', reserve: '예약', unreserve: '예약 해제', adjust: '조정', scrap: '폐기', fg_receipt: '완제품 입고', ship: '출하', reversal: '정정' }[e.kind]} {e.lotNo !== '-' && e.lotNo}</span><span className="num">{e.onHandDelta ? qtyText(e.onHandDelta, sel.unit) : `예약 ${qtyText(e.reservedDelta, sel.unit)}`}</span></li>
                ))}
              </ul>
            </div>
            <div className="flex flex-wrap gap-2">
              {draftFor.has(sel.id) ? <span className="text-[0.82rem] font-medium text-ink-2">발주 초안 있음</span> : canRun('purchase.create') && <Button size="sm" onClick={() => createPo(sel.id, sel.orderMultiple)}>발주 초안</Button>}
              {canRun('material.updatePrice') && <Button size="sm" variant="secondary" onClick={() => setPriceModal({ m: sel, price: String(sel.price), reason: '' })}>단가 변경</Button>}
            </div>
          </div>
        )}
      </Drawer>
      <Modal open={!!priceModal} onClose={() => setPriceModal(null)} title="원재료 단가 변경" size="sm" footer={<><Button variant="secondary" onClick={() => setPriceModal(null)}>취소</Button><Button loading={pending} disabled={!priceModal || priceModal.reason.trim().length < 2} onClick={async () => { if (!priceModal) return; const r = await run('material.updatePrice', { materialId: priceModal.m.id, newPrice: Number(priceModal.price), reason: priceModal.reason }, { expectedVersions: { [priceModal.m.id]: priceModal.m.version } }); if (r.ok) { setPriceModal(null); setSel(null); toast('단가를 변경했습니다. 모든 제품 원가에 즉시 반영됩니다.'); } }}>변경</Button></>}>
        {priceModal && (
          <div className="space-y-3">
            <Field label={`새 단가(원/${priceModal.m.unit})`}><Input inputMode="numeric" value={priceModal.price} onChange={(e) => setPriceModal({ ...priceModal, price: e.target.value.replace(/[^0-9]/g, '') })} className="num" /></Field>
            <Field label="변경 사유" required><Textarea value={priceModal.reason} onChange={(e) => setPriceModal({ ...priceModal, reason: e.target.value })} /></Field>
          </div>
        )}
      </Modal>
      <Modal open={!!scrap} onClose={() => setScrap(null)} title="재고 폐기 기록" size="sm" footer={<><Button variant="secondary" onClick={() => setScrap(null)}>취소</Button><Button variant="danger" loading={pending} disabled={!scrap || scrap.reason.trim().length < 2} onClick={async () => { if (!scrap) return; const r = await run('inventory.scrap', { materialId: scrap.m.id, lotNo: scrap.lotNo, qty: scrap.qty, reason: scrap.reason }); if (r.ok) { setScrap(null); toast('폐기를 기록했습니다. 재고 손실 지표에 반영됩니다.'); } }}>폐기 기록</Button></>}>
        {scrap && <Field label="폐기 사유" required hint={`${scrap.m.name} · ${scrap.lotNo} · ${qtyText(scrap.qty, scrap.m.unit)}`}><Textarea value={scrap.reason} onChange={(e) => setScrap({ ...scrap, reason: e.target.value })} /></Field>}
      </Modal>
    </div>
  );
}
