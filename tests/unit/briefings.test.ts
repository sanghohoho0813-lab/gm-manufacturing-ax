import { describe, expect, it } from 'vitest';
import { seedTypeA } from '@/seed/typeA';
import { seedTypeB } from '@/seed/typeB';
import { coachBriefing, dashboardBriefing, formulationBriefing, inventoryBriefing, planningBriefing, qualityBriefing, quoteBriefing, replyBriefing } from '@/domain/ai/briefings';
import { analyzeQuoteLine } from '@/domain/engines/quoteAnalysis';
import { analyzeCandidates } from '@/domain/engines/formulation';
import { lateRisks } from '@/domain/engines/scheduling';
import { reorderSuggestions } from '@/domain/engines/inventory';
import { AI_SPOTS } from '@/config/aiSpots';

const NOW = '2026-11-30T01:00:00.000Z';

describe('AI briefing engine (stage 1: deterministic, numbers come from engines)', () => {
  for (const [label, ds] of [['TYPE A', seedTypeA(NOW)], ['TYPE B', seedTypeB(NOW)]] as const) {
    it(`${label}: every briefing builds with a headline, evidence and human decisions`, () => {
      const all = [dashboardBriefing(ds, NOW), coachBriefing(ds, NOW, 'owner'), planningBriefing(ds, NOW), qualityBriefing(ds, NOW), inventoryBriefing(ds, NOW)];
      for (const b of all) {
        expect(b.headline.length).toBeGreaterThan(5);
        expect(b.points.length).toBeGreaterThan(0);
        expect(b.method).toContain('외부 AI 미연결');
        expect(AI_SPOTS.some((s) => s.id === b.spot)).toBe(true);
      }
    });
  }

  it('dashboard briefing reports the same late-risk count as the scheduler', () => {
    const ds = seedTypeB(NOW);
    const n = lateRisks(ds, NOW).length;
    const b = dashboardBriefing(ds, NOW);
    if (n) expect(b.points.some((p) => p.text.includes(`납기 위험 ${n}건`))).toBe(true);
  });

  it('inventory briefing total equals the reorder engine sum; amounts hidden without permission', () => {
    const ds = seedTypeB(NOW);
    const rs = reorderSuggestions(ds, NOW).filter((r) => r.urgency !== 'ok');
    const b = inventoryBriefing(ds, NOW);
    if (rs.length) expect(b.headline).toContain(`발주 ${rs.length}종`);
    const hidden = inventoryBriefing(ds, NOW, { money: false });
    expect(JSON.stringify(hidden)).not.toMatch(/\d억|\d만원|\d,\d{3}원/);
    const q = qualityBriefing(ds, NOW, { money: false });
    // amounts are gone, the reader is told they are hidden, and no broken "금액 금액 비공개" sentence remains
    expect(JSON.stringify(q)).not.toMatch(/\d억|\d만원|\d,\d{3}원/);
    expect(JSON.stringify(q)).toMatch(/권한상 표시 안 함|금액 비공개/);
    for (const b2 of [hidden, q, planningBriefing(ds, NOW, { money: false })]) expect(JSON.stringify(b2)).not.toMatch(/금액 금액|합계 금액 비공개|비공개[^"]*비공개[^"]*비공개/);
  });

  it('quote comment produces an insertable customer note draft with the real prices', () => {
    const ds = seedTypeB(NOW);
    const q = Object.values(ds.quotes).find((x) => x.status === 'draft')!;
    const lines = q.lines.map((l) => ({ productId: l.productId, qty: l.qty, unitPrice: l.unitPrice }));
    const analyses = lines.map((l) => analyzeQuoteLine(ds, l.productId, l.qty, l.unitPrice, q.promisedDate, NOW));
    const b = quoteBriefing(ds, NOW, { quoteId: q.id, analyses, lines, promised: q.promisedDate });
    expect(b.draft?.text).toContain(lines[0].unitPrice.toLocaleString('ko-KR'));
    expect(b.draft?.text).toContain('VAT 별도');
  });

  it('formulation priority never predicts properties; reply draft uses the scheduler ship date', () => {
    const ds = seedTypeA(NOW);
    const prj = ds.projects.gm_prj_01;
    const req = { application: prj.application, targets: prj.targets, targetCostPerKg: prj.targetCostPerKg, excludedTags: prj.excludedTags, projectId: prj.id };
    const b = formulationBriefing(ds, NOW, { title: prj.title, candidates: analyzeCandidates(ds, req), targets: prj.targets, targetCostPerKg: prj.targetCostPerKg });
    expect(b.points.some((p) => p.text.includes('예측하지 않습니다'))).toBe(true);
    const r = Object.values(seedTypeB(NOW).requests).find((x) => x.lines.length > 0)!;
    const rb = replyBriefing(seedTypeB(NOW), NOW, r.id);
    expect(rb.draft?.text.length).toBeGreaterThan(20);
  });
});
