'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useTenant } from '../data/TenantProvider';
import type { ModuleKey } from '@/config/tenants';
import { EmptyState } from '../components/ui';
import { ScreenBoundary } from '../components/ErrorBoundary';
import { Dashboard } from './screens/Dashboard';
import { CoachScreen } from './screens/Coach';
import { RequestsScreen, RequestDetail } from './screens/Requests';
import { QuoteWorkbench } from './screens/Quote';
import { OrderDetail } from './screens/Order';
import { PlanningScreen } from './screens/Planning';
import { WorkOrderScreen } from './screens/WorkOrder';
import { InventoryScreen } from './screens/Inventory';
import { ProductsScreen } from './screens/Products';
import { FormulationScreen } from './screens/Formulation';
import { RndScreen, ProjectDetail } from './screens/Rnd';
import { ExperimentsScreen, ExperimentDetail } from './screens/Experiments';
import { QualityScreen } from './screens/Quality';
import { CostsScreen } from './screens/Costs';
import { CustomersScreen, CustomerDetail } from './screens/Customers';
import { EvidenceScreen } from './screens/Evidence';
import { GuideScreen } from './screens/Guide';
import { SettingsScreen } from './screens/Settings';
import { WhyAxScreen } from './screens/WhyAx';

/**
 * Route registry for the internal AX surface. Modules not enabled for the company type (e.g. R&D
 * for TYPE B) resolve to a friendly "not available" state instead of a 404.
 */
type Resolved = { module: ModuleKey | null; node: ReactNode };

function resolve(segments: string[]): Resolved {
  const [a, b] = segments;
  switch (a) {
    case undefined:
      return { module: 'dashboard', node: <Dashboard /> };
    case 'coach':
      return { module: 'coach', node: <CoachScreen /> };
    case 'requests':
      return { module: 'requests', node: b ? <RequestDetail id={b} /> : <RequestsScreen /> };
    case 'quotes':
      return { module: 'requests', node: b ? <QuoteWorkbench id={b} /> : <RequestsScreen initialTab="quotes" /> };
    case 'orders':
      return { module: 'requests', node: b ? <OrderDetail id={b} /> : <RequestsScreen initialTab="orders" /> };
    case 'planning':
      return { module: 'planning', node: <PlanningScreen /> };
    case 'work-orders':
      return { module: 'planning', node: b ? <WorkOrderScreen id={b} /> : <PlanningScreen initialTab="workorders" /> };
    case 'inventory':
      return { module: 'inventory', node: <InventoryScreen /> };
    case 'products':
      return { module: 'products', node: <ProductsScreen /> };
    case 'formulation':
      return { module: 'formulation', node: <FormulationScreen /> };
    case 'rnd':
      return { module: 'rnd', node: b ? <ProjectDetail id={b} /> : <RndScreen /> };
    case 'experiments':
      return { module: 'experiments', node: b ? <ExperimentDetail id={b} /> : <ExperimentsScreen /> };
    case 'quality':
      return { module: 'quality', node: <QualityScreen /> };
    case 'costs':
      return { module: 'costs', node: <CostsScreen /> };
    case 'customers':
      return { module: 'customers', node: b ? <CustomerDetail id={b} /> : <CustomersScreen /> };
    case 'evidence':
      return { module: 'evidence', node: <EvidenceScreen /> };
    case 'guide':
      return { module: 'guide', node: <GuideScreen /> };
    case 'why':
      return { module: 'guide', node: <WhyAxScreen /> };
    case 'settings':
      return { module: 'settings', node: <SettingsScreen /> };
    default:
      return { module: null, node: null };
  }
}

export function AxRouter({ segments }: { segments: string[] }) {
  const { profile, base, mode, can } = useTenant();
  const r = resolve(segments);
  if (!r.module || !r.node) {
    return <EmptyState title="요청한 화면을 찾을 수 없습니다" desc="주소를 확인하거나 메뉴에서 다시 선택해 주세요." action={<Link className="text-primary underline" href={`${base}/ax`}>대시보드로 이동</Link>} />;
  }
  if (!profile.modules.includes(r.module)) {
    return (
      <EmptyState
        title="이 기업 유형에서는 제공하지 않는 기능입니다"
        desc={`${profile.typeLabel} 시연에서는 이 모듈을 사용하지 않습니다. 연구개발형 소재 제조기업(TYPE A)에서 확인할 수 있습니다.`}
        action={<Link className="text-primary underline" href={`${base}/ax`}>대시보드로 이동</Link>}
      />
    );
  }
  return (
    <ScreenBoundary resetKey={segments.join('/')} recipeHidden={mode === 'LIVE' && !can('formulaLines.read')}>
      <div className="animate-fade-up">{r.node}</div>
    </ScreenBoundary>
  );
}
