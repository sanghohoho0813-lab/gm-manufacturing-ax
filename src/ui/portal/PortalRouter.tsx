'use client';

import Link from 'next/link';
import { useTenant } from '../data/TenantProvider';
import { EmptyState } from '../components/ui';
import { ScreenBoundary } from '../components/ErrorBoundary';
import { PortalHome } from './screens/Home';
import { ProductList, ProductDetailPage } from './screens/Products';
import { Finder } from './screens/Finder';
import { RequestForm } from './screens/RequestForm';
import { MyPage, PortalOrderDetail, PortalRequestDetail } from './screens/My';
import { Documents, CoaDoc, TdsDoc } from './screens/Documents';

export function PortalRouter({ segments }: { segments: string[] }) {
  const { profile, base } = useTenant();
  const [a, b, c] = segments;
  let node: React.ReactNode = null;
  switch (a) {
    case undefined: node = <PortalHome />; break;
    case 'products': node = b ? <ProductDetailPage id={b} /> : <ProductList />; break;
    case 'finder': node = profile.type === 'materials_rnd' ? <Finder /> : null; break;
    case 'request':
      if (b === 'quote' || b === 'sample' || b === 'inquiry' || (b === 'development' && profile.type === 'materials_rnd')) node = <RequestForm type={b} />;
      break;
    case 'my': node = <MyPage />; break;
    case 'orders': node = b ? <PortalOrderDetail id={b} /> : <MyPage initialTab="orders" />; break;
    case 'requests': node = b ? <PortalRequestDetail id={b} /> : <MyPage />; break;
    case 'documents': node = b === 'tds' && c ? <TdsDoc productId={c} /> : b === 'coa' && c ? <CoaDoc inspectionId={c} /> : <Documents />; break;
  }
  if (!node) return <EmptyState title="요청한 화면을 찾을 수 없습니다" desc="이 기업 유형에서 제공하지 않거나 주소가 잘못되었습니다." action={<Link className="text-primary underline" href={`${base}/portal`}>홈으로</Link>} />;
  return (
    <ScreenBoundary resetKey={segments.join('/')}>
      <div className="animate-fade-up">{node}</div>
    </ScreenBoundary>
  );
}
