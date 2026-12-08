'use client';

import { ViewSplit } from '../../shell/ViewMode';
import Link from 'next/link';
import { useId } from 'react';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { useTenant } from '../../data/TenantProvider';
import { Badge, Card, cx } from '../../components/ui';
import { formatKRW } from '@/domain/money';
import { formatLocalDate, toLocalDate } from '@/domain/calendar';
import type { Quote, Shipment } from '@/domain/types';
import { Icon } from '../../shell/icons';
import Image from 'next/image';
import { HeroBackdrop, CartridgeArt, PailArt, ProductVisual } from '../../visuals';
import { portalBanner, quickActionImage } from '@/config/assets';
import { usePortalHref } from '../PortalShell';
import { orderCustomerStatus, requestCustomerStatus, quoteCustomerStatus } from '@/domain/customerStatus';
import { TONE } from './My';

/**
 * The customer's open decisions first (v5.3): a quote waiting for their answer (amount + deadline, one
 * tap from accepting) and deliveries to confirm on arrival. Only the customer's own records reach this
 * screen (role projection), so nothing here can show another company's data.
 */
function DecideCard({ quotes, shipments, simple }: { quotes: Quote[]; shipments: Shipment[]; simple?: boolean }) {
  const href = usePortalHref();
  const { ds, now } = useTenant();
  const titleId = useId(); // the card can render twice in 간편 보기 (summary + kept full view)
  const today = toLocalDate(now);
  // a 'sent' quote past its validity cannot be accepted (quote.accept → QUOTE_EXPIRED; no sweep marks it
  // expired) — never offer "수락하면 바로 주문" for it; say it needs a new quote instead
  const valid = quotes.filter((x) => x.validUntil >= today);
  const expired = quotes.filter((x) => x.validUntil < today).sort((a, b) => b.validUntil.localeCompare(a.validUntil)); // latest first
  if (!valid.length && !expired.length && !shipments.length) return null;
  const q = [...valid].sort((a, b) => a.validUntil.localeCompare(b.validUntil))[0];
  const sh = shipments[0];
  const total = q ? q.lines.reduce((s, l) => s + l.qty * l.unitPrice, 0) : 0;
  const n = valid.length + expired.length + shipments.length;
  return (
    <section className={cx('flex flex-col gap-3 rounded-2xl bg-accent/[0.07] p-5 ring-1 ring-accent/30', !simple && 'mb-5')} aria-labelledby={titleId} data-testid="portal-decide">
      <div className="text-[0.78rem] font-bold text-accent" id={titleId}>확인이 필요한 일 {n}건</div>
      {q && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="text-[1.05rem] font-bold">견적 {q.code} · {formatKRW(total)}{valid.length > 1 ? ` 외 ${valid.length - 1}건` : ''}</div>
            <p className="text-[0.84rem] text-ink-2">유효기간 {formatLocalDate(q.validUntil)}까지 · 납기 {q.promisedDate ? formatLocalDate(q.promisedDate) : '협의'} — 수락하면 바로 주문이 접수됩니다.</p>
          </div>
          <Link href={href('my?tab=quotes')} className="press inline-flex min-h-[48px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-primary px-5 text-[0.92rem] font-bold text-on-primary hover:brightness-110" data-testid="portal-decide-quote">견적 확인·수락 <ArrowRight className="h-4 w-4" /></Link>
        </div>
      )}
      {expired.length > 0 && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between" data-testid="portal-decide-expired">
          <div className="min-w-0">
            <div className="text-[1.05rem] font-bold">유효기간 지난 견적 {expired.length}건 · {expired[0].code}</div>
            <p className="text-[0.84rem] text-ink-2">{formatLocalDate(expired[0].validUntil, 'long')}에 유효기간이 끝나 수락할 수 없습니다 — 같은 제품으로 다시 견적을 요청해 주세요.</p>
          </div>
          <Link href={href(`request/quote${expired[0].lines[0] ? `?product=${expired[0].lines[0].productId}` : ''}`)} className="press inline-flex min-h-[48px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-line bg-raised px-5 text-[0.92rem] font-bold text-ink" data-testid="portal-decide-requote">다시 견적 요청 <ArrowRight className="h-4 w-4" /></Link>
        </div>
      )}
      {sh && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="text-[1.05rem] font-bold">배송 중 · 주문 {ds.orders[sh.orderId]?.code ?? ''}{shipments.length > 1 ? ` 외 ${shipments.length - 1}건` : ''}</div>
            <p className="text-[0.84rem] text-ink-2">{sh.carrier} {sh.trackingNo} — 도착하면 수령 확인을 눌러 주세요.</p>
          </div>
          <Link href={href(`orders/${sh.orderId}`)} className={cx('press inline-flex min-h-[48px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-5 text-[0.92rem] font-bold', q ? 'border border-line bg-raised text-ink' : 'bg-primary text-on-primary hover:brightness-110')} data-testid="portal-decide-receipt">배송 확인·수령 <ArrowRight className="h-4 w-4" /></Link>
        </div>
      )}
    </section>
  );
}

