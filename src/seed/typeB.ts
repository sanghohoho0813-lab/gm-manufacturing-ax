import type { DataSet, Material, Member, Product } from '@/domain/types';
import { SeedBuilder } from './builder';
import { buildHistory, declinedQuotes, fixInspectionLabels, fixMaterialLotTimeline, openOrder, type Staff } from './scenario';
import { TENANT_PROFILES, defaultSettings } from '@/config/tenants';
import { addDays } from '@/domain/calendar';

/** TYPE B — fictional SME sealant/adhesive manufacturer (연매출 10~30억 가정). All data is DEMO. */

// v2 (2026.12): finished demo orders are produced with a loss allowance, so a ready order really has its full quantity (B-03)
export const SME_SEED_VERSION = 'sme-2026.12-v6';

export function seedTypeB(nowIso: string, tenantId = 'demo-sme'): DataSet {
  const profile = TENANT_PROFILES.sme;
  const b = new SeedBuilder(
    { tenantId, slug: 'sme', type: 'general_mfg', mode: 'DEMO', companyName: profile.companyName, shortName: profile.shortName, isFictional: true, seedVersion: SME_SEED_VERSION, seededAt: nowIso, lastUpdatedAt: nowIso, revision: 1 },
    defaultSettings('general_mfg'),
    nowIso,
    profile.seed,
  );
  const ds = b.ds;

  // ---------------- members (demo accounts)
  const member = (id: string, name: string, role: Member['role'], title: string, customerId: string | null = null) =>
    b.add('members', { id, name, role, title, customerId, status: 'active', canApprove: role === 'owner' || role === 'manager' }, b.daysAgo(200));
  member('sme_u_owner', '김태성', 'owner', '대표 (시연 계정)');
  member('sme_u_mgr', '이정우', 'manager', '공장장');
  member('sme_u_sales', '박소연', 'sales', '영업과장');
  member('sme_u_prod', '최현우', 'production', '생산반장');
  member('sme_u_qc', '정다은', 'quality', '품질담당');
  member('sme_u_pur', '강민재', 'purchasing', '자재담당');
  const staff: Staff = { owner: 'sme_u_owner', manager: 'sme_u_mgr', sales: 'sme_u_sales', production: 'sme_u_prod', quality: 'sme_u_qc', purchasing: 'sme_u_pur' };

  // ---------------- customers
  const customers = [
    ['c01', '가온창호(가상)', '창호·유리', '경기 화성', 'A', 14],
    ['c02', '다솜건자재(가상)', '건설자재 유통', '서울 강서', 'A', 21],
    ['c03', '바른유리공업(가상)', '창호·유리', '인천 남동', 'B', 30],
    ['c04', '새길인테리어(가상)', '인테리어 시공', '경기 성남', 'B', 28],
    ['c05', '온누리하우징(가상)', '건설자재 유통', '충남 천안', 'B', 25],
    ['c06', '미르테크(가상)', '산업·OEM', '경기 안산', 'B', 35],
    ['c07', '해든산업(가상)', '산업·OEM', '경북 구미', 'C', 40],
    ['c08', '청람건설(가상)', '인테리어 시공', '세종', 'C', 0],
  ] as const;
  for (const [key, name, segment, region, grade] of customers) {
    b.add('customers', { id: `sme_${key}`, code: `CUS-${key.slice(1)}`, name, segment, region, grade, contactName: '구매 담당자', contactPhone: '010-0000-0000 (가상)', paymentTermsDays: grade === 'A' ? 60 : 30, salesRepId: 'sme_u_sales', internalNote: grade === 'A' ? '연간 물량 큰 핵심 거래처 — 단가 민감' : '' }, b.daysAgo(400));
    member(`sme_cu_${key}`, `${name.replace('(가상)', '')} 구매담당`, 'customer', '거래처 담당자 (시연 계정)', `sme_${key}`);
  }

  // ---------------- materials
  const mat = (id: string, code: string, name: string, category: Material['category'], unit: Material['unit'], price: number, safety: number, lead: number, multiple: number, supplier: string, shelf: number | null, group: string | null = null) =>
    b.add('materials', { id, code, name, category, unit, price, safetyStock: safety, leadTimeDays: lead, orderMultiple: multiple, supplier, approvedForFormulation: true, substitutionGroup: group, tags: [], shelfLifeDays: shelf, datasheet: {} }, b.daysAgo(400));
  mat('sme_m01', 'M01', '실리콘 폴리머(PDMS)', 'polymer', 'kg', 6800, 400_000, 7, 200_000, '한빛케미칼(가상)', 365);
  mat('sme_m02', 'M02', '실리콘 오일(가소제)', 'plasticizer', 'kg', 5200, 150_000, 7, 200_000, '한빛케미칼(가상)', 365);
  mat('sme_m03', 'M03', '퓸드 실리카', 'filler_reinforcing', 'kg', 14500, 60_000, 10, 20_000, '대성소재(가상)', 720);
  mat('sme_m04', 'M04', '탄산칼슘(경질)', 'filler_extending', 'kg', 420, 800_000, 3, 25_000, '정우광업(가상)', 720);
  mat('sme_m05', 'M05', '가교제', 'crosslinker', 'kg', 11800, 30_000, 10, 25_000, '한빛케미칼(가상)', 180);
  mat('sme_m06', 'M06', '경화 촉매', 'catalyst', 'kg', 68000, 4_000, 14, 5_000, '수입대행 B사(가상)', 180);
  mat('sme_m07', 'M07', '방곰팡이제', 'additive', 'kg', 42000, 10_000, 14, 10_000, '수입대행 B사(가상)', 365);
  mat('sme_m08', 'M08', '아크릴 에멀전', 'polymer', 'kg', 2600, 600_000, 5, 200_000, '대성소재(가상)', 180);
  mat('sme_m09', 'M09', '우레탄 프리폴리머', 'polymer', 'kg', 7400, 300_000, 6, 200_000, '정우케미칼(가상)', 180);
  mat('sme_m10', 'M10', '접착 수지(SBR)', 'polymer', 'kg', 4800, 200_000, 7, 100_000, '정우광업(가상)', 365);
  mat('sme_m11', 'M11', '백색 안료', 'pigment', 'kg', 6200, 20_000, 7, 25_000, '대성소재(가상)', 720);
  mat('sme_p01', 'P01', '270ml 카트리지', 'packaging', 'ea', 95, 15_000, 7, 5_000, '세림용기(가상)', null);
  mat('sme_p02', 'P02', '노즐·캡', 'packaging', 'ea', 28, 20_000, 7, 10_000, '세림용기(가상)', null);
  mat('sme_p03', 'P03', '라벨', 'packaging', 'ea', 12, 30_000, 5, 10_000, '동진인쇄(가상)', null);
  mat('sme_p04', 'P04', '박스·완충재(개당)', 'packaging', 'ea', 26, 30_000, 5, 10_000, '동진인쇄(가상)', null);
  mat('sme_p05', 'P05', '300ml 카트리지', 'packaging', 'ea', 110, 10_000, 7, 5_000, '세림용기(가상)', null);
  mat('sme_p06', 'P06', '600ml 소시지 필름', 'packaging', 'ea', 140, 3_000, 10, 2_000, '세림용기(가상)', null);
  mat('sme_p07', 'P07', '20kg 페일 용기', 'packaging', 'ea', 3800, 200, 10, 100, '세림용기(가상)', null);

  // price history: PDMS +9.7% 25 days ago, mildewcide +10.5% 40 days ago
  b.add('priceChanges', { materialId: 'sme_m01', previousPrice: 6200, newPrice: 6800, effectiveDate: b.dateAgo(25), reason: '공급사 단가 인상 통보(가상)' }, b.daysAgo(25));
  b.add('priceChanges', { materialId: 'sme_m07', previousPrice: 38000, newPrice: 42000, effectiveDate: b.dateAgo(40), reason: '환율 상승(가상)' }, b.daysAgo(40));

  // ---------------- products + formulations (제품 구성표)
  const cart270 = [{ materialId: 'sme_p01', qtyPerUnit: 1 }, { materialId: 'sme_p02', qtyPerUnit: 1 }, { materialId: 'sme_p03', qtyPerUnit: 1 }, { materialId: 'sme_p04', qtyPerUnit: 1 }];
  const cart300 = [{ materialId: 'sme_p05', qtyPerUnit: 1 }, { materialId: 'sme_p02', qtyPerUnit: 1 }, { materialId: 'sme_p03', qtyPerUnit: 1 }, { materialId: 'sme_p04', qtyPerUnit: 1 }];
  const prod = (id: string, code: string, name: string, category: string, apps: string[], pkg: string, fill: number, price: number, moq: number, packaging: Product['packaging'], lines: [string, number][], desc: string, features: string[], color: string) => {
    const fid = `${id}_f1`;
    b.add('formulations', { id: fid, code: `BOM-${code}`, name: `${name} 구성표`, productId: id, projectId: null, basedOnId: null, revision: 1, status: 'approved', lines: lines.map(([materialId, bp]) => ({ materialId, bp })), processLossBp: 150, note: '', changeSummary: '최초 등록', approvedBy: 'sme_u_mgr', approvedAt: b.daysAgo(380), rejectedReason: null }, b.daysAgo(380));
    b.add('products', { id, code, name, category, applications: apps, packageLabel: pkg, fillWeightG: fill, listPrice: price, minOrderQty: moq, formulationId: fid, packaging, spec: {}, isPublic: true, status: 'active', description: desc, features, shelfLifeMonths: 12, color }, b.daysAgo(380));
  };
  prod('sme_pr100', 'NS-100', '실리콘 실란트 투명 270ml', '실리콘 실란트', ['창호', '욕실', '유리'], '270ml 카트리지', 280, 3500, 500, cart270, [['sme_m01', 6200], ['sme_m02', 2300], ['sme_m03', 900], ['sme_m05', 560], ['sme_m06', 40]], '투명 유리·창호 마감용 범용 실리콘 실란트', ['투명 마감', '빠른 표면 경화', '내후성'], '투명');
  prod('sme_pr110', 'NS-110', '실리콘 실란트 백색 270ml', '실리콘 실란트', ['창호', '내장'], '270ml 카트리지', 300, 2900, 500, cart270, [['sme_m01', 4200], ['sme_m02', 1500], ['sme_m03', 400], ['sme_m04', 3200], ['sme_m05', 560], ['sme_m06', 40], ['sme_m11', 100]], '가장 많이 나가는 범용 백색 실란트', ['경제적', '작업성 우수'], '백색');
  prod('sme_pr200', 'NS-200', '바이오 실란트(방곰팡이) 270ml', '실리콘 실란트', ['욕실', '주방'], '270ml 카트리지', 280, 3400, 500, cart270, [['sme_m01', 5900], ['sme_m02', 2200], ['sme_m03', 900], ['sme_m05', 560], ['sme_m06', 40], ['sme_m07', 400]], '욕실·주방 곰팡이 억제 실란트', ['방곰팡이', '위생 공간용'], '백색/투명');
  prod('sme_pr300', 'NS-300', '아크릴 실란트 300ml', '아크릴 실란트', ['내장', '도장 마감'], '300ml 카트리지', 420, 1900, 1000, cart300, [['sme_m08', 5600], ['sme_m04', 4200], ['sme_m11', 200]], '도장 가능한 내장용 아크릴 실란트', ['도장 가능', '저가형'], '백색');
  prod('sme_pr400', 'NS-400', '우레탄 실란트 600ml', '우레탄 실란트', ['외벽', '콘크리트 줄눈'], '600ml 소시지', 800, 7800, 300, [{ materialId: 'sme_p06', qtyPerUnit: 1 }, { materialId: 'sme_p03', qtyPerUnit: 1 }, { materialId: 'sme_p04', qtyPerUnit: 1 }], [['sme_m09', 6200], ['sme_m04', 3000], ['sme_m02', 700], ['sme_m06', 100]], '외벽·줄눈용 고탄성 우레탄 실란트', ['고탄성', '도장 가능'], '회색');
  prod('sme_pr500', 'NS-500', '다용도 접착제 300ml', '접착제', ['목재', '석고보드', '몰딩'], '300ml 카트리지', 380, 3300, 500, cart300, [['sme_m10', 6000], ['sme_m04', 3600], ['sme_m02', 400]], '몰딩·석고보드 시공용 다용도 접착제', ['초기 접착력', '무용제형'], '베이지');
  prod('sme_pr900', 'NS-900', '실리콘 실란트 대용량 20kg', '실리콘 실란트', ['OEM 라인', '대량 시공'], '20kg 페일', 20000, 145000, 10, [{ materialId: 'sme_p07', qtyPerUnit: 1 }], [['sme_m01', 4200], ['sme_m02', 1500], ['sme_m03', 400], ['sme_m04', 3200], ['sme_m05', 560], ['sme_m06', 40], ['sme_m11', 100]], '자동 토출 설비용 대용량 백색 실란트', ['설비 토출용', '대량 단가'], '백색');

  // basic QC specification (DEMO values) used for inspection items
  const spec = (id: string, s: Product['spec']) => (ds.products[id].spec = s);
  spec('sme_pr100', { tackFreeMin: { max: 30, typical: 15 }, hardnessShoreA: { min: 15, max: 30, typical: 22 }, elongationPct: { min: 300, typical: 420 } });
  spec('sme_pr110', { tackFreeMin: { max: 30, typical: 18 }, hardnessShoreA: { min: 20, max: 35, typical: 27 }, elongationPct: { min: 250, typical: 350 } });
  spec('sme_pr200', { tackFreeMin: { max: 30, typical: 16 }, hardnessShoreA: { min: 15, max: 30, typical: 21 }, elongationPct: { min: 300, typical: 400 } });
  spec('sme_pr300', { tackFreeMin: { max: 40, typical: 25 }, hardnessShoreA: { min: 25, max: 45, typical: 35 } });
  spec('sme_pr400', { tackFreeMin: { max: 120, typical: 80 }, hardnessShoreA: { min: 20, max: 40, typical: 30 }, elongationPct: { min: 500, typical: 650 } });
  spec('sme_pr500', { tackFreeMin: { max: 20, typical: 12 }, adhesionMPa: { min: 0.8, typical: 1.2 } });
  spec('sme_pr900', { tackFreeMin: { max: 30, typical: 18 }, hardnessShoreA: { min: 20, max: 35, typical: 27 } });

  // ---------------- opening stock (old lots) and periodic receipts
  const open = (id: string, qty: number, daysAgo: number) => b.receipt(id, qty, b.daysAgo(daysAgo, 9));
  open('sme_m01', 2_400_000, 130); open('sme_m02', 900_000, 130); open('sme_m03', 260_000, 130); open('sme_m04', 4_000_000, 130);
  open('sme_m05', 200_000, 125); open('sme_m06', 18_000, 125); open('sme_m07', 40_000, 160); open('sme_m08', 2_600_000, 120);
  open('sme_m09', 600_000, 95); open('sme_m10', 300_000, 150); open('sme_m11', 80_000, 130);
  open('sme_p01', 140_000, 100); open('sme_p02', 260_000, 100); open('sme_p03', 300_000, 100); open('sme_p04', 300_000, 100); open('sme_p05', 90_000, 100); open('sme_p06', 6_000, 100); open('sme_p07', 500, 100);
  open('sme_m01', 1_600_000, 60); open('sme_m04', 2_000_000, 50); open('sme_p01', 80_000, 45); open('sme_m08', 1_200_000, 40);
  // slow-moving legacy additive (old spec) — aged / expiring stock example
  mat('sme_m12', 'M12', '내후 첨가제(구 사양)', 'additive', 'kg', 23000, 0, 14, 5_000, '수입대행 B사(가상)', 180);
  open('sme_m12', 85_000, 165);

  // ---------------- history (≈120 days)
  buildHistory(b, [
    { customerId: 'sme_c01', userId: 'sme_cu_c01', intervalDays: 14, firstDaysAgo: 118, lastDaysAgo: 12, products: [{ productId: 'sme_pr110', min: 3000, max: 5000, weight: 3 }, { productId: 'sme_pr100', min: 1500, max: 2500, weight: 1 }] },
    { customerId: 'sme_c02', userId: 'sme_cu_c02', intervalDays: 21, firstDaysAgo: 115, lastDaysAgo: 15, products: [{ productId: 'sme_pr300', min: 4000, max: 6000, weight: 2 }, { productId: 'sme_pr110', min: 3000, max: 4000, weight: 1 }] },
    { customerId: 'sme_c03', userId: 'sme_cu_c03', intervalDays: 30, firstDaysAgo: 110, lastDaysAgo: 20, products: [{ productId: 'sme_pr100', min: 2000, max: 3000 }] },
    { customerId: 'sme_c04', userId: 'sme_cu_c04', intervalDays: 28, firstDaysAgo: 105, lastDaysAgo: 18, products: [{ productId: 'sme_pr200', min: 1000, max: 1500 }] },
    { customerId: 'sme_c05', userId: 'sme_cu_c05', intervalDays: 25, firstDaysAgo: 112, lastDaysAgo: 22, products: [{ productId: 'sme_pr110', min: 2000, max: 3000 }, { productId: 'sme_pr300', min: 2000, max: 3000 }] },
    { customerId: 'sme_c06', userId: 'sme_cu_c06', intervalDays: 35, firstDaysAgo: 108, lastDaysAgo: 30, products: [{ productId: 'sme_pr500', min: 3000, max: 4000 }] },
    { customerId: 'sme_c07', userId: 'sme_cu_c07', intervalDays: 40, firstDaysAgo: 150, lastDaysAgo: 110, products: [{ productId: 'sme_pr900', min: 60, max: 100 }] },
  ], staff, { leadWorkDays: 8, hotTempShare: 0.28, lateShare: 0.14 });

  declinedQuotes(b, staff, [
    { customerId: 'sme_c03', productId: 'sme_pr110', qty: 4000, daysAgo: 70, status: 'declined', reason: '타사 대비 단가 높음', priceFactor: 1.05 },
    { customerId: 'sme_c05', productId: 'sme_pr400', qty: 800, daysAgo: 64, status: 'declined', reason: '납기 불가', priceFactor: 1 },
    { customerId: 'sme_c06', productId: 'sme_pr300', qty: 3000, daysAgo: 52, status: 'expired', reason: '', priceFactor: 1 },
    { customerId: 'sme_c08', productId: 'sme_pr200', qty: 800, daysAgo: 45, status: 'declined', reason: '프로젝트 보류', priceFactor: 1 },
    { customerId: 'sme_c04', productId: 'sme_pr100', qty: 2000, daysAgo: 38, status: 'expired', reason: '', priceFactor: 1 },
    { customerId: 'sme_c02', productId: 'sme_pr500', qty: 2000, daysAgo: 30, status: 'declined', reason: '단가 높음', priceFactor: 1.08 },
  ]);

  // ---------------- current situation
  // Orders in flight
  openOrder(b, staff, { customerId: 'sme_c06', userId: 'sme_cu_c06', productId: 'sme_pr500', qty: 4000, placedDaysAgo: 6, promisedInWorkDays: 4, stage: 'in_progress', stepIndex: 2, mixTemp: 24 });
  openOrder(b, staff, { customerId: 'sme_c02', userId: 'sme_cu_c02', productId: 'sme_pr900', qty: 40, placedDaysAgo: 4, promisedInWorkDays: 6, stage: 'released' });
  openOrder(b, staff, { customerId: 'sme_c01', userId: 'sme_cu_c01', productId: 'sme_pr100', qty: 3000, placedDaysAgo: 7, promisedInWorkDays: 3, stage: 'qc_hold', mixTemp: 31 });
  openOrder(b, staff, { customerId: 'sme_c01', userId: 'sme_cu_c01', productId: 'sme_pr400', qty: 1200, placedDaysAgo: 5, promisedInWorkDays: 2, stage: 'planned' });
  openOrder(b, staff, { customerId: 'sme_c03', userId: 'sme_cu_c03', productId: 'sme_pr110', qty: 3000, placedDaysAgo: 2, promisedInWorkDays: 8, stage: 'confirmed' });
  openOrder(b, staff, { customerId: 'sme_c05', userId: 'sme_cu_c05', productId: 'sme_pr110', qty: 2500, placedDaysAgo: 1, promisedInWorkDays: 10, stage: 'confirmed' });
  openOrder(b, staff, { customerId: 'sme_c04', userId: 'sme_cu_c04', productId: 'sme_pr200', qty: 1200, placedDaysAgo: 9, promisedInWorkDays: 1, stage: 'ready_to_ship' });
  openOrder(b, staff, { customerId: 'sme_c05', userId: 'sme_cu_c05', productId: 'sme_pr300', qty: 2400, placedDaysAgo: 10, promisedInWorkDays: 0, stage: 'shipped' });
  openOrder(b, staff, { customerId: 'sme_c02', userId: 'sme_cu_c02', productId: 'sme_pr300', qty: 5000, placedDaysAgo: 12, promisedInWorkDays: 0, stage: 'delivered' });

  // urethane prepolymer is short for the planned NS-400 order: consume most of the stock historically
  b.ledger({ itemType: 'material', itemId: 'sme_m09', lotNo: 'ADJ-RECOUNT', kind: 'adjust', onHandDelta: -420_000, reservedDelta: 0, unitPrice: 7400, refType: 'adjust', refId: 'stocktake', occurredAt: b.daysAgo(8, 17), note: '재고 실사 차이 반영(가상)' });
  // an ordered PDMS purchase (on order)
  b.add('purchaseOrders', { code: b.code('PO', b.dateAgo(3)), materialId: 'sme_m01', qty: 400_000, unitPrice: 6800, supplier: '한빛케미칼(가상)', status: 'ordered', expectedDate: b.workDaysFrom(b.today, 4), recommendationId: null, orderedAt: b.daysAgo(3, 10), receivedAt: null, receivedLotNo: null }, b.daysAgo(3, 10), 'sme_u_pur');

  // recent receipts so that only the urethane prepolymer is critically short (scenario)
  for (const [id, target] of [['sme_m01', 2_000_000], ['sme_m02', 800_000], ['sme_m03', 220_000], ['sme_m04', 3_000_000], ['sme_m05', 220_000], ['sme_m06', 34_000], ['sme_m07', 30_000], ['sme_m08', 1_500_000], ['sme_m11', 150_000]] as const) b.topUp(id, target, 6);

  // Requests & quotes in progress
  const r1 = b.add('requests', { code: b.code('REQ', b.today), type: 'quote', customerId: 'sme_c01', requesterName: '가온창호 구매담당', title: 'NS-110 백색 6,000개 긴급 견적', message: '현장 일정이 당겨져서 6영업일 안에 받을 수 있는지 확인 부탁드립니다.', lines: [{ productId: 'sme_pr110', qty: 6000 }], requestedDueDate: b.workDaysFrom(b.today, 6), requirement: null, status: 'submitted', assigneeId: null, dueBy: b.hoursAgo(2), answer: '', linkedQuoteId: null, linkedProjectId: null, linkedOrderId: null, linkedSampleId: null, rejectReason: null, attachments: [], receivedAt: null, answeredAt: null }, b.hoursAgo(26), 'sme_cu_c01');
  b.add('tasks', { title: `견적 요청 처리: ${r1.title}`, kind: 'request', assigneeRole: 'sales', assigneeId: null, refType: 'request', refId: r1.id, dueAt: b.hoursAgo(2), status: 'open', completedAt: null }, b.hoursAgo(26));
  const r2 = b.add('requests', { code: b.code('REQ', b.today), type: 'quote', customerId: 'sme_c08', requesterName: '청람건설 공무팀', title: '바이오 실란트 1,500개 견적 및 시공 문의', message: '욕실 리모델링 현장용입니다. 단가와 납기 알려주세요.', lines: [{ productId: 'sme_pr200', qty: 1500 }], requestedDueDate: b.workDaysFrom(b.today, 10), requirement: null, status: 'received', assigneeId: 'sme_u_sales', dueBy: null, answer: '', linkedQuoteId: null, linkedProjectId: null, linkedOrderId: null, linkedSampleId: null, rejectReason: null, attachments: [], receivedAt: b.hoursAgo(5), answeredAt: null }, b.hoursAgo(8), 'sme_cu_c08');
  const q2line = b.orderLine('sme_pr200', 1500);
  const q2 = b.add('quotes', { code: b.code('QT', b.today), requestId: r2.id, customerId: 'sme_c08', revision: 1, previousQuoteId: null, lines: [{ productId: 'sme_pr200', qty: 1500, unitPrice: 3400, unitCostSnapshot: q2line.unitCostSnapshot, costDetailSnapshot: q2line.costDetailSnapshot, formulationIdSnapshot: 'sme_pr200_f1' }], promisedDate: b.workDaysFrom(b.today, 10), validUntil: addDays(b.today, 14), status: 'draft', approvalReason: null, approvedBy: null, approvedAt: null, sentAt: null, decidedAt: null, declineReason: null, rejectNote: null, customerNote: '', internalNote: '' }, b.hoursAgo(4), 'sme_u_sales');
  r2.linkedQuoteId = q2.id;
  const q3line = b.orderLine('sme_pr300', 8000);
  b.add('quotes', { code: b.code('QT', b.today), requestId: null, customerId: 'sme_c02', revision: 1, previousQuoteId: null, lines: [{ productId: 'sme_pr300', qty: 8000, unitPrice: 1350, unitCostSnapshot: q3line.unitCostSnapshot, costDetailSnapshot: q3line.costDetailSnapshot, formulationIdSnapshot: 'sme_pr300_f1' }], promisedDate: b.workDaysFrom(b.today, 12), validUntil: addDays(b.today, 14), status: 'pending_approval', submittedBy: 'sme_u_sales', approvalReason: '마진 기준 미달 — 대량 할인 요청', approvedBy: null, approvedAt: null, sentAt: null, decidedAt: null, declineReason: null, rejectNote: null, customerNote: '연간 물량 조건 할인 요청', internalNote: '경쟁사 견적 1,320원 언급' }, b.hoursAgo(20), 'sme_u_sales');
  const q4line = b.orderLine('sme_pr100', 2000);
  b.add('quotes', { code: b.code('QT', b.dateAgo(5)), requestId: null, customerId: 'sme_c04', revision: 1, previousQuoteId: null, lines: [{ productId: 'sme_pr100', qty: 2000, unitPrice: 3400, unitCostSnapshot: q4line.unitCostSnapshot, costDetailSnapshot: q4line.costDetailSnapshot, formulationIdSnapshot: 'sme_pr100_f1' }], promisedDate: b.workDaysFrom(b.today, 7), validUntil: addDays(b.today, 2), status: 'sent', approvalReason: null, approvedBy: 'sme_u_sales', approvedAt: b.daysAgo(5, 15), sentAt: b.daysAgo(5, 16), decidedAt: null, declineReason: null, rejectNote: null, customerNote: '', internalNote: '' }, b.daysAgo(5, 14), 'sme_u_sales');

  // sample request
  const r3 = b.add('requests', { code: b.code('REQ', b.today), type: 'sample', customerId: 'sme_c04', requesterName: '새길인테리어 현장소장', title: 'NS-200 샘플 5개 요청', message: '신규 현장 사전 테스트용입니다.', lines: [{ productId: 'sme_pr200', qty: 5 }], requestedDueDate: b.workDaysFrom(b.today, 3), requirement: null, status: 'submitted', assigneeId: null, dueBy: null, answer: '', linkedQuoteId: null, linkedProjectId: null, linkedOrderId: null, linkedSampleId: null, rejectReason: null, attachments: [], receivedAt: null, answeredAt: null }, b.hoursAgo(6), 'sme_cu_c04');
  void r3;


  // (B-03 claims) an open quality claim on delivered goods — demo data, no stock effect (no hold yet)
  {
    const sh = Object.values(ds.shipments).filter((s) => s.status === 'delivered' && s.customerId === 'sme_c04' && s.lines[0]?.productId === 'sme_pr200').sort((a, b2) => (a.deliveredAt ?? '').localeCompare(b2.deliveredAt ?? '')).pop();
    if (sh) {
      const cl = b.add('claims', { code: b.code('CLM', b.dateAgo(1)), customerId: sh.customerId, orderId: sh.orderId, shipmentId: sh.id, productId: sh.lines[0].productId, lotNo: sh.lines[0].lotNo, qty: 24, reason: 'cure', description: '욕실 시공 후 이틀이 지나도 일부 구간이 끈적입니다. (시연용 가상 문의)', reportSource: null, status: 'open', lotHold: false, returnedQty: 0, returnedAt: null, handlerId: null, startedAt: null, closedAt: null, cause: null, finding: '', customerMessage: '', restockQty: 0, scrapQty: 0, remedy: null, creditAmount: 0, replacementOrderId: null, lotAction: null, cost: null }, b.daysAgo(1, 11), 'sme_cu_c04');
      b.add('tasks', { title: `품질 클레임 조사: ${cl.code} — LOT ${cl.lotNo}`, kind: 'quality', assigneeRole: 'quality', assigneeId: null, refType: 'claim', refId: cl.id, dueAt: null, status: 'open', completedAt: null }, b.daysAgo(1, 11));
    }
  }

  // (B-06) recommendations adopted in the past, so the before/after effect check has something to compare —
  // fictional demo records (no real adoption); all adopted more than 14 days ago (outside the 7/14-day funnel)
  {
    const step = ds.settings.processSteps.find((s) => s.enabled && s.kind === 'process' && s.conditionKeys.includes('temperatureC'));
    const past: { type: string; title: string; subjectType: string; subjectId: string; role: string; route: string; ago: number }[] = [
      { type: 'reorder', title: '실리콘 폴리머(PDMS) 발주 (안전재고 미만 예상)', subjectType: 'material', subjectId: 'sme_m01', role: 'purchasing', route: '/ax/inventory', ago: 18 },
      { type: 'request_backlog', title: '접수 대기 요청 처리', subjectType: 'request', subjectId: '', role: 'sales', route: '/ax/requests', ago: 30 },
      { type: 'inspection', title: '품질검사 대기 처리', subjectType: 'inspection', subjectId: '', role: 'quality', route: '/ax/quality', ago: 22 },
      ...(step ? [{ type: 'condition', title: `${step.name} 온도 조건 점검`, subjectType: 'step', subjectId: step.id, role: 'production', route: '/ax/quality', ago: 35 }] : []),
    ];
    for (const r of past) {
      b.add('recommendations', { key: `${r.type}:past:${r.ago}`, type: r.type, title: r.title, reason: '시연용 가상 기록 — 과거에 채택한 추천', expectedEffect: '채택 전후 지표 비교 시연', method: 'RULE', inputs: {}, role: r.role as never, route: r.route, subjectType: r.subjectType, subjectId: r.subjectId, priority: 50, status: 'result_recorded', exposedAt: b.daysAgo(r.ago, 8), adoptedAt: b.daysAgo(r.ago, 9), executedAt: b.daysAgo(r.ago, 15), resultAt: b.daysAgo(r.ago - 14, 10), actionRef: null, dismissReason: null, resultNote: '시연용 가상 결과 메모' }, b.daysAgo(r.ago, 8));
    }
  }
  fixInspectionLabels(b);
  fixMaterialLotTimeline(b);
  ds.meta.lastUpdatedAt = nowIso;
  return ds;
}
