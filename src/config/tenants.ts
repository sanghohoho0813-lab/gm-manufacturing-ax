import type { ProcessStepConfig, TenantSettings, TenantType } from '@/domain/types';

/**
 * Company profiles. One codebase — the profile decides labels, enabled modules, menu density,
 * process steps and demo data. Adding a third manufacturing type means adding a profile + seed,
 * not copying screens.
 */

export type ModuleKey =
  | 'dashboard'
  | 'coach'
  | 'requests'
  | 'orders'
  | 'planning'
  | 'workOrders'
  | 'inventory'
  | 'products'
  | 'formulation'
  | 'rnd'
  | 'experiments'
  | 'quality'
  | 'costs'
  | 'customers'
  | 'evidence'
  | 'guide'
  | 'settings';

export interface MenuItem {
  key: ModuleKey;
  label: string;
  path: string;
  icon: string;
  roles?: string[];
}

export interface MenuGroup {
  key: 'ops' | 'growth' | 'ax' | 'admin';
  label: string;
  items: MenuItem[];
}

export interface PortalConfig {
  brandLine: string;
  heroTitle: string;
  heroBody: string;
  primaryCta: { label: string; path: string };
  secondaryCta: { label: string; path: string };
  quickActions: { label: string; path: string; icon: string; desc: string }[];
  nav: { label: string; path: string }[];
  futureExpansion: { key: string; label: string; summary: string; features: string[] }[];
  benefit: string;
}

export interface TenantProfile {
  slug: string;
  type: TenantType;
  typeLabel: string;
  typeCode: 'A' | 'B';
  companyName: string;
  shortName: string;
  axName: string;
  isFictional: boolean;
  tagline: string;
  description: string;
  highlights: string[];
  axAreas: string[];
  modules: ModuleKey[];
  menu: MenuGroup[];
  terms: {
    formulation: string;
    formulationPlural: string;
    request: string;
    workOrder: string;
    customer: string;
    product: string;
  };
  portal: PortalConfig;
  seed: number;
  disclosure: string;
}

const baseSteps = (scale: number): ProcessStepConfig[] => [
  { id: 'receive', name: '원재료 입고', kind: 'receiving', capacityPerDay: 0, costPerUnit: 0, setupCost: 0, conditionKeys: [], enabled: true },
  { id: 'weigh', name: '계량·준비', kind: 'material_issue', capacityPerDay: 6000 * scale, costPerUnit: 14, setupCost: 20000, conditionKeys: [], enabled: true },
  { id: 'mix', name: '배합·가공', kind: 'process', capacityPerDay: 3000 * scale, costPerUnit: 58, setupCost: 120000, conditionKeys: ['temperatureC', 'mixingMin', 'vacuumKPa'], enabled: true },
  { id: 'fill', name: '충진·조립', kind: 'process', capacityPerDay: 2400 * scale, costPerUnit: 44, setupCost: 60000, conditionKeys: ['fillSpeed'], enabled: true },
  { id: 'qc', name: '품질검사', kind: 'inspection', capacityPerDay: 3 + scale, costPerUnit: 9, setupCost: 0, conditionKeys: [], enabled: true },
  { id: 'pack', name: '포장', kind: 'packing', capacityPerDay: 4000 * scale, costPerUnit: 24, setupCost: 10000, conditionKeys: [], enabled: true },
  { id: 'ship', name: '출하', kind: 'shipping', capacityPerDay: 0, costPerUnit: 0, setupCost: 0, conditionKeys: [], enabled: true },
];

export function defaultSettings(type: TenantType): TenantSettings {
  const isA = type === 'materials_rnd';
  return {
    timezone: 'Asia/Seoul',
    processSteps: baseSteps(isA ? 6 : 1),
    workDays: [1, 2, 3, 4, 5],
    minMarginBp: isA ? 2000 : 1800,
    targetMarginBp: isA ? 3200 : 3000,
    defaultScrapRateBp: 250,
    reworkCostPerUnit: isA ? 180 : 150,
    quoteValidityDays: 14,
    shippingLeadDays: 1,
    agedStockDays: 120,
    dormantCustomerDays: 90,
    requestSlaHours: 24,
    experimentCostKrw: 450000,
    holdingCostRateBpPerYear: 1800,
    baselines: {},
    axOwnerName: isA ? '연구소장(시연 계정)' : '공장장(시연 계정)',
  };
}