export function PortalHome() {
  const { profile, ds, member, now } = useTenant();
  const todayLocal = toLocalDate(now);
  const href = usePortalHref();
  const p = profile.portal;
  const banner = portalBanner(profile.slug);
  const products = Object.values(ds.products).filter((x) => x.status === 'active').slice(0, 6);
  const me = member.customerId ? ds.customers[member.customerId] : null;
  const myQuotes = Object.values(ds.quotes).filter((q) => q.status === 'sent');
  const myDeliveries = Object.values(ds.shipments).filter((x) => x.status === 'shipped' && !x.receivedConfirmedByCustomer);
  const myOrders = Object.values(ds.orders).filter((o) => !['closed', 'cancelled', 'delivered'].includes(o.status));
  const myReq = Object.values(ds.requests).filter((r) => ['submitted', 'received', 'in_progress'].includes(r.status));
  const apps = [...new Set(Object.values(ds.products).flatMap((x) => x.applications))].slice(0, 6);
  return (
    <div>
      <ViewSplit
        storageKey={`portal-home:${profile.slug}`}
        more="제품·메뉴 전체 보기"
        summary={
          <div className="space-y-4">
            {me && <DecideCard quotes={myQuotes} shipments={myDeliveries} simple />}
            <section className="rounded-3xl bg-shell p-6 text-on-shell" aria-labelledby="ph-simple">
              <p className="text-[0.82rem] font-semibold text-wordmark">{p.brandLine}</p>
              <h1 id="ph-simple" className="mt-1 text-[1.5rem] font-bold leading-snug">{p.heroTitle}</h1>
              <div className="mt-4 grid gap-2 sm:grid-cols-3">
                <Link href={href(p.primaryCta.path)} className="press flex h-14 items-center justify-center rounded-2xl bg-white px-4 text-[1rem] font-bold text-[rgb(var(--shell))]" data-testid="simple-portal-primary">{p.primaryCta.label}</Link>
                <Link href={href('my')} className="press flex h-14 items-center justify-center rounded-2xl border border-white/40 px-4 text-[1rem] font-bold text-white">내 요청·주문 확인</Link>
                <Link href={href('request/inquiry')} className="press flex h-14 items-center justify-center rounded-2xl border border-white/40 px-4 text-[1rem] font-bold text-white">담당자에게 문의</Link>
              </div>
            </section>
            {me && (myQuotes.length > 0 || myOrders.length > 0 || myReq.length > 0) && (
              <section className="rounded-2xl border border-line bg-raised p-5">
                <div className="text-[1.05rem] font-bold">{me.name}님의 진행 현황</div>
                <ul className="mt-2 space-y-2 text-[0.92rem]">
                  {myQuotes.slice(0, 1).map((q) => <li key={q.id}><Link href={href('my?tab=quotes')} className="flex justify-between gap-2 hover:underline"><span>견적 {q.code}</span><Badge tone="accent">{quoteCustomerStatus(q, todayLocal).label}</Badge></Link></li>)}
                  {myOrders.slice(0, 2).map((o) => { const st = orderCustomerStatus(ds, o); return <li key={o.id}><Link href={href(`orders/${o.id}`)} className="block hover:underline"><span className="flex justify-between gap-2"><span>주문 {o.code}</span><Badge tone={TONE[st.tone]}>{st.label}</Badge></span>{st.tone === 'action' && <span className="mt-0.5 block text-[0.8rem] text-warning" data-testid="simple-order-notice">{st.detail}</span>}</Link></li>; })}
                  {myReq.slice(0, 2).map((r) => { const st = requestCustomerStatus(ds, r); return <li key={r.id}><Link href={href(`requests/${r.id}`)} className="block hover:underline" data-testid="simple-home-request"><span className="flex justify-between gap-2"><span className="min-w-0 truncate">{r.title}</span><Badge tone={TONE[st.tone]}>{st.label}</Badge></span></Link></li>; })}
                </ul>
              </section>
            )}
          </div>
        }
      >
      {me && <DecideCard quotes={myQuotes} shipments={myDeliveries} />}
      <section className="relative -mx-4 overflow-hidden rounded-none text-white md:mx-0 md:rounded-3xl">
        <HeroBackdrop />
        <div className="relative grid items-center gap-6 px-6 py-10 md:grid-cols-[1.3fr_1fr] md:px-10 md:py-14">
          <div>
            <p className="text-[0.82rem] font-bold text-[rgb(var(--wordmark))]">{p.brandLine}</p>
            <h1 className="mt-2 text-[1.9rem] font-bold leading-tight md:text-[2.6rem]">{p.heroTitle}</h1>
            <p className="mt-3 max-w-xl text-[0.95rem] leading-relaxed text-white/80">{p.heroBody}</p>
            <div className="mt-6 flex flex-wrap gap-2">
              <Link href={href(p.primaryCta.path)} className="press inline-flex h-12 items-center gap-2 rounded-xl bg-white px-5 text-[0.92rem] font-bold text-[rgb(var(--shell))]" data-testid="hero-primary">{p.primaryCta.label} <ArrowRight className="h-4 w-4" /></Link>
              <Link href={href(p.secondaryCta.path)} className="press inline-flex h-12 items-center rounded-xl border border-white/40 px-5 text-[0.92rem] font-bold text-white hover:bg-white/10">{p.secondaryCta.label}</Link>
            </div>
          </div>
          {banner ? (
            <div className="relative h-44 md:h-72" aria-hidden>
              <Image src={banner} alt="" fill unoptimized priority sizes="(max-width: 768px) 100vw, 45vw" className="object-contain object-bottom drop-shadow-2xl md:object-right-bottom" />
              <span className="absolute bottom-0 right-0 rounded-md bg-black/30 px-1.5 py-0.5 text-[0.62rem] text-white/80">제품군 시안 이미지</span>
            </div>
          ) : (
            <div className="relative hidden h-56 md:block" aria-hidden>
              <div className="absolute bottom-0 right-10 flex items-end gap-3">
                <CartridgeArt className="h-48 w-auto drop-shadow-2xl" label={profile.slug === 'gm' ? 'GS' : 'NS'} />
                <CartridgeArt className="h-40 w-auto drop-shadow-2xl" color="#3a3f46" label={profile.slug === 'gm' ? 'GA' : 'NS'} />
                <PailArt className="h-32 w-auto drop-shadow-2xl" label={profile.slug === 'gm' ? 'GM' : 'NS'} />
              </div>
            </div>
          )}
        </div>
      </section>

      {me && (myQuotes.length > 0 || myOrders.length > 0 || myReq.length > 0) && (
        <section className="mt-6">
          <Card className="p-5" data-testid="portal-status-summary">
            <div className="flex items-center justify-between gap-2"><div className="font-bold">{me.name}님의 진행 현황</div><Link href={href('my')} className="text-[0.84rem] text-primary">전체 보기</Link></div>
            <ul className="mt-3 grid gap-2 md:grid-cols-3">
              {myQuotes.slice(0, 2).map((q) => <li key={q.id}><Link href={href('my?tab=quotes')} className="hover-lift press block rounded-xl border border-accent/40 bg-accent/5 p-3"><Badge tone="accent">{quoteCustomerStatus(q, todayLocal).label}</Badge><div className="mt-1 text-[0.86rem] font-medium">견적 {q.code}</div><div className="text-[0.76rem] text-muted">{quoteCustomerStatus(q, todayLocal).nextAction}</div></Link></li>)}
              {myOrders.slice(0, 2).map((o) => { const s = orderCustomerStatus(ds, o); return <li key={o.id}><Link href={href(`orders/${o.id}`)} className="hover-lift press block rounded-xl border border-line p-3"><Badge tone={TONE[s.tone]}>{s.label}</Badge><div className="mt-1 text-[0.86rem] font-medium">주문 {o.code}</div><div className="text-[0.76rem] text-muted">{s.detail}</div></Link></li>; })}
              {myReq.slice(0, 2).map((r) => { const s = requestCustomerStatus(ds, r); return <li key={r.id}><Link href={href(`requests/${r.id}`)} className="hover-lift press block rounded-xl border border-line p-3"><Badge tone="info">{s.label}</Badge><div className="mt-1 truncate text-[0.86rem] font-medium">{r.title}</div><div className="text-[0.76rem] text-muted">{s.detail}</div></Link></li>; })}
            </ul>
          </Card>
        </section>
      )}

      <section className="mt-8">
        <h2 className="sr-only">바로가기</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {p.quickActions.map((q) => {
            const img = quickActionImage(profile.slug, q.label);
            return (
              <Link key={q.label} href={href(q.path)} className="hover-lift press flex flex-col items-center gap-3 rounded-2xl border border-line bg-raised p-4 text-center md:flex-row md:p-5 md:text-left" data-testid={`qa-${q.path}`}>
                {img ? (
                  <span className="relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl bg-soft/70 md:h-20 md:w-20"><Image src={img} alt="" fill unoptimized sizes="80px" className="object-contain p-1.5" /></span>
                ) : (
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-soft"><Icon name={q.icon} className="h-6 w-6 text-primary" /></span>
                )}
                <span className="min-w-0">
                  <span className="block text-[0.98rem] font-bold">{q.label}</span>
                  <span className="mt-0.5 block text-[0.78rem] text-muted">{q.desc}</span>
                </span>
              </Link>
            );
          })}
        </div>
        {p.quickActions.some((q) => quickActionImage(profile.slug, q.label)) && <p className="mt-2 text-right text-[0.72rem] text-muted" data-testid="qa-sample-note">바로가기 그림은 시연용 시안 이미지입니다.</p>}
      </section>

      {profile.type === 'materials_rnd' && (
        <section className="mt-10">
          <h2 className="text-[1.3rem] font-bold">용도별 소재</h2>
          <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-5">
            {apps.map((a) => (
              <Link key={a} href={href(`products?app=${encodeURIComponent(a)}`)} className="hover-lift press rounded-2xl bg-soft/70 p-4 text-center">
                <div className="text-[1rem] font-bold">{a}</div>
                <div className="text-[0.74rem] text-muted">{Object.values(ds.products).filter((x) => x.applications.includes(a)).length}개 제품</div>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="mt-10">
        <div className="flex items-end justify-between"><h2 className="text-[1.3rem] font-bold">{profile.type === 'materials_rnd' ? '대표 소재 제품' : '주요 제품'}</h2><Link href={href('products')} className="text-[0.86rem] text-primary">전체 제품</Link></div>
        <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3">
          {products.map((x) => (
            <Link key={x.id} href={href(`products/${x.id}`)} className="hover-lift press overflow-hidden rounded-2xl border border-line bg-raised" data-testid={`home-product-${x.code}`}>
              <ProductVisual code={x.code} packageLabel={x.packageLabel} color={x.color} className="h-36 rounded-none md:h-44" />
              <div className="p-3.5">
                <div className="text-[0.74rem] text-muted">{x.code} · {x.packageLabel}</div>
                <div className="mt-0.5 line-clamp-2 text-[0.92rem] font-bold">{x.name}</div>
                <div className="mt-1.5 flex flex-wrap gap-1">{x.features.slice(0, 2).map((f) => <Badge key={f}>{f}</Badge>)}</div>
              </div>
            </Link>
          ))}
        </div>
      </section>

      <section className="mt-10 grid gap-4 md:grid-cols-3">
        {[
          ['요청하면 바로 담당자 업무로', '견적·샘플·개발 요청은 같은 번호로 담당자 업무함에 바로 등록됩니다.'],
          ['진행 상황을 전화 없이', '견적·생산 공정·출하·배송 상태를 실시간으로 확인합니다.'],
          ['검증된 자료만 제공', '시험성적서는 품질검사를 통과한 LOT에만 발행됩니다(시연용 문서).'],
        ].map(([t, d]) => (
          <Card key={t} className="p-5"><CheckCircle2 className="h-5 w-5 text-success" /><div className="mt-2 font-bold">{t}</div><p className="mt-1 text-[0.84rem] text-ink-2">{d}</p></Card>
        ))}
      </section>
      <p className="mt-6 rounded-xl border border-warning/25 bg-warning/5 px-4 py-3 text-[0.78rem] text-ink-2">{profile.portal.benefit} — {profile.disclosure}</p>
      </ViewSplit>
    </div>
  );
}
