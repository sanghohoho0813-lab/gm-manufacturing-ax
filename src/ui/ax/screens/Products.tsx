'use client';

import { useMemo, useState } from 'react';
import { useTenant } from '../../data/TenantProvider';
import { Badge, Card, Field, Input, KeyValue, PageHeader } from '../../components/ui';
import { Drawer } from '../../components/overlay';
import { StackedBar } from '../../charts/charts';
import { Explain, Status, qtyText, useNames } from '../common';
import { costBreakdown, standardBatchQty } from '@/domain/engines/costing';
import { producibleQty } from '@/domain/engines/inventory';
import { serverProductFigures } from '../../data/plan';
import { bpToPct, formatKRW, marginBp } from '@/domain/money';
import { PROPERTY_META, formatRange } from '@/domain/engines/formulation';
import type { Product, PropertyKey } from '@/domain/types';
import { ProductVisual } from '../../visuals';

export function ProductsScreen() {
  const { ds, can, profile, mode, engineDs: eds } = useTenant();
  const names = useNames();
  const [sel, setSel] = useState<Product | null>(null);
  const [batch, setBatch] = useState<number>(0);
  const products = Object.values(ds.products);
  // B-23: in LIVE a role without recipes gets these two figures per product from the server (no material lines)
  const derived = serverProductFigures(eds);
  const prod = useMemo(
    () => Object.fromEntries(products.map((p) => [p.id, derived ? derived[p.id]?.producible ?? null : producibleQty(eds, p.id).qty])) as Record<string, number | null>,
    [eds, products, derived],
  );
  const unitCostOf = (id: string): number | null => (derived ? derived[id]?.unitCost ?? null : costBreakdown(eds, id, standardBatchQty(eds, id)).unitCost);
  const cb = useMemo(() => {
    if (!sel || !can('cost.read') || !sel.formulationId) return null;
    try {
      return costBreakdown(eds, sel.id, batch || standardBatchQty(eds, sel.id));
    } catch {
      return null;
    }
  }, [eds, sel, batch, can]);
  const f = sel?.formulationId ? ds.formulations[sel.formulationId] : null;
  return (
    <div>
      <PageHeader title={profile.type === 'materials_rnd' ? '소재 제품' : '제품·구성표'} desc={`제품마다 ${profile.terms.formulation}(원재료 비율)과 포장 구성이 연결되어, 원가·생산 가능 수량·소요량이 자동 계산됩니다.`} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {products.map((p) => {
          const uc = can('cost.read') && can('margin.read') && p.formulationId ? unitCostOf(p.id) : null;
          const m = uc !== null ? marginBp(p.listPrice, uc) : null;
          return (
            <Card key={p.id} interactive className="overflow-hidden" onClick={() => { setSel(p); setBatch(0); }} data-testid={`product-${p.code}`}>
              <ProductVisual code={p.code} packageLabel={p.packageLabel} color={p.color} className="h-36 rounded-none" />
              <div className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-bold leading-snug">{p.name}</div>
                  <Badge>{p.code}</Badge>
                </div>
                <div className="mt-1 text-[0.78rem] text-muted">{p.packageLabel} · {p.applications.join(' · ')}</div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-[0.8rem]">
                  <div className="rounded-lg bg-canvas px-2.5 py-1.5"><div className="text-[0.7rem] text-muted">지금 생산 가능</div><div className="num font-bold">{prod[p.id] === null ? '—' : `${prod[p.id]!.toLocaleString('ko-KR')}개${derived && prod[p.id]! >= 10 ? ' 이상' : ''}`}</div></div>
                  {m !== null ? <div className="rounded-lg bg-canvas px-2.5 py-1.5"><div className="text-[0.7rem] text-muted">정가 마진</div><div className={`num font-bold ${m < ds.settings.minMarginBp ? 'text-danger' : ''}`}>{bpToPct(m)}</div></div> : <div className="rounded-lg bg-canvas px-2.5 py-1.5"><div className="text-[0.7rem] text-muted">상태</div><div className="font-bold">{p.status === 'active' ? '판매 중' : '개발'}</div></div>}
                </div>
              </div>
            </Card>
          );
        })}
      </div>
      <Drawer open={!!sel} onClose={() => setSel(null)} title={sel?.name ?? ''} wide testId="product-drawer">
        {sel && (
          <div className="space-y-5">
            <KeyValue items={[{ k: '코드', v: sel.code }, { k: '포장', v: sel.packageLabel }, { k: '충진 중량', v: `${sel.fillWeightG.toLocaleString('ko-KR')}g` }, { k: '최소 주문', v: `${sel.minOrderQty.toLocaleString('ko-KR')}개` }, ...(can('quotes.read') ? [{ k: '기준 판매가', v: formatKRW(sel.listPrice) }] : []), { k: profile.terms.formulation, v: f ? <span>{f.code} <Status machine="formulation" status={f.status} /></span> : '—' }]} />
            {Object.keys(sel.spec).length > 0 && (
              <div>
                <div className="mb-1 text-[0.86rem] font-bold">규격(승인 시험 기준)</div>
                <KeyValue items={(Object.entries(sel.spec) as [PropertyKey, { min?: number; max?: number; typical?: number }][]).map(([k, r]) => ({ k: PROPERTY_META[k].label, v: `${formatRange(r, ` ${PROPERTY_META[k].unit}`)}${r.typical !== undefined ? ` (대표값 ${r.typical})` : ''}` }))} />
              </div>
            )}
            {f && can('formulaLines.read') && f.lines.length > 0 && (
              <div>
                <div className="mb-1 text-[0.86rem] font-bold">{profile.terms.formulation} 구성</div>
                <table className="w-full text-[0.84rem]">
                  <thead className="text-left text-[0.74rem] text-muted"><tr><th className="py-1">원재료</th><th className="py-1 text-right">비율</th><th className="py-1 text-right">1개당 소요</th></tr></thead>
                  <tbody>
                    {f.lines.map((l) => (
                      <tr key={l.materialId} className="border-t border-line"><td className="py-1.5">{names.material(l.materialId)}</td><td className="num py-1.5 text-right">{(l.bp / 100).toFixed(2)}%</td><td className="num py-1.5 text-right">{((sel.fillWeightG * l.bp * (1 + f.processLossBp / 10000)) / 10000).toFixed(1)}g</td></tr>
                    ))}
                    {sel.packaging.map((p) => <tr key={p.materialId} className="border-t border-line"><td className="py-1.5">{names.material(p.materialId)}</td><td className="py-1.5 text-right text-muted">포장</td><td className="num py-1.5 text-right">{p.qtyPerUnit}개</td></tr>)}
                  </tbody>
                </table>
                <p className="mt-1 text-[0.74rem] text-muted">공정 손실 {(f.processLossBp / 100).toFixed(1)}% 반영 {mode === 'DEMO' ? ' · 시연용 가상 배합' : ''}</p>
              </div>
            )}
            {!cb && derived && can('cost.read') && sel?.formulationId && (
              <div className="rounded-xl bg-canvas p-4 text-[0.86rem]" data-testid="product-server-cost">
                <div className="text-[0.76rem] text-muted">표준 단위 원가(서버 계산 · 표준 생산 수량 기준)</div>
                <div className="num mt-1 text-[1.3rem] font-bold">{derived[sel.id]?.unitCost != null ? `${formatKRW(derived[sel.id]!.unitCost!)} / 개` : '—'}</div>
                <p className="mt-1 text-[0.76rem] text-muted">원재료별 구성과 수량별 원가는 배합을 보는 역할의 화면에서 볼 수 있습니다. 견적의 원가 분석은 견적 화면에서 그대로 쓸 수 있습니다.</p>
              </div>
            )}
            {cb && (
              <div className="space-y-3">
                <div className="flex items-end justify-between gap-3">
                  <div className="text-[0.86rem] font-bold">원가 계산</div>
                  <Field label="생산 수량(개)" htmlFor="batch"><Input id="batch" className="h-10 w-36 num" inputMode="numeric" value={batch || cb.batchQty} onChange={(e) => setBatch(Number(e.target.value.replace(/[^0-9]/g, '')) || 0)} data-testid="batch-input" /></Field>
                </div>
                <div className="num text-[1.5rem] font-bold">{formatKRW(cb.unitCost)} <span className="text-[0.86rem] font-normal text-muted">/ 개</span></div>
                <StackedBar ariaLabel="원가 구성" parts={[{ label: '원재료', value: cb.unitMaterial, className: 'bg-primary' }, { label: '포장재', value: cb.unitPackaging, className: 'bg-secondary' }, { label: '가공·셋업', value: cb.unitConversion, className: 'bg-accent' }, { label: '불량 여유', value: cb.unitScrap, className: 'bg-warning' }]} />
                <Explain method="ARITHMETIC" defaultOpen inputs={can('formulaLines.read') ? Object.fromEntries(cb.requirements.slice(0, 9).map((r) => [names.material(r.materialId), `${qtyText(r.qty, r.unit)} · ${formatKRW(r.cost)}`])) : { 원재료: formatKRW(cb.materialCost), 포장재: formatKRW(cb.packagingCost), '원료별 내역': '배합비 열람 권한 필요' }} reasons={[`가공비 = 공정별 단위 가공비 × 수량, 셋업비 ${formatKRW(cb.setupCost)}는 배치 전체에 나눠 반영(수량이 클수록 단위원가 하락)`, `불량 여유 ${(cb.scrapRateBp / 100).toFixed(1)}% (${cb.scrapRateSource === 'measured' ? '공정 실적 실측' : '기본값'})`]} />
              </div>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}
