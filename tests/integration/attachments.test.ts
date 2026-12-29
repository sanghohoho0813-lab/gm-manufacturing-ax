import { beforeEach, describe, expect, it } from 'vitest';
import { seedTypeB } from '@/seed/typeB';
import { projectDataSet } from '@/domain/permissions';
import { Harness, actorFor } from './helpers';

const NOW = '2026-11-30T01:00:00.000Z';
// each test file has its own content hash (the same content twice on one request is refused)
const file = (n: number, over: Record<string, unknown> = {}) => ({ fileId: `f_${String(n).padStart(32, '0')}`, name: `도면-${n}.pdf`, mime: 'application/pdf', size: 1000 + n, sha256: String(n).padStart(64, 'a'), kind: 'drawing', ...over });

describe('B-02 request attachments (records; bytes are stored beside them)', () => {
  let h: Harness;
  let requestId: string;
  beforeEach(async () => {
    h = new Harness('demo-sme', [seedTypeB(NOW)], NOW);
    requestId = (await h.ok<{ requestId: string }>('sme_cu_c03', 'request.submit', { type: 'inquiry', message: '도면대로 가공 가능한지 문의', attachments: [{ fileId: 'f_spoofed', name: 'x.pdf', size: 1, mime: 'application/pdf' }] })).requestId;
  });

  it('a file reference cannot be smuggled in with the request; the customer attaches to its own request only', async () => {
    let ds = await h.ds();
    expect(ds.requests[requestId].attachments).toEqual([]);
    await h.ok('sme_cu_c03', 'request.attach', { requestId, ...file(1) });
    expect((await h.fail('sme_cu_c01', 'request.attach', { requestId, ...file(2) })).code).toBe('FORBIDDEN');
    expect((await h.fail('sme_u_prod', 'request.attach', { requestId, ...file(2) })).code).toBe('FORBIDDEN');
    await h.ok('sme_u_sales', 'request.attach', { requestId, ...file(2, { kind: 'spec' }) });
    ds = await h.ds();
    expect(ds.requests[requestId].attachments.map((a) => [a.uploadedBy, a.kind])).toEqual([['customer', 'drawing'], ['staff', 'spec']]);
    // other customers never see the request or its files; staff without the request command still see them
    expect(projectDataSet(ds, actorFor(ds, 'sme_cu_c01'), NOW).requests[requestId]).toBeUndefined();
    expect(projectDataSet(ds, actorFor(ds, 'sme_u_prod'), NOW).requests[requestId].attachments).toHaveLength(2);
  });

  it('B-02 review: staff files are internal unless shared; the same content is not attached twice; a finished request keeps its files', async () => {
    await h.ok('sme_cu_c03', 'request.attach', { requestId, ...file(1) });
    await h.ok('sme_u_sales', 'request.attach', { requestId, ...file(2, { name: '내부_원가검토.pdf' }) });
    await h.ok('sme_u_sales', 'request.attach', { requestId, ...file(3, { name: '회신_사양서.pdf', shared: true }) });
    const ds = await h.ds();
    expect(ds.requests[requestId].attachments.map((a) => [a.name, a.shared])).toEqual([['도면-1.pdf', true], ['내부_원가검토.pdf', false], ['회신_사양서.pdf', true]]);
    // the customer's view (DEMO projection = LIVE server projection) has no internal file
    expect(projectDataSet(ds, actorFor(ds, 'sme_cu_c03'), NOW).requests[requestId].attachments.map((a) => a.name)).toEqual(['도면-1.pdf', '회신_사양서.pdf']);
    // a customer cannot mark its own file internal (its files are what it sent)
    await h.ok('sme_cu_c03', 'request.attach', { requestId, ...file(4, { shared: false }) });
    expect((await h.ds()).requests[requestId].attachments.at(-1)?.shared).toBe(true);
    // same content under another id/name → refused
    expect((await h.fail('sme_cu_c03', 'request.attach', { requestId, ...file(5, { sha256: file(1).sha256 }) })).code).toBe('DUPLICATE');
    // a finished request keeps its files (staff cannot remove them either)
    await h.ok('sme_u_sales', 'request.reject', { requestId, reason: '현재 설비로 가공할 수 없습니다.' });
    expect((await h.fail('sme_u_sales', 'request.detach', { requestId, fileId: file(2).fileId })).code).toBe('INVALID_STATE');
    expect((await h.ds()).requests[requestId].attachments).toHaveLength(4);
  });

  it('limits: 5 per request, valid id/type/size/hash, no duplicates, not on a closed request', async () => {
    for (let i = 1; i <= 5; i++) await h.ok('sme_cu_c03', 'request.attach', { requestId, ...file(i) });
    expect((await h.fail('sme_cu_c03', 'request.attach', { requestId, ...file(6) })).code).toBe('LIMIT');
    const h2 = new Harness('demo-sme', [seedTypeB(NOW)], NOW);
    const r2 = (await h2.ok<{ requestId: string }>('sme_cu_c03', 'request.submit', { type: 'inquiry', message: '두 번째 문의' })).requestId;
    expect((await h2.fail('sme_cu_c03', 'request.attach', { requestId: r2, ...file(1, { fileId: '../../x' }) })).code).toBe('INVALID_INPUT');
    expect((await h2.fail('sme_cu_c03', 'request.attach', { requestId: r2, ...file(1, { mime: 'image/svg+xml' }) })).code).toBe('INVALID_INPUT');
    expect((await h2.fail('sme_cu_c03', 'request.attach', { requestId: r2, ...file(1, { size: 4 * 1024 * 1024 }) })).code).toBe('OUT_OF_RANGE');
    expect((await h2.fail('sme_cu_c03', 'request.attach', { requestId: r2, ...file(1, { sha256: 'xyz' }) })).code).toMatch(/INVALID_INPUT|OUT_OF_RANGE/);
    await h2.ok('sme_cu_c03', 'request.attach', { requestId: r2, ...file(1, { name: '../../secret/도면.pdf' }) });
    expect((await h2.ds()).requests[r2].attachments[0].name).toBe('도면.pdf');
    expect((await h2.fail('sme_cu_c03', 'request.attach', { requestId: r2, ...file(1) })).code).toBe('DUPLICATE');
    await h2.ok('sme_cu_c03', 'request.cancel', { requestId: r2 });
    expect((await h2.fail('sme_cu_c03', 'request.attach', { requestId: r2, ...file(2) })).code).toBe('INVALID_STATE');
  });

  it('removal: a customer removes its own file while it could still cancel (submitted/received); never a staff file', async () => {
    await h.ok('sme_cu_c03', 'request.attach', { requestId, ...file(1) });
    await h.ok('sme_u_sales', 'request.attach', { requestId, ...file(2) });
    expect((await h.fail('sme_cu_c03', 'request.detach', { requestId, fileId: file(2).fileId })).code).toBe('FORBIDDEN');
    await h.ok('sme_u_sales', 'request.receive', { requestId });
    await h.ok('sme_cu_c03', 'request.detach', { requestId, fileId: file(1).fileId }); // received = same window as cancelling
    await h.ok('sme_cu_c03', 'request.attach', { requestId, ...file(3) });
    await h.ok('sme_u_sales', 'request.answer', { requestId, answer: '도면 기준 가공 가능합니다. 견적 요청으로 보내 주세요.' });
    expect((await h.fail('sme_cu_c03', 'request.detach', { requestId, fileId: file(3).fileId })).code).toBe('FORBIDDEN');
    await h.ok('sme_u_sales', 'request.detach', { requestId, fileId: file(3).fileId });
    expect((await h.ds()).requests[requestId].attachments.map((a) => a.fileId)).toEqual([file(2).fileId]);
  });
});
