'use client';

import Link from 'next/link';
import { Printer } from 'lucide-react';
import { useTenant } from '../../data/TenantProvider';
import { Button, Card, EmptyState, Notice } from '../../components/ui';
import { usePortalHref } from '../PortalShell';
import { PROPERTY_META, formatRange } from '@/domain/engines/formulation';
import { formatDateTime } from '@/domain/calendar';
import type { PropertyKey } from '@/domain/types';

export function Documents() {
  const { ds } = useTenant();
  const href = usePortalHref();
  const products = Object.values(ds.products).filter((p) => Object.keys(p.spec).length > 0);
  const coas = Object.values(ds.inspections).filter((i) => i.coaIssued);
  return (
    <div>
      <h1 className="text-[1.6rem] font-bold">기술자료·시험성적서</h1>
      <p className="mt-1 text-[0.9rem] text-ink-2">제품 기술자료(TDS)와, 우리 회사로 출하된 LOT의 시험성적서(COA)를 확인할 수 있습니다. 성적서는 품질검사를 통과한 LOT만 발행됩니다.</p>
      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <div className="font-bold">제품 기술자료(TDS)</div>
          <ul className="mt-2 divide-y divide-line">{products.map((p) => <li key={p.id} className="flex items-center justify-between py-2.5 text-[0.88rem]"><span>{p.name}</span><Link className="text-primary" href={href(`documents/tds/${p.id}`)}>보기</Link></li>)}</ul>
        </Card>
        <Card className="p-5">
          <div className="font-bold">우리 회사 출하 LOT 성적서(COA)</div>
          {coas.length === 0 ? <EmptyState title="발행된 성적서가 없습니다" desc="출하가 완료되면 해당 LOT의 성적서가 표시됩니다." /> : <ul className="mt-2 divide-y divide-line">{coas.map((c) => <li key={c.id} className="flex items-center justify-between py-2.5 text-[0.88rem]"><span>{c.lotNo} · {ds.products[c.productId]?.name}</span><Link className="text-primary" href={href(`documents/coa/${c.id}`)}>보기</Link></li>)}</ul>}
        </Card>
      </div>
    </div>
  );
}

function DocFrame({ title, children }: { title: string; children: React.ReactNode }) {
  const { profile } = useTenant();
  return (
    <div className="mx-auto max-w-3xl">
      <div className="no-print mb-3 flex justify-between"><button onClick={() => window.history.back()} className="text-[0.84rem] text-primary">← 뒤로</button><Button size="sm" variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={() => window.print()}>인쇄·PDF 저장</Button></div>
      <Card className="p-8">
        {/* eslint-disable-next-line no-restricted-syntax -- structural: printed document letterhead rule, not a card accent */}
        <div className="flex items-start justify-between border-b-2 border-ink pb-3">
          <div><div className="text-[0.74rem] font-bold text-muted">{profile.companyName}</div><h1 className="text-[1.4rem] font-bold">{title}</h1></div>
          <div className="rounded-md border border-warning/40 bg-warning/10 px-2 py-1 text-[0.7rem] font-bold text-warning">시연용 문서 · 실제 성적서 아님</div>
        </div>
        {children}
        <p className="mt-6 text-[0.72rem] text-muted">본 문서는 GM MANUFACTURING INTELLIGENCE 시연 샘플에서 생성된 가상 데이터 문서입니다. 실제 제품의 품질을 보증하지 않습니다. · Developed by MIRAE AI LAB</p>
      </Card>
    </div>
  );
}

export function TdsDoc({ productId }: { productId: string }) {
  const { ds } = useTenant();
  const p = ds.products[productId];
  if (!p) return <Notice tone="warning" title="제품을 찾을 수 없습니다." />;
  return (
    <DocFrame title={`기술자료(TDS) — ${p.name}`}>
      <dl className="mt-4 grid grid-cols-2 gap-2 text-[0.86rem]">
        <dt className="text-muted">제품 코드</dt><dd>{p.code}</dd>
        <dt className="text-muted">용도</dt><dd>{p.applications.join(', ')}</dd>
        <dt className="text-muted">포장</dt><dd>{p.packageLabel}</dd>
        <dt className="text-muted">유효기간</dt><dd>제조 후 {p.shelfLifeMonths}개월</dd>
      </dl>
      <p className="mt-4 text-[0.88rem]">{p.description}</p>
      <table className="mt-4 w-full border text-[0.86rem]">
        <thead className="bg-canvas"><tr><th className="border px-3 py-2 text-left">항목</th><th className="border px-3 py-2 text-left">규격</th><th className="border px-3 py-2 text-left">대표값</th></tr></thead>
        <tbody>{(Object.entries(p.spec) as [PropertyKey, { min?: number; max?: number; typical?: number }][]).map(([k, r]) => <tr key={k}><td className="border px-3 py-2">{PROPERTY_META[k].label} ({PROPERTY_META[k].unit})</td><td className="border px-3 py-2">{formatRange(r)}</td><td className="border px-3 py-2">{r.typical ?? '—'}</td></tr>)}</tbody>
      </table>
    </DocFrame>
  );
}

export function CoaDoc({ inspectionId }: { inspectionId: string }) {
  const { ds } = useTenant();
  const i = ds.inspections[inspectionId];
  if (!i || !i.coaIssued) return <Notice tone="warning" title="열람할 수 있는 성적서가 없습니다." />;
  const p = ds.products[i.productId];
  return (
    <DocFrame title={`시험성적서(COA) — LOT ${i.lotNo}`}>
      <dl className="mt-4 grid grid-cols-2 gap-2 text-[0.86rem]">
        <dt className="text-muted">제품</dt><dd>{p?.name} ({p?.code})</dd>
        <dt className="text-muted">LOT</dt><dd>{i.lotNo}</dd>
        <dt className="text-muted">검사일</dt><dd>{formatDateTime(i.inspectedAt)}</dd>
        <dt className="text-muted">판정</dt><dd className="font-bold text-success">합격</dd>
      </dl>
      <table className="mt-4 w-full border text-[0.86rem]">
        <thead className="bg-canvas"><tr><th className="border px-3 py-2 text-left">시험 항목</th><th className="border px-3 py-2 text-left">규격</th><th className="border px-3 py-2 text-left">결과</th><th className="border px-3 py-2 text-left">판정</th></tr></thead>
        <tbody>{i.items.map((it) => <tr key={it.key}><td className="border px-3 py-2">{it.label}</td><td className="border px-3 py-2">{formatRange({ min: it.min, max: it.max })}</td><td className="border px-3 py-2">{it.measured ?? (it.key === 'appearance' ? '양호' : '—')}</td><td className="border px-3 py-2">{it.pass === false ? '부적합' : '적합'}</td></tr>)}</tbody>
      </table>
    </DocFrame>
  );
}
