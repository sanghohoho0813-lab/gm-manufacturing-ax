import { DomainError } from '@/domain/money';
import { validateFormulationLines } from '@/domain/engines/costing';
import type { FormulationLine } from '@/domain/types';
import { arr, bool, int, oneOf, str } from '../validate';
import type { Handler } from './sales';

/**
 * Master-data onboarding for an EMPTY LIVE tenant: products with their standard BOM / formulation.
 *
 * Production gate stays intact:
 *  - TYPE B (general manufacturing): the owner/manager registers the company's EXISTING standard
 *    BOM, recorded as approved by that person (it is their responsibility, audited).
 *  - TYPE A (materials R&D): a formulation is registered as a DRAFT unless an approver (연구소장)
 *    explicitly declares it an already-approved production formulation being migrated.
 */
function parseLines(raw: unknown): FormulationLine[] {
  return arr<Record<string, unknown>>(raw, '배합(BOM) 구성', { min: 1, max: 30 }).map((l, i) => ({ materialId: str(l.materialId, `원료 ${i + 1}`), bp: int(l.bp, '배합 비율', { min: 1, max: 10000 }) }));
}

export const masterHandlers: Record<string, Handler> = {
  'product.create': (tx, p) => {
    const code = str(p.code, '제품 코드', { min: 1, max: 20 });
    if (tx.all('products').some((x) => x.code === code)) throw new DomainError('DUPLICATE', '같은 코드의 제품이 있습니다.');
    const lines = parseLines(p.lines);
    validateFormulationLines({ lines });
    for (const l of lines) {
      const m = tx.get('materials', l.materialId, '원료');
      if (m.unit !== 'kg') throw new DomainError('INVALID_INPUT', `${m.name}은(는) 포장재(EA)라 배합에 넣을 수 없습니다.`);
    }
    const packaging = arr<Record<string, unknown>>(p.packaging ?? [], '포장 구성', { max: 10 }).map((x, i) => {
      const m = tx.get('materials', str(x.materialId, `포장재 ${i + 1}`), '포장재');
      if (m.unit !== 'ea') throw new DomainError('INVALID_INPUT', `${m.name}은(는) 포장재(EA)가 아닙니다.`);
      return { materialId: m.id, qtyPerUnit: int(x.qtyPerUnit ?? 1, '포장재 수량', { min: 1, max: 100 }) };
    });
    const isRnd = tx.ds.meta.type === 'materials_rnd';
    const member = tx.ds.members[tx.actor.userId];
    const migrateApproved = isRnd && bool(p.existingApproved);
    if (migrateApproved && !(member?.canApprove || tx.actor.role === 'owner')) throw new DomainError('FORBIDDEN', '기존 양산 배합 이관은 승인권자(연구소장)만 할 수 있습니다.');
    // TYPE B: the approved standard BOM is the owner's/manager's responsibility (production gate)
    if (!isRnd && !['owner', 'manager'].includes(tx.actor.role)) throw new DomainError('FORBIDDEN', '표준 BOM 등록은 대표·관리자만 할 수 있습니다.');
    const approved = !isRnd || migrateApproved;
    const product = tx.insert('products', {
      code,
      name: str(p.name, '제품명', { min: 1, max: 80 }),
      category: str(p.category, '제품군', { optional: true, max: 40 }) || '미분류',
      applications: arr<string>(p.applications ?? [], '용도', { max: 10 }).map((a) => String(a).slice(0, 30)),
      packageLabel: str(p.packageLabel, '포장 표기', { optional: true, max: 40 }) || '',
      fillWeightG: int(p.fillWeightG, '충진 중량(g)', { min: 1, max: 1_000_000 }),
      listPrice: int(p.listPrice ?? 0, '기준 판매가', { min: 0, max: 1_000_000_000 }),
      minOrderQty: int(p.minOrderQty ?? 1, '최소 주문 수량', { min: 1, max: 1_000_000 }),
      formulationId: null,
      packaging,
      spec: {},
      isPublic: bool(p.isPublic),
      status: approved ? 'active' : 'development',
      description: str(p.description, '설명', { optional: true, max: 400 }),
      features: [],
      shelfLifeMonths: int(p.shelfLifeMonths ?? 12, '유통기한(개월)', { min: 1, max: 120 }),
      color: str(p.color, '색상', { optional: true, max: 20 }) || '백색',
    }, '제품 등록');
    const f = tx.insert('formulations', {
      code: `${code}-R1`,
      name: `${product.name} 기준 ${isRnd ? '배합' : 'BOM'}`,
      productId: product.id,
      projectId: null,
      basedOnId: null,
      revision: 1,
      status: approved ? 'approved' : 'draft',
      lines,
      processLossBp: int(p.processLossBp ?? 150, '공정 손실', { min: 0, max: 3000 }),
      note: approved ? (isRnd ? '기존 양산 배합 이관(승인권자 확인)' : '기존 표준 BOM 등록(등록자 책임 승인)') : '검증 전 배합 — 시험·승인 전 생산 사용 불가',
      changeSummary: '최초 등록',
      approvedBy: approved ? tx.actor.userId : null,
      approvedAt: approved ? tx.now : null,
      rejectedReason: null,
    }, approved ? '기준 BOM 등록' : '배합 초안 등록');
    if (approved) tx.update('products', product.id, { formulationId: f.id }, '기준 배합 연결');
    tx.event({ eventType: 'master.productRegistered', entityType: 'product', entityId: product.id, result: approved ? '승인 상태로 등록' : '초안 등록(생산 불가)' });
    return { productId: product.id, formulationId: f.id, approved };
  },

  'product.update': (tx, p) => {
    const prod = tx.get('products', str(p.productId, '제품'), '제품');
    const patch: Record<string, unknown> = {};
    if (p.name !== undefined) patch.name = str(p.name, '제품명', { min: 1, max: 80 });
    if (p.listPrice !== undefined) patch.listPrice = int(p.listPrice, '기준 판매가', { min: 0, max: 1_000_000_000 });
    if (p.minOrderQty !== undefined) patch.minOrderQty = int(p.minOrderQty, '최소 주문 수량', { min: 1, max: 1_000_000 });
    if (p.isPublic !== undefined) patch.isPublic = bool(p.isPublic);
    if (p.description !== undefined) patch.description = str(p.description, '설명', { optional: true, max: 400 });
    if (p.status !== undefined) {
      const status = oneOf(p.status, '상태', ['active', 'discontinued'] as const);
      if (status === 'active' && !prod.formulationId) throw new DomainError('FORMULATION_NOT_APPROVED', '승인된 배합이 없는 제품은 판매 상태로 바꿀 수 없습니다.');
      patch.status = status;
    }
    if (!Object.keys(patch).length) throw new DomainError('INVALID_INPUT', '변경할 내용이 없습니다.');
    tx.update('products', prod.id, patch, '제품 정보 수정');
    if (patch.listPrice !== undefined && patch.listPrice !== prod.listPrice) tx.event({ eventType: 'product.priceUpdated', entityType: 'product', entityId: prod.id, decisionMethod: 'HUMAN', result: `기준가 ${prod.listPrice.toLocaleString('ko-KR')} → ${Number(patch.listPrice).toLocaleString('ko-KR')}원`, recommendationId: typeof p.recommendationId === 'string' ? p.recommendationId : null });
    return { productId: prod.id };
  },
};
