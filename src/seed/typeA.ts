import type { DataSet, Experiment, Material, Member, Product, PropertyKey } from '@/domain/types';
import { SeedBuilder } from './builder';
import { buildHistory, declinedQuotes, fixInspectionLabels, fixMaterialLotTimeline, openOrder, type Staff } from './scenario';
import { TENANT_PROFILES, defaultSettings } from '@/config/tenants';
import { addDays } from '@/domain/calendar';

/**
 * TYPE A — materials R&D manufacturer demo ("지엠코리아" proposal sample).
 * IMPORTANT: every formulation ratio, price, test result, customer and volume below is FICTIONAL demo data.
 * Real company data (배합비·제조조건·원가·실험결과·거래처·재무) is NOT used.
 */

// v3 (2026.12): same loss-allowance fix as the TYPE B seed (B-03)
// v4 (2026.12): a returned customer sample evaluation on the GE-430 project (B-11)
export const GM_SEED_VERSION = 'gm-2026.12-v8';

export function seedTypeA(nowIso: string, tenantId = 'demo-gm'): DataSet {
  const profile = TENANT_PROFILES.gm;
  const b = new SeedBuilder(
    { tenantId, slug: 'gm', type: 'materials_rnd', mode: 'DEMO', companyName: profile.companyName, shortName: profile.shortName, isFictional: false, seedVersion: GM_SEED_VERSION, seededAt: nowIso, lastUpdatedAt: nowIso, revision: 1 },
    defaultSettings('materials_rnd'),
    nowIso,
    profile.seed,
  );
  const ds = b.ds;

  const member = (id: string, name: string, role: Member['role'], title: string, canApprove = false, customerId: string | null = null) =>
    b.add('members', { id, name, role, title, customerId, status: 'active', canApprove }, b.daysAgo(300));
  member('gm_u_owner', '시연 대표', 'owner', '대표 (시연 계정)', true);
  member('gm_u_lab', '윤서연', 'researcher', '연구소장 (승인권자)', true);
  member('gm_u_res', '이준혁', 'researcher', '선임연구원');
  member('gm_u_mgr', '박지훈', 'manager', '생산팀장');
  member('gm_u_prod', '김현수', 'production', '생산반장');
  member('gm_u_qc', '최은지', 'quality', '품질팀장');
  member('gm_u_sales', '한도윤', 'sales', '기술영업팀장');
  member('gm_u_pur', '오세라', 'purchasing', '구매담당');
  const staff: Staff = { owner: 'gm_u_owner', manager: 'gm_u_mgr', sales: 'gm_u_sales', production: 'gm_u_prod', quality: 'gm_u_qc', purchasing: 'gm_u_pur', researcher: 'gm_u_res' };

  const customers = [
    ['c01', '한빛커튼월(가상)', '건축', '서울 금천', 'A'],
    ['c02', '대양창호시스템(가상)', '건축', '경기 김포', 'A'],
    ['c03', '세진오토파츠(가상)', '자동차', '울산 북구', 'A'],
    ['c04', '누리전자모듈(가상)', '전자부품', '충북 청주', 'B'],
    ['c05', '청운솔라(가상)', '태양광', '충북 음성', 'B'],
    ['c06', '동일산업자재(가상)', '산업용', '대전 대덕', 'B'],
    ['c07', '라온디스플레이(가상)', '전자부품', '경기 평택', 'C'],
  ] as const;
  for (const [key, name, segment, region, grade] of customers) {
    b.add('customers', { id: `gm_${key}`, code: `CUS-${key.slice(1)}`, name, segment, region, grade, contactName: '구매·기술 담당자', contactPhone: '010-0000-0000 (가상)', paymentTermsDays: grade === 'A' ? 60 : 45, salesRepId: 'gm_u_sales', internalNote: '' }, b.daysAgo(500));
    member(`gm_cu_${key}`, `${name.replace('(가상)', '')} 담당자`, 'customer', '고객사 담당자 (시연 계정)', false, `gm_${key}`);
  }

  const mat = (id: string, code: string, name: string, category: Material['category'], unit: Material['unit'], price: number, safety: number, lead: number, multiple: number, supplier: string, shelf: number | null, group: string | null, tags: string[] = [], datasheet: Record<string, string> = {}) =>
    b.add('materials', { id, code, name, category, unit, price, safetyStock: safety, leadTimeDays: lead, orderMultiple: multiple, supplier, approvedForFormulation: true, substitutionGroup: group, tags, shelfLifeDays: shelf, datasheet }, b.daysAgo(500));
  mat('gm_rp01', 'RM-P01', 'PDMS 폴리머 20,000cSt', 'polymer', 'kg', 6900, 3_000_000, 10, 1_000_000, '글로벌실리콘 A사(가상)', 365, 'pdms', [], { 점도: '20,000 cSt', 비중: '0.97' });
  mat('gm_rp02', 'RM-P02', 'PDMS 폴리머 80,000cSt', 'polymer', 'kg', 7600, 2_000_000, 10, 1_000_000, '글로벌실리콘 A사(가상)', 365, 'pdms', [], { 점도: '80,000 cSt', 비중: '0.98' });
  mat('gm_ro01', 'RM-O01', '실리콘 오일 100cSt', 'plasticizer', 'kg', 5400, 800_000, 10, 200_000, '글로벌실리콘 A사(가상)', 365, 'plast', [], { 점도: '100 cSt' });
  mat('gm_ro02', 'RM-O02', '파라핀계 가소제', 'plasticizer', 'kg', 2100, 200_000, 5, 200_000, '국내정유 B사(가상)', 365, 'plast', ['non_silicone'], { 비고: '블리딩 시험 필요(시연 메모)' });
  mat('gm_rf01', 'RM-F01', '퓸드 실리카(친수성)', 'filler_reinforcing', 'kg', 15800, 300_000, 14, 100_000, '실리카 C사(가상)', 720, 'silica', [], { BET: '200 m²/g' });
  mat('gm_rf02', 'RM-F02', '퓸드 실리카(소수성)', 'filler_reinforcing', 'kg', 21000, 200_000, 14, 100_000, '실리카 C사(가상)', 720, 'silica', [], { BET: '150 m²/g' });
  mat('gm_rf03', 'RM-F03', '침강 탄산칼슘(표면처리)', 'filler_extending', 'kg', 980, 4_000_000, 7, 1_000_000, '광물 D사(가상)', 720, 'caco3', [], { 입도: '0.07 µm' });
  mat('gm_rf04', 'RM-F04', '중질 탄산칼슘', 'filler_extending', 'kg', 380, 2_000_000, 5, 1_000_000, '광물 D사(가상)', 720, 'caco3', [], { 입도: '2.0 µm' });
  mat('gm_rf05', 'RM-F05', '구상 알루미나', 'filler_thermal', 'kg', 6400, 1_500_000, 14, 500_000, '세라믹 E사(가상)', 720, 'thermal', [], { 평균입경: '10 µm' });
  mat('gm_rf06', 'RM-F06', '수산화알루미늄', 'filler_thermal', 'kg', 2300, 400_000, 10, 500_000, '세라믹 E사(가상)', 720, 'thermal', [], { 평균입경: '8 µm' });
  mat('gm_rx01', 'RM-X01', '옥심계 가교제', 'crosslinker', 'kg', 12400, 200_000, 14, 100_000, '케미칼 F사(가상)', 180, 'xl', ['oxime']);
  mat('gm_rx02', 'RM-X02', '알콕시계 가교제', 'crosslinker', 'kg', 9800, 300_000, 14, 100_000, '케미칼 F사(가상)', 180, 'xl', []);
  mat('gm_rc01', 'RM-C01', '주석계 촉매', 'catalyst', 'kg', 72000, 20_000, 21, 25_000, '수입 G사(가상)', 180, 'cat', ['tin']);
  mat('gm_rc02', 'RM-C02', '티타늄 킬레이트 촉매', 'catalyst', 'kg', 54000, 20_000, 21, 25_000, '수입 G사(가상)', 180, 'cat', []);
  mat('gm_ra01', 'RM-A01', '아미노 실란 커플링제', 'adhesion_promoter', 'kg', 38000, 40_000, 14, 25_000, '케미칼 F사(가상)', 365, 'ap', []);
  mat('gm_ra02', 'RM-A02', '에폭시 실란 커플링제', 'adhesion_promoter', 'kg', 41000, 40_000, 14, 25_000, '케미칼 F사(가상)', 365, 'ap', []);
  mat('gm_rg01', 'RM-G01', '흑색 안료', 'pigment', 'kg', 8800, 30_000, 7, 25_000, '안료 H사(가상)', 720, null);
  mat('gm_rg02', 'RM-G02', '백색 안료(TiO2)', 'pigment', 'kg', 6200, 60_000, 7, 25_000, '안료 H사(가상)', 720, null);
  mat('gm_pk01', 'PK-01', '300ml 카트리지', 'packaging', 'ea', 102, 80_000, 10, 20_000, '용기 I사(가상)', null, null);
  mat('gm_pk02', 'PK-02', '노즐·캡', 'packaging', 'ea', 30, 100_000, 10, 20_000, '용기 I사(가상)', null, null);
  mat('gm_pk03', 'PK-03', '라벨', 'packaging', 'ea', 14, 120_000, 7, 20_000, '인쇄 J사(가상)', null, null);
  mat('gm_pk04', 'PK-04', '박스·완충재(개당)', 'packaging', 'ea', 28, 120_000, 7, 20_000, '인쇄 J사(가상)', null, null);
  mat('gm_pk05', 'PK-05', '20kg 페일 용기', 'packaging', 'ea', 4100, 800, 10, 200, '용기 I사(가상)', null, null);
  mat('gm_pk06', 'PK-06', '330ml 산업용 카트리지', 'packaging', 'ea', 118, 20_000, 10, 10_000, '용기 I사(가상)', null, null);

  b.add('priceChanges', { materialId: 'gm_rp02', previousPrice: 7040, newPrice: 7600, effectiveDate: b.dateAgo(30), reason: '글로벌 실리콘 수급 불안(가상)' }, b.daysAgo(30));
  b.add('priceChanges', { materialId: 'gm_rf05', previousPrice: 6000, newPrice: 6400, effectiveDate: b.dateAgo(50), reason: '수입 단가 인상(가상)' }, b.daysAgo(50));

  const cart = [{ materialId: 'gm_pk01', qtyPerUnit: 1 }, { materialId: 'gm_pk02', qtyPerUnit: 1 }, { materialId: 'gm_pk03', qtyPerUnit: 1 }, { materialId: 'gm_pk04', qtyPerUnit: 1 }];
  const cart330 = [{ materialId: 'gm_pk06', qtyPerUnit: 1 }, { materialId: 'gm_pk02', qtyPerUnit: 1 }, { materialId: 'gm_pk03', qtyPerUnit: 1 }, { materialId: 'gm_pk04', qtyPerUnit: 1 }];
  const formulation = (id: string, code: string, name: string, productId: string | null, projectId: string | null, lines: [string, number][], status: 'approved' | 'testing' | 'draft' | 'rejected', approvedDaysAgo: number | null, basedOnId: string | null = null, changeSummary = '최초 승인 배합', revision = 1) =>
    b.add('formulations', { id, code, name, productId, projectId, basedOnId, revision, status, lines: lines.map(([materialId, bp]) => ({ materialId, bp })), processLossBp: 120, note: '시연용 가상 배합', changeSummary, approvedBy: status === 'approved' ? 'gm_u_lab' : null, approvedAt: approvedDaysAgo !== null ? b.daysAgo(approvedDaysAgo, 16) : null, rejectedReason: status === 'rejected' ? '점도 목표 미달 — 가소제 증량 후 재설계' : null }, b.daysAgo((approvedDaysAgo ?? 10) + 20));
  const product = (id: string, code: string, name: string, category: string, apps: string[], pkg: string, fill: number, price: number, moq: number, packaging: Product['packaging'], fid: string, spec: Product['spec'], desc: string, features: string[], color: string, status: Product['status'] = 'active') =>
    b.add('products', { id, code, name, category, applications: apps, packageLabel: pkg, fillWeightG: fill, listPrice: price, minOrderQty: moq, formulationId: fid, packaging, spec, isPublic: true, status, description: desc, features, shelfLifeMonths: 12, color }, b.daysAgo(400));

  const L100: [string, number][] = [['gm_rp01', 3800], ['gm_ro01', 1200], ['gm_rf01', 500], ['gm_rf03', 3900], ['gm_rx02', 450], ['gm_rc01', 20], ['gm_ra01', 80], ['gm_rg02', 50]];
  formulation('gm_f100', 'F-GS100-R3', 'GS-100 중성 실란트 R3', 'gm_p100', null, L100, 'approved', 260, null, '알콕시 경화계 — 범용 건축용', 3);
  formulation('gm_f100p', 'F-GS100P-R3', 'GS-100 페일용 R3', 'gm_p100p', null, L100, 'approved', 260, 'gm_f100', 'GS-100 R3와 동일 배합(페일 포장)', 3);
  formulation('gm_f220', 'F-GS220-R2', 'GS-220 구조용 R2', 'gm_p220', 'gm_prj_h5', [['gm_rp02', 5200], ['gm_ro01', 800], ['gm_rf02', 900], ['gm_rf03', 2400], ['gm_rx01', 550], ['gm_rc01', 30], ['gm_ra01', 120]], 'approved', 70, null, '접착 증진제 증량(접착강도 개선)', 2);
  formulation('gm_f350', 'F-GS350-R1', 'GS-350 고내후 R1', 'gm_p350', 'gm_prj_h1', [['gm_rp02', 4800], ['gm_ro01', 1000], ['gm_rf01', 700], ['gm_rf03', 3000], ['gm_rx02', 400], ['gm_rc01', 25], ['gm_ra02', 75]], 'approved', 112);
  formulation('gm_f410', 'F-GE410-R2', 'GE-410 방열 R2', 'gm_p410', 'gm_prj_h4', [['gm_rp01', 1800], ['gm_ro01', 300], ['gm_rf05', 7400], ['gm_rx02', 350], ['gm_rc02', 50], ['gm_ra02', 100]], 'approved', 84, null, '알루미나 함량 최적화', 2);
  formulation('gm_f520', 'F-GA520-R1', 'GA-520 자동차 RTV R1', 'gm_p520', 'gm_prj_h3', [['gm_rp01', 4400], ['gm_ro01', 900], ['gm_rf01', 800], ['gm_rf03', 3400], ['gm_rx02', 380], ['gm_rc01', 20], ['gm_ra01', 100]], 'approved', 93);
  formulation('gm_f610', 'F-GP610-R1', 'GP-610 태양광 R1', 'gm_p610', 'gm_prj_h2', [['gm_rp02', 4600], ['gm_ro01', 900], ['gm_rf02', 600], ['gm_rf03', 3400], ['gm_rx02', 380], ['gm_rc02', 40], ['gm_ra02', 80]], 'approved', 109);

  product('gm_p100', 'GS-100', '중성 실리콘 실란트 (건축 일반)', '건축용 실란트', ['건축'], '300ml 카트리지', 420, 3400, 2000, cart, 'gm_f100', { tackFreeMin: { max: 30, typical: 20 }, tensileMPa: { min: 1.2, typical: 1.6 }, elongationPct: { min: 350, typical: 450 }, hardnessShoreA: { min: 20, max: 35, typical: 27 }, heatResistC: { min: 150, typical: 180 } }, '창호·내외장 줄눈용 범용 중성 실란트. 금속·유리 비부식성.', ['중성 경화', '저취', '범용 접착'], '백색·회색·흑색');
  product('gm_p100p', 'GS-100P', '중성 실리콘 실란트 20kg (설비 토출용)', '건축용 실란트', ['건축', '산업용'], '20kg 페일', 20000, 138000, 20, [{ materialId: 'gm_pk05', qtyPerUnit: 1 }], 'gm_f100p', { tackFreeMin: { max: 30, typical: 20 }, tensileMPa: { min: 1.2, typical: 1.6 }, elongationPct: { min: 350, typical: 450 } }, '자동 토출 설비용 대용량 포장', ['설비 토출', '대량 공급'], '백색');
  product('gm_p220', 'GS-220', '구조용 실리콘 실란트 (커튼월)', '구조용 실란트', ['건축'], '300ml 카트리지', 450, 6400, 2000, cart, 'gm_f220', { tensileMPa: { min: 2.0, typical: 2.4 }, elongationPct: { min: 250, typical: 320 }, hardnessShoreA: { min: 30, max: 45, typical: 38 }, adhesionMPa: { min: 0.9, typical: 1.1 }, tackFreeMin: { max: 40, typical: 25 } }, '커튼월 유리 구조 접착용 고강도 실란트', ['고강도', '내후성', '구조 접착'], '흑색');
  product('gm_p350', 'GS-350', '고내후 외장 실리콘 실란트', '건축용 실란트', ['건축'], '300ml 카트리지', 430, 4600, 2000, cart, 'gm_f350', { tensileMPa: { min: 1.5, typical: 1.9 }, elongationPct: { min: 400, typical: 520 }, hardnessShoreA: { min: 20, max: 35, typical: 26 }, heatResistC: { min: 180, typical: 200 } }, '외장 패널·석재 줄눈용 고내후 실란트', ['고신율', '오염 저감'], '회색');
  product('gm_p410', 'GE-410', '방열 실리콘 (전자부품)', '전자용 실리콘', ['전자부품'], '330ml 산업용 카트리지', 900, 18500, 500, cart330, 'gm_f410', { thermalCondW: { min: 1.5, typical: 1.6 }, viscosityPas: { max: 200, typical: 160 }, hardnessShoreA: { max: 75, typical: 65 }, heatResistC: { min: 200, typical: 220 } }, '전력 모듈·LED 방열용 실리콘(비부식 경화계)', ['열전도', '비부식', '절연'], '회백색');
  product('gm_p520', 'GA-520', '자동차용 RTV 접착 실란트', '자동차용 실리콘', ['자동차'], '300ml 카트리지', 400, 7900, 1000, cart, 'gm_f520', { adhesionMPa: { min: 1.5, typical: 1.8 }, tensileMPa: { min: 2.2, typical: 2.6 }, elongationPct: { min: 300, typical: 380 }, heatResistC: { min: 200, typical: 230 } }, '엔진·램프 하우징 실링용 RTV', ['내열', '내유', '고접착'], '흑색');
  product('gm_p610', 'GP-610', '태양광 모듈 프레임 실란트', '태양광용 실리콘', ['태양광'], '300ml 카트리지', 420, 5400, 2000, cart, 'gm_f610', { adhesionMPa: { min: 1.0, typical: 1.3 }, elongationPct: { min: 300, typical: 400 }, heatResistC: { min: 180, typical: 200 }, tackFreeMin: { max: 30, typical: 18 } }, '모듈 프레임·정션박스 접착 실링', ['내UV', '고접착'], '백색');

  // ---------------- experiments for approved formulations (reviewed history)
  const exp = (code: string, formulationId: string, projectId: string | null, attempt: number, daysAgo: number, measured: Partial<Record<PropertyKey, number>>, outcome: 'pass' | 'fail', retestOf: string | null = null): Experiment =>
    b.add('experiments', {
      code, projectId, formulationId, retestOf, attempt, purpose: attempt > 1 ? '재실험' : '승인 시험',
      conditions: { cureTempC: 23, humidityPct: 50, cureDays: 7 }, propertiesToMeasure: Object.keys(measured) as PropertyKey[], measured, status: 'reviewed', outcome,
      enteredBy: 'gm_u_res', enteredAt: b.daysAgo(daysAgo + 1, 17), reviewedBy: 'gm_u_lab', reviewedAt: b.daysAgo(daysAgo, 11), reviewNote: outcome === 'pass' ? '목표 충족' : '목표 미달 — 배합 조정', plannedDate: b.dateAgo(daysAgo + 8), costKrw: 450000,
    }, b.daysAgo(daysAgo + 9), 'gm_u_res');
  exp('EXP-H100-1', 'gm_f100', null, 1, 262, { tackFreeMin: 21, tensileMPa: 1.62, elongationPct: 455, hardnessShoreA: 27, heatResistC: 182 }, 'pass');
  exp('EXP-H100P-1', 'gm_f100p', null, 1, 262, { tackFreeMin: 21, tensileMPa: 1.62, elongationPct: 455 }, 'pass');
  const h1a = exp('EXP-H1-1', 'gm_f350', 'gm_prj_h1', 1, 140, { tensileMPa: 1.42, elongationPct: 480, hardnessShoreA: 27, heatResistC: 195 }, 'fail');
  const h1b = exp('EXP-H1-2', 'gm_f350', 'gm_prj_h1', 2, 125, { tensileMPa: 1.88, elongationPct: 515, hardnessShoreA: 26, heatResistC: 201 }, 'pass', h1a.id);
  exp('EXP-H1-3', 'gm_f350', 'gm_prj_h1', 3, 114, { tensileMPa: 1.91, elongationPct: 522, hardnessShoreA: 26, heatResistC: 203 }, 'pass', h1b.id);
  const h2a = exp('EXP-H2-1', 'gm_f610', 'gm_prj_h2', 1, 122, { adhesionMPa: 0.92, elongationPct: 390, heatResistC: 198, tackFreeMin: 19 }, 'fail');
  exp('EXP-H2-2', 'gm_f610', 'gm_prj_h2', 2, 110, { adhesionMPa: 1.31, elongationPct: 402, heatResistC: 201, tackFreeMin: 18 }, 'pass', h2a.id);
  exp('EXP-H3-1', 'gm_f520', 'gm_prj_h3', 1, 104, { adhesionMPa: 1.62, tensileMPa: 2.4, elongationPct: 360, heatResistC: 225 }, 'fail');
  exp('EXP-H3-2', 'gm_f520', 'gm_prj_h3', 2, 95, { adhesionMPa: 1.81, tensileMPa: 2.62, elongationPct: 384, heatResistC: 231 }, 'pass');
  exp('EXP-H4-1', 'gm_f410', 'gm_prj_h4', 1, 86, { thermalCondW: 1.61, viscosityPas: 158, hardnessShoreA: 64, heatResistC: 221 }, 'pass');
  exp('EXP-H5-1', 'gm_f220', 'gm_prj_h5', 1, 80, { tensileMPa: 2.31, elongationPct: 310, hardnessShoreA: 39, adhesionMPa: 0.82, tackFreeMin: 26 }, 'fail');
  exp('EXP-H5-2', 'gm_f220', 'gm_prj_h5', 2, 72, { tensileMPa: 2.42, elongationPct: 322, hardnessShoreA: 38, adhesionMPa: 1.12, tackFreeMin: 25 }, 'pass');

  // historical projects (transferred) — lead time sample
  const histProject = (id: string, code: string, title: string, customerId: string | null, application: string, startDaysAgo: number, approvedDaysAgo: number, baseF: string | null, productId: string, targets: Record<string, { min?: number; max?: number }>) =>
    b.add('projects', { id, code, title, customerId, requestId: null, application, targets, targetCostPerKg: null, excludedTags: [], baseFormulationId: baseF, leadResearcherId: 'gm_u_res', status: 'transferred', dueDate: null, transferredProductId: productId, note: '' }, b.daysAgo(startDaysAgo), 'gm_u_res');
  histProject('gm_prj_h1', 'PRJ-2506-01', 'GS-350 고내후 외장 실란트 개발', 'gm_c01', '건축', 170, 112, 'gm_f100', 'gm_p350', { tensileMPa: { min: 1.5 }, elongationPct: { min: 400 }, heatResistC: { min: 180 } });
  histProject('gm_prj_h2', 'PRJ-2507-02', 'GP-610 태양광 프레임 실란트', 'gm_c05', '태양광', 150, 109, 'gm_f100', 'gm_p610', { adhesionMPa: { min: 1.0 }, elongationPct: { min: 300 } });
  histProject('gm_prj_h3', 'PRJ-2507-03', 'GA-520 자동차 RTV 접착 실란트', 'gm_c03', '자동차', 140, 93, 'gm_f100', 'gm_p520', { adhesionMPa: { min: 1.5 }, heatResistC: { min: 200 } });
  histProject('gm_prj_h4', 'PRJ-2508-01', 'GE-410 방열 성능 개선(R2)', 'gm_c04', '전자부품', 120, 84, 'gm_f410', 'gm_p410', { thermalCondW: { min: 1.5 }, viscosityPas: { max: 200 } });
  histProject('gm_prj_h5', 'PRJ-2508-02', 'GS-220 구조용 접착력 개선(R2)', 'gm_c01', '건축', 100, 70, 'gm_f220', 'gm_p220', { adhesionMPa: { min: 0.9 }, tensileMPa: { min: 2.0 } });

  // ---------------- stock & history
  const open = (id: string, qty: number, daysAgo: number) => b.receipt(id, qty, b.daysAgo(daysAgo, 9));
  for (const [id, q] of [['gm_rp01', 30_000_000], ['gm_rp02', 20_000_000], ['gm_ro01', 8_000_000], ['gm_ro02', 600_000], ['gm_rf01', 3_000_000], ['gm_rf02', 2_000_000], ['gm_rf03', 30_000_000], ['gm_rf04', 3_000_000], ['gm_rf05', 6_000_000], ['gm_rf06', 1_000_000], ['gm_rx01', 1_500_000], ['gm_rx02', 3_000_000], ['gm_rc01', 120_000], ['gm_rc02', 80_000], ['gm_ra01', 300_000], ['gm_ra02', 200_000], ['gm_rg01', 100_000], ['gm_rg02', 200_000], ['gm_pk01', 1_200_000], ['gm_pk02', 1_500_000], ['gm_pk03', 1_500_000], ['gm_pk04', 1_500_000], ['gm_pk05', 6_000], ['gm_pk06', 120_000]] as const) open(id, q, 100);

  buildHistory(b, [
    { customerId: 'gm_c01', userId: 'gm_cu_c01', intervalDays: 18, firstDaysAgo: 115, lastDaysAgo: 14, products: [{ productId: 'gm_p220', min: 8000, max: 14000, weight: 2 }, { productId: 'gm_p350', min: 4000, max: 8000, weight: 1 }] },
    { customerId: 'gm_c02', userId: 'gm_cu_c02', intervalDays: 21, firstDaysAgo: 112, lastDaysAgo: 16, products: [{ productId: 'gm_p100', min: 10000, max: 16000, weight: 2 }, { productId: 'gm_p220', min: 4000, max: 6000, weight: 1 }] },
    { customerId: 'gm_c03', userId: 'gm_cu_c03', intervalDays: 28, firstDaysAgo: 110, lastDaysAgo: 20, products: [{ productId: 'gm_p520', min: 5000, max: 8000 }] },
    { customerId: 'gm_c04', userId: 'gm_cu_c04', intervalDays: 30, firstDaysAgo: 108, lastDaysAgo: 24, products: [{ productId: 'gm_p410', min: 2000, max: 3500 }] },
    { customerId: 'gm_c05', userId: 'gm_cu_c05', intervalDays: 24, firstDaysAgo: 105, lastDaysAgo: 18, products: [{ productId: 'gm_p610', min: 3000, max: 5000 }] },
    { customerId: 'gm_c06', userId: 'gm_cu_c06', intervalDays: 16, firstDaysAgo: 118, lastDaysAgo: 12, products: [{ productId: 'gm_p100', min: 15000, max: 25000, weight: 3 }, { productId: 'gm_p100p', min: 200, max: 400, weight: 1 }] },
  ], staff, { leadWorkDays: 10, hotTempShare: 0.25, lateShare: 0.12 });

  declinedQuotes(b, staff, [
    { customerId: 'gm_c02', productId: 'gm_p350', qty: 6000, daysAgo: 66, status: 'declined', reason: '사양 변경으로 보류', priceFactor: 1 },
    { customerId: 'gm_c04', productId: 'gm_p410', qty: 5000, daysAgo: 58, status: 'declined', reason: '열전도율 2.0 이상 필요', priceFactor: 1 },
    { customerId: 'gm_c03', productId: 'gm_p520', qty: 10000, daysAgo: 44, status: 'expired', reason: '', priceFactor: 1 },
    { customerId: 'gm_c06', productId: 'gm_p100', qty: 30000, daysAgo: 35, status: 'declined', reason: '단가 조건', priceFactor: 1.06 },
  ]);

  // ---------------- current production situation
  openOrder(b, staff, { customerId: 'gm_c06', userId: 'gm_cu_c06', productId: 'gm_p100', qty: 20000, placedDaysAgo: 5, promisedInWorkDays: 4, stage: 'in_progress', stepIndex: 1, mixTemp: 32 });
  openOrder(b, staff, { customerId: 'gm_c01', userId: 'gm_cu_c01', productId: 'gm_p350', qty: 6000, placedDaysAgo: 8, promisedInWorkDays: 2, stage: 'qc_hold', mixTemp: 24 });
  openOrder(b, staff, { customerId: 'gm_c04', userId: 'gm_cu_c04', productId: 'gm_p410', qty: 3000, placedDaysAgo: 3, promisedInWorkDays: 6, stage: 'planned' });
  openOrder(b, staff, { customerId: 'gm_c01', userId: 'gm_cu_c01', productId: 'gm_p220', qty: 12000, placedDaysAgo: 2, promisedInWorkDays: 12, stage: 'confirmed' });
  openOrder(b, staff, { customerId: 'gm_c02', userId: 'gm_cu_c02', productId: 'gm_p220', qty: 6000, placedDaysAgo: 1, promisedInWorkDays: 14, stage: 'confirmed' });
  openOrder(b, staff, { customerId: 'gm_c05', userId: 'gm_cu_c05', productId: 'gm_p610', qty: 4000, placedDaysAgo: 9, promisedInWorkDays: 1, stage: 'ready_to_ship' });
  openOrder(b, staff, { customerId: 'gm_c06', userId: 'gm_cu_c06', productId: 'gm_p100p', qty: 300, placedDaysAgo: 10, promisedInWorkDays: 0, stage: 'shipped' });
  openOrder(b, staff, { customerId: 'gm_c03', userId: 'gm_cu_c03', productId: 'gm_p520', qty: 6000, placedDaysAgo: 13, promisedInWorkDays: 0, stage: 'delivered' });

  for (const [id, target] of [['gm_rp01', 8_000_000], ['gm_rp02', 7_000_000], ['gm_ro01', 3_000_000], ['gm_rf01', 900_000], ['gm_rf02', 800_000], ['gm_rf03', 12_000_000], ['gm_rx01', 600_000], ['gm_rx02', 900_000], ['gm_rc01', 60_000], ['gm_rc02', 60_000], ['gm_ra01', 120_000], ['gm_ra02', 100_000], ['gm_pk01', 300_000], ['gm_pk02', 400_000], ['gm_pk03', 400_000], ['gm_pk04', 400_000], ['gm_pk06', 40_000]] as const) b.topUp(id, target, 6);
  // alumina is short for the planned GE-410 order (scenario)
  const aluminaOnHand = ds.ledger.filter((e) => e.itemId === 'gm_rf05').reduce((s, e) => s + e.onHandDelta, 0);
  if (aluminaOnHand > 1_200_000) b.ledger({ itemType: 'material', itemId: 'gm_rf05', lotNo: 'ADJ-QC-HOLD', kind: 'scrap', onHandDelta: -(aluminaOnHand - 1_200_000), reservedDelta: 0, unitPrice: 6400, refType: 'adjust', refId: 'qc-reject', occurredAt: b.daysAgo(7, 16), note: '입고 검사 불합격 LOT 폐기(가상)' });
  b.add('purchaseOrders', { code: b.code('PO', b.dateAgo(2)), materialId: 'gm_rp02', qty: 3_000_000, unitPrice: 7600, supplier: '글로벌실리콘 A사(가상)', status: 'ordered', expectedDate: b.workDaysFrom(b.today, 6), recommendationId: null, orderedAt: b.daysAgo(2, 10), receivedAt: null, receivedLotNo: null }, b.daysAgo(2, 10), 'gm_u_pur');

  // ---------------- current R&D situation
  b.add('projects', { id: 'gm_prj_01', code: 'PRJ-2611-01', title: 'GS-150E 저원가 중성 실란트 (원가 절감 과제)', customerId: null, requestId: null, application: '건축', targets: { tackFreeMin: { max: 30 }, tensileMPa: { min: 1.2 }, elongationPct: { min: 350 }, hardnessShoreA: { min: 20, max: 35 } }, targetCostPerKg: 5250, excludedTags: [], baseFormulationId: 'gm_f100', leadResearcherId: 'gm_u_res', status: 'design', dueDate: addDays(b.today, 45), transferredProductId: null, note: 'GS-100 대비 kg당 원가 3% 이상 절감 목표(시연 가정)' }, b.daysAgo(6), 'gm_u_lab');

  const devReq = b.add('requests', { code: b.code('REQ', b.dateAgo(24)), type: 'development', customerId: 'gm_c07', requesterName: '라온디스플레이 소재개발팀', title: '고열전도 방열 실리콘 개발 요청 (2.0 W/m·K)', message: '차세대 모듈용으로 열전도율 2.0 이상, 주석 촉매 미사용 조건이 필요합니다.', lines: [], requestedDueDate: addDays(b.today, 30), requirement: { application: '전자부품', targets: { thermalCondW: { min: 2.0 }, viscosityPas: { max: 220 }, hardnessShoreA: { max: 75 }, heatResistC: { min: 200 } }, targetPricePerKg: 26000, annualVolumeKg: 12000, excludedTags: ['tin'] }, status: 'in_progress', assigneeId: 'gm_u_res', dueBy: null, answer: '', linkedQuoteId: null, linkedProjectId: 'gm_prj_02', linkedOrderId: null, linkedSampleId: null, rejectReason: null, attachments: [{ fileId: 'demo-file-spec-01', name: '방열소재_요구사양서(가상).pdf', size: 482_000, mime: 'application/pdf' }], receivedAt: b.daysAgo(23, 10), answeredAt: null }, b.daysAgo(24, 15), 'gm_cu_c07');
  b.add('projects', { id: 'gm_prj_02', code: 'PRJ-2611-02', title: '고열전도 방열 실리콘 GE-430 (고객 개발 요청)', customerId: 'gm_c07', requestId: devReq.id, application: '전자부품', targets: { thermalCondW: { min: 2.0 }, viscosityPas: { max: 220 }, hardnessShoreA: { max: 75 }, heatResistC: { min: 200 } }, targetCostPerKg: null, excludedTags: ['tin'], baseFormulationId: 'gm_f410', leadResearcherId: 'gm_u_res', status: 'testing', dueDate: addDays(b.today, 30), transferredProductId: null, note: '알루미나 증량 + 가소제 조정' }, b.daysAgo(23, 11), 'gm_u_lab');
  formulation('gm_f430d1', 'F-GE430-D1', 'GE-430 개발 D1', null, 'gm_prj_02', [['gm_rp01', 1500], ['gm_ro01', 300], ['gm_rf05', 7800], ['gm_rx02', 300], ['gm_rc02', 50], ['gm_ra02', 50]], 'rejected', null, 'gm_f410', '구상 알루미나 74% → 78%');
  ds.formulations.gm_f430d1.approvedAt = null;
  formulation('gm_f430d2', 'F-GE430-D2', 'GE-430 개발 D2', null, 'gm_prj_02', [['gm_rp01', 1450], ['gm_ro01', 450], ['gm_rf05', 7700], ['gm_rx02', 300], ['gm_rc02', 50], ['gm_ra02', 50]], 'testing', null, 'gm_f430d1', '점도 개선: 실리콘 오일 3% → 4.5%');
  ds.formulations.gm_f430d2.approvedAt = null;
  const e1 = b.add('experiments', { code: 'EXP-2611-01', projectId: 'gm_prj_02', formulationId: 'gm_f430d1', retestOf: null, attempt: 1, purpose: '1차 배합 평가', conditions: { cureTempC: 23, humidityPct: 50, cureDays: 7 }, propertiesToMeasure: ['thermalCondW', 'viscosityPas', 'hardnessShoreA', 'heatResistC'], measured: { thermalCondW: 1.92, viscosityPas: 246, hardnessShoreA: 73, heatResistC: 214 }, status: 'reviewed', outcome: 'fail', enteredBy: 'gm_u_res', enteredAt: b.daysAgo(12, 17), reviewedBy: 'gm_u_lab', reviewedAt: b.daysAgo(11, 10), reviewNote: '열전도·점도 목표 미달 → 가소제 증량 D2 설계', plannedDate: b.dateAgo(19), costKrw: 450000 }, b.daysAgo(19), 'gm_u_res');
  b.add('experiments', { code: 'EXP-2611-02', projectId: 'gm_prj_02', formulationId: 'gm_f430d2', retestOf: e1.id, attempt: 2, purpose: 'D2 재실험', conditions: { cureTempC: 23, humidityPct: 50, cureDays: 7 }, propertiesToMeasure: ['thermalCondW', 'viscosityPas', 'hardnessShoreA', 'heatResistC'], measured: { thermalCondW: 2.04, viscosityPas: 205, hardnessShoreA: 72, heatResistC: 216 }, status: 'result_entered', outcome: null, enteredBy: 'gm_u_res', enteredAt: b.hoursAgo(20), reviewedBy: null, reviewedAt: null, reviewNote: '', plannedDate: b.dateAgo(8), costKrw: 450000 }, b.daysAgo(9), 'gm_u_res');

  // (B-11) the customer evaluated a D1 sample before D2 — their words point the next test at heat transfer and dispensing
  const smp1 = b.add('samples', { code: b.code('SMP', b.dateAgo(17)), requestId: devReq.id, customerId: 'gm_c07', productId: null, formulationId: 'gm_f430d1', qty: 3, status: 'feedback_received', shippedAt: b.daysAgo(17, 14), feedback: 'rejected', feedbackNote: '시험 모듈 표면 온도가 기존품보다 높게 나왔고, 디스펜서로 토출이 어려웠습니다. (시연용 가상 의견)', aspects: ['heat_transfer', 'hard_to_apply'], feedbackAt: b.daysAgo(14, 10) }, b.daysAgo(18, 9), 'gm_u_res');
  ds.requests[devReq.id].linkedSampleId = smp1.id;

  // customer requests waiting
  b.add('requests', { code: b.code('REQ', b.today), type: 'development', customerId: 'gm_c06', requesterName: '동일산업자재 품질팀', title: '저VOC 실내용 실란트 개발 가능 여부', message: '실내 공사 현장 VOC 기준 강화로 저VOC 제품이 필요합니다. 기존 GS-100 수준 물성 유지 조건입니다.', lines: [], requestedDueDate: addDays(b.today, 60), requirement: { application: '건축', targets: { tackFreeMin: { max: 30 }, tensileMPa: { min: 1.2 }, elongationPct: { min: 350 } }, targetPricePerKg: null, annualVolumeKg: 40000, excludedTags: ['non_silicone'] }, status: 'submitted', assigneeId: null, dueBy: null, answer: '', linkedQuoteId: null, linkedProjectId: null, linkedOrderId: null, linkedSampleId: null, rejectReason: null, attachments: [], receivedAt: null, answeredAt: null }, b.hoursAgo(30), 'gm_cu_c06');
  b.add('requests', { code: b.code('REQ', b.today), type: 'sample', customerId: 'gm_c05', requesterName: '청운솔라 구매팀', title: 'GP-610 신규 라인 평가용 샘플 10개', message: '신규 모듈 라인 평가용입니다.', lines: [{ productId: 'gm_p610', qty: 10 }], requestedDueDate: b.workDaysFrom(b.today, 3), requirement: null, status: 'submitted', assigneeId: null, dueBy: null, answer: '', linkedQuoteId: null, linkedProjectId: null, linkedOrderId: null, linkedSampleId: null, rejectReason: null, attachments: [], receivedAt: null, answeredAt: null }, b.hoursAgo(5), 'gm_cu_c05');
  const qreq = b.add('requests', { code: b.code('REQ', b.today), type: 'quote', customerId: 'gm_c03', requesterName: '세진오토파츠 구매팀', title: 'GA-520 8,000개 정기 견적', message: '다음 분기 물량입니다.', lines: [{ productId: 'gm_p520', qty: 8000 }], requestedDueDate: b.workDaysFrom(b.today, 12), requirement: null, status: 'received', assigneeId: 'gm_u_sales', dueBy: null, answer: '', linkedQuoteId: null, linkedProjectId: null, linkedOrderId: null, linkedSampleId: null, rejectReason: null, attachments: [], receivedAt: b.hoursAgo(3), answeredAt: null }, b.hoursAgo(6), 'gm_cu_c03');
  const qline = b.orderLine('gm_p520', 8000);
  const qd = b.add('quotes', { code: b.code('QT', b.today), requestId: qreq.id, customerId: 'gm_c03', revision: 1, previousQuoteId: null, lines: [{ productId: 'gm_p520', qty: 8000, unitPrice: 7900, unitCostSnapshot: qline.unitCostSnapshot, costDetailSnapshot: qline.costDetailSnapshot, formulationIdSnapshot: 'gm_f520' }], promisedDate: b.workDaysFrom(b.today, 12), validUntil: addDays(b.today, 14), status: 'draft', approvalReason: null, approvedBy: null, approvedAt: null, sentAt: null, decidedAt: null, declineReason: null, rejectNote: null, customerNote: '', internalNote: '' }, b.hoursAgo(2), 'gm_u_sales');
  qreq.linkedQuoteId = qd.id;
  const sline = b.orderLine('gm_p100', 10000);
  b.add('quotes', { code: b.code('QT', b.dateAgo(6)), requestId: null, customerId: 'gm_c02', revision: 1, previousQuoteId: null, lines: [{ productId: 'gm_p100', qty: 10000, unitPrice: 3400, unitCostSnapshot: sline.unitCostSnapshot, costDetailSnapshot: sline.costDetailSnapshot, formulationIdSnapshot: 'gm_f100' }], promisedDate: b.workDaysFrom(b.today, 9), validUntil: addDays(b.today, 2), status: 'sent', approvalReason: null, approvedBy: 'gm_u_sales', approvedAt: b.daysAgo(6, 15), sentAt: b.daysAgo(6, 16), decidedAt: null, declineReason: null, rejectNote: null, customerNote: '', internalNote: '' }, b.daysAgo(6, 14), 'gm_u_sales');
  const pline = b.orderLine('gm_p410', 5000);
  // annual-volume price deliberately below the 20 % minimum margin, so the approval story is true (≈ 14 %)
  const lowPrice = Math.round((pline.unitCostSnapshot / 0.86) / 10) * 10;
  b.add('quotes', { code: b.code('QT', b.today), requestId: null, customerId: 'gm_c04', revision: 1, previousQuoteId: null, lines: [{ productId: 'gm_p410', qty: 5000, unitPrice: lowPrice, unitCostSnapshot: pline.unitCostSnapshot, costDetailSnapshot: pline.costDetailSnapshot, formulationIdSnapshot: 'gm_f410' }], promisedDate: b.workDaysFrom(b.today, 15), validUntil: addDays(b.today, 14), status: 'pending_approval', submittedBy: 'gm_u_sales', approvalReason: `마진 ${(((lowPrice - pline.unitCostSnapshot) / lowPrice) * 100).toFixed(1)}% < 기준 20% — 연간 물량 조건 단가`, approvedBy: null, approvedAt: null, sentAt: null, decidedAt: null, declineReason: null, rejectNote: null, customerNote: '연간 6만 개 조건', internalNote: '알루미나 단가 인상 반영 필요' }, b.hoursAgo(18), 'gm_u_sales');

  fixInspectionLabels(b);

  // (B-03 claims) an open quality claim the customer reported by phone — demo data, no stock effect (no hold yet)
  {
    const sh = Object.values(ds.shipments).filter((s) => s.status === 'delivered' && s.customerId === 'gm_c01' && s.lines[0]?.productId === 'gm_p350').sort((a, b2) => (a.deliveredAt ?? '').localeCompare(b2.deliveredAt ?? '')).pop();
    if (sh) {
      const cl = b.add('claims', { code: b.code('CLM', b.dateAgo(2)), customerId: sh.customerId, orderId: sh.orderId, shipmentId: sh.id, productId: sh.lines[0].productId, lotNo: sh.lines[0].lotNo, qty: 120, reason: 'adhesion', description: '일부 유리 부착면에서 경화 후 들뜸이 보인다는 현장 연락. (시연용 가상 문의)', reportSource: { method: 'phone', contact: '구매팀 과장', recordedBy: '한도윤', recordedAt: b.daysAgo(2, 14) }, status: 'open', lotHold: false, returnedQty: 0, returnedAt: null, handlerId: null, startedAt: null, closedAt: null, cause: null, finding: '', customerMessage: '', restockQty: 0, scrapQty: 0, remedy: null, creditAmount: 0, replacementOrderId: null, lotAction: null, cost: null }, b.daysAgo(2, 14), 'gm_u_sales');
      b.add('tasks', { title: `품질 클레임 조사: ${cl.code} — LOT ${cl.lotNo}`, kind: 'quality', assigneeRole: 'quality', assigneeId: null, refType: 'claim', refId: cl.id, dueAt: null, status: 'open', completedAt: null }, b.daysAgo(2, 14));
    }
  }

  // (B-06) recommendations adopted in the past, so the before/after effect check has something to compare —
  // fictional demo records (no real adoption); all adopted more than 14 days ago (outside the 7/14-day funnel)
  {
    const step = ds.settings.processSteps.find((s) => s.enabled && s.kind === 'process' && s.conditionKeys.includes('temperatureC'));
    const past: { type: string; title: string; subjectType: string; subjectId: string; role: string; route: string; ago: number }[] = [
      { type: 'reorder', title: 'PDMS 폴리머 80,000cSt 발주 (안전재고 미만 예상)', subjectType: 'material', subjectId: 'gm_rp02', role: 'purchasing', route: '/ax/inventory', ago: 18 },
      { type: 'request_backlog', title: '접수 대기 요청 처리', subjectType: 'request', subjectId: '', role: 'sales', route: '/ax/requests', ago: 30 },
      { type: 'inspection', title: '품질검사 대기 처리', subjectType: 'inspection', subjectId: '', role: 'quality', route: '/ax/quality', ago: 22 },
      ...(step ? [{ type: 'condition', title: `${step.name} 온도 조건 점검`, subjectType: 'step', subjectId: step.id, role: 'production', route: '/ax/quality', ago: 35 }] : []),
    ];
    for (const r of past) {
      b.add('recommendations', { key: `${r.type}:past:${r.ago}`, type: r.type, title: r.title, reason: '시연용 가상 기록 — 과거에 채택한 추천', expectedEffect: '채택 전후 지표 비교 시연', method: 'RULE', inputs: {}, role: r.role as never, route: r.route, subjectType: r.subjectType, subjectId: r.subjectId, priority: 50, status: 'result_recorded', exposedAt: b.daysAgo(r.ago, 8), adoptedAt: b.daysAgo(r.ago, 9), executedAt: b.daysAgo(r.ago, 15), resultAt: b.daysAgo(r.ago - 14, 10), actionRef: null, dismissReason: null, resultNote: '시연용 가상 결과 메모' }, b.daysAgo(r.ago, 8));
    }
  }
  fixMaterialLotTimeline(b);
  ds.meta.lastUpdatedAt = nowIso;
  return ds;
}
