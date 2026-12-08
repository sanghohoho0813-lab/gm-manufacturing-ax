'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { GitCompare, Search, X } from 'lucide-react';
import { useTenant } from '../../data/TenantProvider';
import { Badge, Button, EmptyState, Input, Notice, cx } from '../../components/ui';
import { Modal } from '../../components/overlay';
import { ProductVisual } from '../../visuals';
import { usePortalHref } from '../PortalShell';
import { PROPERTY_META, formatRange } from '@/domain/engines/formulation';
import type { PropertyKey } from '@/domain/types';

export function ProductList() {
  const { ds } = useTenant();
  const href = usePortalHref();
  const sp = useSearchParams();
  const [q, setQ] = useState('');
  const [app, setApp] = useState<string>(sp.get('app') ?? '');
  const [cmp, setCmp] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const products = Object.values(ds.products).filter((p) => p.status === 'active');
  const apps = [...new Set(products.flatMap((p) => p.applications))];
  const list = products.filter((p) => (!app || p.applications.includes(app)) && (!q || `${p.name} ${p.code} ${p.description} ${p.category}`.toLowerCase().includes(q.toLowerCase())));
  const props = useMemo(() => [...new Set(cmp.flatMap((id) => Object.keys(ds.products[id]?.spec ?? {})))] as PropertyKey[], [cmp, ds.products]);
  return (
    <div>
      <h1 className="text-[1.6rem] font-bold">제품</h1>
      <p className="mt-1 text-[0.9rem] text-ink-2">용도·이름으로 찾고 최대 3개까지 사양을 비교할 수 있습니다.</p>
      <div className="mt-4 flex flex-col gap-3 md:flex-row md:items-center">
        <div className="relative md:w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="제품명·코드·용도 검색" className="pl-9" aria-label="제품 검색" data-testid="product-search" />
        </div>
        <div className="scrollbar-thin flex gap-1.5 relative overflow-x-auto">
          {['', ...apps].map((a) => <button key={a || 'all'} onClick={() => setApp(a)} className={cx('press h-10 whitespace-nowrap rounded-full border px-4 text-[0.84rem]', app === a ? 'border-primary bg-primary text-on-primary' : 'border-line bg-raised')}>{a || '전체'}</button>)}
        </div>
      </div>
      {list.length === 0 ? <div className="mt-6"><EmptyState title="조건에 맞는 제품이 없습니다" desc="검색어를 바꾸거나 맞춤 상담을 요청하세요." action={<Link className="text-primary underline" href={href('request/inquiry')}>문의하기</Link>} /></div> : (
        <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4" data-testid="product-grid">
          {list.map((p) => (
            <div key={p.id} className="hover-lift flex flex-col overflow-hidden rounded-2xl border border-line bg-raised">
              <Link href={href(`products/${p.id}`)} className="block" data-testid={`plist-${p.code}`}>
                <ProductVisual code={p.code} packageLabel={p.packageLabel} color={p.color} className="h-36 rounded-none" />
                <div className="p-3.5">
                  <div className="text-[0.72rem] text-muted">{p.code} · {p.packageLabel}</div>
                  <div className="mt-0.5 line-clamp-2 text-[0.92rem] font-bold">{p.name}</div>
                  <div className="mt-1 line-clamp-2 text-[0.76rem] text-ink-2">{p.description}</div>
                </div>
              </Link>
              <div className="mt-auto flex items-center justify-between gap-2 border-t border-line px-3.5 py-2.5">
                <span className="truncate text-[0.72rem] text-muted">{p.applications.join(' · ')}</span>
                <label className="inline-flex shrink-0 items-center gap-1 text-[0.76rem]">
                  <input type="checkbox" className="h-4 w-4" checked={cmp.includes(p.id)} disabled={!cmp.includes(p.id) && cmp.length >= 3} onChange={(e) => setCmp((s) => (e.target.checked ? [...s, p.id] : s.filter((x) => x !== p.id)))} /> 비교
                </label>
              </div>
            </div>
          ))}
        </div>
      )}
      {cmp.length > 0 && (
        <div className="fixed inset-x-0 bottom-16 z-30 flex justify-center px-4 md:bottom-6">
          <div className="flex animate-fade-up items-center gap-3 rounded-2xl bg-ink px-4 py-2.5 text-white shadow-lift">
            <span className="text-[0.84rem]">{cmp.length}개 선택</span>
            <Button size="sm" onClick={() => setOpen(true)} icon={<GitCompare className="h-4 w-4" />} data-testid="compare-open">사양 비교</Button>
            <button aria-label="선택 해제" onClick={() => setCmp([])}><X className="h-4 w-4" /></button>
          </div>
        </div>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="제품 사양 비교" size="lg" testId="compare-modal">
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[520px] text-[0.84rem]">
            <thead><tr><th className="py-2 text-left text-muted">항목</th>{cmp.map((id) => <th key={id} className="py-2 text-left">{ds.products[id].name}</th>)}</tr></thead>
            <tbody>
              <tr className="border-t border-line"><td className="py-2 text-muted">포장</td>{cmp.map((id) => <td key={id}>{ds.products[id].packageLabel}</td>)}</tr>
              <tr className="border-t border-line"><td className="py-2 text-muted">용도</td>{cmp.map((id) => <td key={id}>{ds.products[id].applications.join(', ')}</td>)}</tr>
              {props.map((k) => <tr key={k} className="border-t border-line"><td className="py-2 text-muted">{PROPERTY_META[k].label}</td>{cmp.map((id) => { const r = ds.products[id].spec[k]; return <td key={id} className="num">{r ? `${formatRange(r, ` ${PROPERTY_META[k].unit}`)}${r.typical !== undefined ? ` · 대표 ${r.typical}` : ''}` : '—'}</td>; })}</tr>)}
            </tbody>
          </table>
          <p className="mt-2 text-[0.74rem] text-muted">규격 값은 승인된 시험 결과 기준의 시연 데이터입니다.</p>
        </div>
      </Modal>
    </div>
  );
}

export function ProductDetailPage({ id }: { id: string }) {
  const { ds, profile } = useTenant();
  const href = usePortalHref();
  const router = useRouter();
  const p = ds.products[id];
  if (!p) return <Notice tone="warning" title="제품을 찾을 수 없습니다." />;
  const related = Object.values(ds.products).filter((x) => x.id !== id && x.applications.some((a) => p.applications.includes(a))).slice(0, 3);
  return (
    <div>
      <Link href={href('products')} className="text-[0.84rem] text-primary">← 제품 목록</Link>
      <div className="mt-3 grid gap-6 md:grid-cols-2">
        <ProductVisual code={p.code} packageLabel={p.packageLabel} color={p.color} className="h-72 md:h-[420px]" />
        <div>
          <div className="flex flex-wrap gap-1.5"><Badge>{p.code}</Badge>{p.applications.map((a) => <Badge key={a} tone="primary">{a}</Badge>)}</div>
          <h1 className="mt-2 text-[1.7rem] font-bold leading-tight">{p.name}</h1>
          <p className="mt-2 text-[0.95rem] text-ink-2">{p.description}</p>
          <ul className="mt-3 flex flex-wrap gap-2">{p.features.map((f) => <li key={f} className="rounded-full bg-soft px-3 py-1 text-[0.82rem]">{f}</li>)}</ul>
          <dl className="mt-5 grid grid-cols-2 gap-3 text-[0.86rem]">
            <div className="rounded-xl bg-canvas p-3"><dt className="text-[0.74rem] text-muted">포장</dt><dd className="font-medium">{p.packageLabel}</dd></div>
            <div className="rounded-xl bg-canvas p-3"><dt className="text-[0.74rem] text-muted">최소 주문</dt><dd className="num font-medium">{p.minOrderQty.toLocaleString('ko-KR')}개</dd></div>
            <div className="rounded-xl bg-canvas p-3"><dt className="text-[0.74rem] text-muted">색상</dt><dd className="font-medium">{p.color}</dd></div>
            <div className="rounded-xl bg-canvas p-3"><dt className="text-[0.74rem] text-muted">유효기간</dt><dd className="font-medium">제조 후 {p.shelfLifeMonths}개월</dd></div>
          </dl>
          <div className="sticky bottom-16 z-20 mt-6 flex gap-2 bg-canvas/90 py-2 backdrop-blur md:static md:bg-transparent md:p-0">
            <Button size="lg" className="flex-1" onClick={() => router.push(href(`request/quote?product=${p.id}`))} data-testid="detail-quote">견적 요청</Button>
            <Button size="lg" variant="secondary" className="flex-1" onClick={() => router.push(href(`request/sample?product=${p.id}`))} data-testid="detail-sample">샘플 요청</Button>
          </div>
        </div>
      </div>
      {Object.keys(p.spec).length > 0 && (
        <section className="mt-8">
          <div className="flex items-end justify-between"><h2 className="text-[1.2rem] font-bold">기술 사양</h2><Link href={href(`documents/tds/${p.id}`)} className="text-[0.84rem] text-primary" data-testid="tds-link">기술자료(TDS) 보기</Link></div>
          <div className="mt-3 overflow-hidden rounded-2xl border border-line bg-raised">
            <table className="w-full text-[0.88rem]">
              <tbody>
                {(Object.entries(p.spec) as [PropertyKey, { min?: number; max?: number; typical?: number }][]).map(([k, r]) => (
                  <tr key={k} className="border-t border-line first:border-t-0"><td className="px-4 py-3 text-ink-2">{PROPERTY_META[k].label}</td><td className="num px-4 py-3">{formatRange(r, ` ${PROPERTY_META[k].unit}`)}</td><td className="num px-4 py-3 text-muted">{r.typical !== undefined ? `대표값 ${r.typical}` : ''}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[0.74rem] text-muted">{profile.type === 'materials_rnd' ? '승인된 시험 결과 기준 값(시연 데이터)이며 보증값이 아닙니다.' : '시연용 제품 규격입니다.'}</p>
        </section>
      )}
      {related.length > 0 && (
        <section className="mt-8">
          <h2 className="text-[1.2rem] font-bold">같은 용도 제품</h2>
          <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3">
            {related.map((x) => <Link key={x.id} href={href(`products/${x.id}`)} className="hover-lift press rounded-2xl border border-line bg-raised p-4"><div className="text-[0.74rem] text-muted">{x.code}</div><div className="font-bold">{x.name}</div></Link>)}
          </div>
        </section>
      )}
    </div>
  );
}