const futureB: PortalConfig['futureExpansion'] = [
  { key: 'contract', label: '거래처 전용 계약단가', summary: '거래처별 연간 계약단가와 물량 할인을 포털에서 바로 적용합니다.', features: ['거래처별 단가표', '물량 구간 할인', '계약 만료 알림'] },
  { key: 'subscription', label: '정기 공급 예약', summary: '반복 주문을 주기별로 예약해 재고와 생산계획에 자동 반영합니다.', features: ['주기 설정', '자동 발주서', '생산계획 연동'] },
  { key: 'partner', label: '대리점 파트너센터', summary: '대리점이 재고·주문·판촉을 함께 관리하는 파트너 공간입니다.', features: ['대리점 재고 조회', '판촉물 신청', '대리점별 실적'] },
  { key: 'api', label: '구매시스템(API) 연동', summary: '거래처 구매 시스템과 발주·출하 데이터를 자동으로 주고받습니다.', features: ['발주 자동 수신', '출하 정보 송신', '세금계산서 연동'] },
];

const futureA: PortalConfig['futureExpansion'] = [
  { key: 'codev', label: '공동개발 프로젝트룸', summary: '고객사 연구원과 시험 계획·결과를 함께 검토하는 협업 공간입니다.', features: ['시험 계획 공유', '결과 코멘트', '승인 이력'] },
  { key: 'spec', label: '고객 스펙 자동 매칭', summary: '고객 도면·스펙 문서를 등록하면 승인 제품과 조건을 비교합니다.', features: ['스펙 항목 추출', '승인 제품 비교', '차이 리포트'] },
  { key: 'supply', label: '연간 공급 계약·VMI', summary: '연간 물량 계약과 고객사 재고 기반 자동 보충(VMI)을 운영합니다.', features: ['연간 계약 물량', '고객 재고 연동', '자동 보충 출하'] },
  { key: 'global', label: '해외 고객 기술자료 센터', summary: '수출 고객용 다국어 기술자료·인증서를 제공합니다.', features: ['다국어 TDS', '인증서 관리', '해외 샘플 요청'] },
];

export const TENANT_PROFILES: Record<string, TenantProfile> = {
  gm: {
    slug: 'gm',
    type: 'materials_rnd',
    typeLabel: '연구개발형 소재 제조기업',
    typeCode: 'A',
    companyName: '지엠코리아',
    shortName: '지엠코리아',
    axName: 'Materials AX',
    isFictional: false,
    tagline: '실리콘·실란트·기능성 화학소재 — 배합 설계부터 양산·공급까지',
    description: '소재 연구개발 데이터와 생산·품질 기록을 하나로 연결해, 승인된 배합을 기준으로 원가와 물성 목표를 함께 관리하는 소재 제조 AX 제안 샘플입니다.',
    highlights: ['소재 R&D 프로젝트·실험 이력', '배합·원가 최적화 엔진(규칙 기반)', 'LOT·품질·실제원가 연결', '고객 요구 물성 기반 승인 제품 추천'],
    axAreas: ['연구개발 관리', '배합·원가 최적화', '제조·품질 최적화', '소재 고객 플랫폼'],
    modules: ['dashboard', 'coach', 'rnd', 'formulation', 'experiments', 'requests', 'orders', 'planning', 'workOrders', 'inventory', 'products', 'quality', 'costs', 'customers', 'evidence', 'guide', 'settings'],
    menu: [
      {
        key: 'ops',
        label: '운영',
        items: [
          { key: 'dashboard', label: '대시보드', path: '', icon: 'LayoutDashboard' },
          { key: 'coach', label: '오늘의 AX', path: 'coach', icon: 'Sparkles' },
          { key: 'planning', label: '생산계획·LOT', path: 'planning', icon: 'Factory' },
          { key: 'inventory', label: '원재료·재고', path: 'inventory', icon: 'Boxes' },
        ],
      },
      {
        key: 'ax',
        label: '소재 R&D·AX',
        items: [
          { key: 'rnd', label: '연구개발 과제', path: 'rnd', icon: 'FlaskConical' },
          { key: 'formulation', label: '배합·원가 엔진', path: 'formulation', icon: 'Atom' },
          { key: 'quality', label: '품질·시험', path: 'quality', icon: 'ShieldCheck' },
          { key: 'evidence', label: '실증·성과', path: 'evidence', icon: 'LineChart' },
        ],
      },
      {
        key: 'growth',
        label: '고객·매출',
        items: [
          { key: 'requests', label: '고객 요청·견적', path: 'requests', icon: 'Inbox' },
          { key: 'customers', label: '거래처·주문', path: 'customers', icon: 'Building2' },
          { key: 'costs', label: '원가·손익', path: 'costs', icon: 'Calculator' },
        ],
      },
      {
        key: 'admin',
        label: '관리',
        items: [
          { key: 'guide', label: '시연·도입 가이드', path: 'guide', icon: 'Presentation' },
          { key: 'settings', label: '설정', path: 'settings', icon: 'Settings' },
        ],
      },
    ],
    terms: { formulation: '배합', formulationPlural: '배합', request: '고객 요청', workOrder: '작업지시(LOT)', customer: '고객사', product: '소재 제품' },
    portal: {
      brandLine: 'GM MATERIALS · 기능성 실리콘 소재',
      heroTitle: '용도와 요구 물성으로 찾는 실리콘 소재',
      heroBody: '승인된 시험 데이터로 제품을 비교하고, 맞춤 개발·샘플·견적을 한 곳에서 요청하세요. 진행 상황은 실시간으로 확인할 수 있습니다.',
      primaryCta: { label: '요구조건으로 소재 찾기', path: 'finder' },
      secondaryCta: { label: '맞춤 소재 개발 요청', path: 'request/development' },
      quickActions: [
        { label: '용도별 제품', path: 'products', icon: 'LayoutGrid', desc: '건축·자동차·전자·태양광' },
        { label: '소재 추천', path: 'finder', icon: 'Search', desc: '요구 물성 입력' },
        { label: '샘플 요청', path: 'request/sample', icon: 'TestTube', desc: '평가용 샘플' },
        { label: '기술상담', path: 'request/inquiry', icon: 'MessageSquare', desc: '연구원 답변' },
        { label: '견적·발주', path: 'request/quote', icon: 'FileText', desc: '수량·납기' },
        { label: '기술자료', path: 'documents', icon: 'FileBadge', desc: 'TDS·성적서' },
      ],
      nav: [
        { label: '제품', path: 'products' },
        { label: '소재 추천', path: 'finder' },
        { label: '맞춤 개발', path: 'request/development' },
        { label: '기술자료', path: 'documents' },
        { label: '내 요청·주문', path: 'my' },
      ],
      futureExpansion: futureA,
      benefit: '고객사 연구원은 요구 물성을 한 번 입력하면 승인 제품 추천·개발 진행·시험성적서·발주까지 같은 화면에서 이어서 확인합니다.',
    },
    seed: 20261129,
    disclosure: '제안·시연용 샘플입니다. 실제 지엠코리아의 배합비·제조조건·원재료 가격·시험결과·거래처·재무정보가 아니며, 모든 수치는 가상의 시연 데이터입니다.',
  },
  sme: {
    slug: 'sme',
    type: 'general_mfg',
    typeLabel: '일반 중소 제조기업',
    typeCode: 'B',
    companyName: '누리실링산업 (가상 기업)',
    shortName: '누리실링',
    axName: 'Smart Factory AX',
    isFictional: true,
    tagline: '연매출 10~30억 규모 실리콘·접착제·실란트 제조 — 수주·원가·재고·생산·품질',
    description: '견적 요청부터 원가 계산, 재고 확인, 작업지시, 품질검사, 출하, 실제 원가 확인까지 한 흐름으로 연결한 범용 중소 제조 AX 샘플입니다. 공정 이름과 순서를 바꿔 다른 제조업에도 적용할 수 있습니다.',
    highlights: ['견적 요청 즉시 원가·마진·납기 계산', '원재료 부족·발주 추천', '공정별 실적·불량 원인', '거래처별 재주문 시점·수익성'],
    axAreas: ['대표 운영 대시보드', '수주·생산계획', '원재료·재고', '품질·원가·거래처'],
    modules: ['dashboard', 'coach', 'requests', 'orders', 'planning', 'workOrders', 'inventory', 'products', 'quality', 'costs', 'customers', 'evidence', 'guide', 'settings'],
    menu: [
      {
        key: 'ops',
        label: '운영',
        items: [
          { key: 'dashboard', label: '대표 대시보드', path: '', icon: 'LayoutDashboard' },
          { key: 'coach', label: '오늘의 AX', path: 'coach', icon: 'Sparkles' },
          { key: 'planning', label: '생산계획·작업', path: 'planning', icon: 'Factory' },
          { key: 'inventory', label: '원재료·재고', path: 'inventory', icon: 'Boxes' },
        ],
      },
      {
        key: 'growth',
        label: '고객·매출',
        items: [
          { key: 'requests', label: '견적·주문', path: 'requests', icon: 'Inbox' },
          { key: 'customers', label: '거래처', path: 'customers', icon: 'Building2' },
          { key: 'costs', label: '원가·손익', path: 'costs', icon: 'Calculator' },
        ],
      },
      {
        key: 'ax',
        label: 'AX·성과',
        items: [
          { key: 'quality', label: '품질관리', path: 'quality', icon: 'ShieldCheck' },
          { key: 'products', label: '제품·구성표', path: 'products', icon: 'Package' },
          { key: 'evidence', label: '실증·성과', path: 'evidence', icon: 'LineChart' },
        ],
      },
      {
        key: 'admin',
        label: '관리',
        items: [
          { key: 'guide', label: '시연·도입 가이드', path: 'guide', icon: 'Presentation' },
          { key: 'settings', label: '설정', path: 'settings', icon: 'Settings' },
        ],
      },
    ],
    terms: { formulation: '제품 구성표', formulationPlural: '제품 구성표', request: '견적 요청', workOrder: '작업지시', customer: '거래처', product: '제품' },
    portal: {
      brandLine: 'NURI SEALING · 실란트·접착제 전문 제조',
      heroTitle: '필요한 수량과 납기만 입력하면 견적이 시작됩니다',
      heroBody: '제품을 비교하고 견적·샘플·재주문을 바로 요청하세요. 생산과 출하 진행 상황을 전화 없이 확인할 수 있습니다.',
      primaryCta: { label: '견적 요청하기', path: 'request/quote' },
      secondaryCta: { label: '제품 둘러보기', path: 'products' },
      quickActions: [
        { label: '제품 검색', path: 'products', icon: 'Search', desc: '용도·용량별' },
        { label: '견적 요청', path: 'request/quote', icon: 'FileText', desc: '수량·납기 입력' },
        { label: '샘플 요청', path: 'request/sample', icon: 'TestTube', desc: '현장 테스트용' },
        { label: '재주문', path: 'my', icon: 'RefreshCw', desc: '지난 주문 품목으로' },
        { label: '생산·배송 현황', path: 'my', icon: 'Truck', desc: '실시간 확인' },
        { label: '문의하기', path: 'request/inquiry', icon: 'MessageSquare', desc: '담당자 회신' },
      ],
      nav: [
        { label: '제품', path: 'products' },
        { label: '견적 요청', path: 'request/quote' },
        { label: '주문·배송', path: 'my' },
        { label: '문의', path: 'request/inquiry' },
      ],
      futureExpansion: futureB,
      benefit: '거래처는 견적·발주·생산·배송 현황을 전화 없이 확인하고, 지난 주문을 한 번에 재주문합니다.',
    },
    seed: 20261130,
    disclosure: '가상의 중소 제조기업을 가정한 제안·시연용 샘플입니다. 기업명·거래처·수치는 모두 가상이며 실제 도입 성과가 아닙니다.',
  },
};

export const TENANT_SLUGS = Object.keys(TENANT_PROFILES);

export function getProfile(slug: string): TenantProfile | null {
  return TENANT_PROFILES[slug] ?? null;
}
